import json
import traceback

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from langchain_core.exceptions import ModelRateLimitError
from langchain_core.messages import AIMessageChunk, ToolMessage
from langgraph.errors import GraphRecursionError
from pydantic import BaseModel

import chatlogic
from auth import get_current_user

load_dotenv()

router = APIRouter()


# ---------------------------------------------------------------------------
# The new LangGraph-backed agent endpoint: authenticated, business-scoped,
# server-side memory (chat_messages), streamed over SSE. See chatlogic.py
# for the graph/tools/proposal logic -- this stays a thin route layer.
# ---------------------------------------------------------------------------
class ChatStreamInput(BaseModel):
    business_id: str
    message: str = ""
    # The Dashboard Insight card used to build its own client-side context
    # blob and call the old no-memory/no-tools /chat endpoint -- a weaker,
    # duplicated path that could drift from what the real chat agent would
    # actually say about the same data. insight=True runs the SAME agent,
    # tools, and model as a normal chat turn, just with a fixed
    # server-defined question (message is ignored) and NOT persisted to
    # chat_messages -- an auto-refreshing background insight showing up as
    # a user turn in the visible conversation every time the Dashboard
    # loads would be spam, not history.
    insight: bool = False


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


@router.post("/chat/stream")
async def chat_stream(body: ChatStreamInput, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_is_business_member(user_id, body.business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    if not body.insight and not body.message.strip():
        raise HTTPException(status_code=400, detail="message is required")

    async def event_generator():
        try:
            if body.insight:
                # No persistence, no prior history -- a fresh, isolated ask
                # each time, grounded only in whatever the tools return right
                # now. See build_agent's docstring reasoning for why this
                # still shares every bit of reasoning the real chat uses.
                history_messages = [chatlogic.HumanMessage(content=chatlogic.INSIGHT_PROMPT)]
            else:
                # Read the PRIOR history first, then append the user's new
                # message on top in memory -- avoids a second round-trip that
                # used to re-fetch the whole history right after inserting
                # into it, purely to see the row just written come back.
                # Still persisted before the agent runs (below), so the
                # message is durably saved even if the model call itself
                # fails. Scoped to this specific user, not the whole
                # business: chat is a private conversation per member, even
                # on a co-owned business (see chatlogic's chat-history
                # docstring).
                history_rows = await chatlogic.fetch_chat_history(body.business_id, user_id)
                history_messages = chatlogic.history_to_messages(history_rows)
                history_messages.append(chatlogic.HumanMessage(content=body.message))
                await chatlogic.append_chat_message(body.business_id, user_id, "user", body.message)

            reply_text = ""
            pending_actions: list[dict] = []
            # If Gemini rate-limits the key this turn's agent happens to be
            # using, retry with a different key from the pool rather than
            # failing the whole message outright -- but only up to once per
            # key, and only while nothing has reached the user yet (see the
            # any_output_emitted check below). tried_keys accumulates across
            # attempts so a retry never picks the same already-failed key.
            tried_keys: set[str] = set()
            max_attempts = max(len(chatlogic.GEMINI_API_KEYS), 1)

            for attempt in range(1, max_attempts + 1):
                agent, pending_actions, key = await chatlogic.build_agent(body.business_id, user_id, exclude_keys=tried_keys)
                tried_keys.add(key)
                reply_text = ""
                any_output_emitted = False
                try:
                    async for chunk, meta in agent.astream(
                        {"messages": history_messages},
                        stream_mode="messages",
                        # Explicit rather than relying on whatever LangGraph's
                        # own default happens to be (it's varied across
                        # versions -- some default as low as 25, which is
                        # only ~12 LLM<->tool rounds). One user message can
                        # legitimately need many tool calls -- several
                        # separate changes, a question spanning transactions
                        # + inventory + a report, or a read followed by a
                        # write -- and the prompt (_TOOL_PROTOCOL_PROMPT) now
                        # explicitly tells the model to keep calling tools
                        # until the whole intent is covered. 60 steps is ~30
                        # LLM<->tool rounds, comfortably above anything a
                        # real chat message would need, while still bounding
                        # a genuine runaway-loop bug rather than leaving it
                        # unbounded.
                        config={"recursion_limit": 60},
                    ):
                        # isinstance, not a type(chunk).__name__ string
                        # compare -- narrows chunk's type for the .content
                        # access below too, rather than just checking it at
                        # runtime.
                        if isinstance(chunk, AIMessageChunk) and chunk.content:
                            text = chunk.content if isinstance(chunk.content, str) else str(chunk.content)
                            reply_text += text
                            any_output_emitted = True
                            yield _sse("token", {"text": text})
                        elif isinstance(chunk, ToolMessage):
                            # Write-tool calls just append to pending_actions
                            # now (see chatlogic.build_tools) rather than
                            # emitting their own "proposal" here -- the whole
                            # point is collapsing every write requested in
                            # this one message into a single confirmation
                            # below, not one per tool call. report_ready is
                            # the one write-adjacent tool result that still
                            # fires immediately: generate_report saves on its
                            # own, no confirmation needed.
                            try:
                                parsed = json.loads(chunk.content) if isinstance(chunk.content, str) else None
                            except (TypeError, ValueError):
                                parsed = None
                            if isinstance(parsed, dict) and parsed.get("type") == "report_ready":
                                any_output_emitted = True
                                yield _sse("report", parsed)
                            elif isinstance(parsed, dict) and parsed.get("type") == "invoice_ready":
                                # Same reasoning as report_ready -- an invoice
                                # is a document, not a financial write, so it
                                # streams straight to the frontend with no
                                # confirmation step of its own.
                                any_output_emitted = True
                                yield _sse("invoice", parsed)
                            elif isinstance(parsed, dict) and parsed.get("type") == "clarification_ready":
                                # ask_to_clarify_item -- not a write, nothing
                                # to confirm; this just needs to reach the
                                # user as its own persistent card rather than
                                # being folded into reply_text.
                                any_output_emitted = True
                                yield _sse("clarification", parsed)
                    break  # this attempt's astream ran to completion -- done, don't try another key
                except ModelRateLimitError:
                    await chatlogic.mark_key_exhausted(key)
                    if any_output_emitted or attempt == max_attempts:
                        # Either the user already saw a token/report from
                        # this attempt (retrying now would risk a duplicate
                        # or incoherent reply on top of it), or there's no
                        # other key left to try -- let this propagate to the
                        # generic handler below, which surfaces the same
                        # "can't reach Òwò's brain" fallback the frontend
                        # already shows for any chat failure.
                        raise
                    print(f"Gemini key exhausted for business {body.business_id} (attempt {attempt}/{max_attempts}) -- retrying with a different key.")
                    continue

            if reply_text and not body.insight:
                await chatlogic.append_chat_message(body.business_id, user_id, "assistant", reply_text)

            proposal_payload = None
            # An insight ask is a fixed, read-only question -- it shouldn't
            # ever produce a write proposal, but if a future prompt change
            # somehow made it call a write tool anyway, silently dropping it
            # here (rather than surfacing a confirmation card for something
            # the user never asked for) is the safe default.
            if pending_actions and not body.insight:
                proposal_id = await chatlogic.store_proposal(body.business_id, user_id, pending_actions)
                all_warnings = [w for item in pending_actions for w in item["warnings"]]
                summary = pending_actions[0]["summary"] if len(pending_actions) == 1 else f"{len(pending_actions)} changes ready to review"
                proposal_payload = {
                    "type": "proposal",
                    "proposal_id": proposal_id,
                    "action": "batch",
                    "summary": summary,
                    "items": [
                        {"action": item["action"], "summary": item["summary"], "details": item["details"], "warnings": item["warnings"]}
                        for item in pending_actions
                    ],
                    "warnings": all_warnings,
                }
                yield _sse("proposal", proposal_payload)

            yield _sse("done", {"proposal": proposal_payload})
        except GraphRecursionError:
            # Hit the recursion_limit above (60 steps, ~30 LLM<->tool
            # rounds) -- LangGraph's own exception message is a generic
            # troubleshooting-doc pointer, not something to show a chat user.
            print(f"Chat agent hit recursion_limit for business {body.business_id} -- message may have needed an unusually large number of tool calls.")
            yield _sse("error", {"message": "That request needed more steps than I could take in one go -- try breaking it into smaller messages."})
        except ModelRateLimitError:
            # Every key in the pool is exhausted (or the one attempt made it
            # ineligible for a retry -- see any_output_emitted above). This
            # is routine/expected under real load, not a bug -- a full
            # traceback would just be noise next to the genuine failures
            # the except Exception branch below logs.
            print(f"All Gemini keys rate-limited for business {body.business_id} -- {len(chatlogic.GEMINI_API_KEYS)} key(s) in pool.")
            yield _sse("error", {"message": "Òwò's brain is at capacity right now -- please try again in a bit."})
        except Exception as exc:
            # Unlike main.py's global handler, an exception raised inside a
            # StreamingResponse generator never reaches it -- the HTTP status
            # is already 200 by the time this runs. Without logging here,
            # a real failure just silently becomes a generic SSE error event
            # with nothing in the server log to diagnose it from.
            print(f"Unhandled error in /chat/stream for business {body.business_id}:\n{traceback.format_exc()}")
            yield _sse("error", {"message": str(exc)})

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@router.get("/chat/model-info")
async def chat_model_info():
    # No auth needed -- not sensitive, just which provider/model the agent
    # is currently running on. Handy to confirm a CHAT_MODEL_PROVIDER switch
    # in .env actually took effect after a restart.
    return await chatlogic.active_model_info()


@router.get("/chat/history/{business_id}")
async def chat_history(business_id: str, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    return await chatlogic.fetch_chat_history_cached(business_id, user_id)


@router.get("/chat/pending/{business_id}")
async def chat_pending_proposal(business_id: str, user_id: str = Depends(get_current_user)):
    """The caller's own still-unresolved proposal for this business, if
    any -- called alongside /chat/history on page load so a confirm/cancel
    card survives leaving the chat screen and coming back, not just a fresh
    server-restart-free page reload right after the model proposed it. See
    chatlogic.get_pending_proposal_for_user's own docstring for the exact
    scope (process-lifetime + TTL, same as confirming/discarding it)."""
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    entry = await chatlogic.get_pending_proposal_for_user(business_id, user_id)
    if not entry:
        return None
    return {"proposal_id": entry["id"], "items": entry["items"]}


@router.post("/chat/actions/{proposal_id}/confirm")
async def confirm_proposal(proposal_id: str, user_id: str = Depends(get_current_user)):
    entry = await chatlogic.get_pending_proposal(proposal_id)
    # Only the member who chatted a proposal into existence can confirm it --
    # chat is private per member, and the writes are attributed to them.
    # 404 rather than 403 so another member can't probe for proposal ids.
    if not entry or entry["user_id"] != user_id:
        raise HTTPException(status_code=404, detail="Proposal not found or expired")
    if not await chatlogic.user_is_business_member(user_id, entry["business_id"]):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    try:
        return await chatlogic.execute_proposal(proposal_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Proposal not found or expired")


@router.post("/chat/actions/{proposal_id}/discard")
async def discard_proposal_endpoint(proposal_id: str, user_id: str = Depends(get_current_user)):
    entry = await chatlogic.get_pending_proposal(proposal_id)
    if not entry or entry["user_id"] != user_id:
        # Missing/expired is already a no-op; someone else's proposal is
        # treated exactly the same rather than discarded on their behalf.
        return {"ok": True}
    if not await chatlogic.user_is_business_member(user_id, entry["business_id"]):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    await chatlogic.discard_proposal(proposal_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Report generation history -- generate_report (chat) writes here directly;
# the manual "Export PDF" button on the Reports page logs here too via
# /reports/log, so the Reports tab's history reflects both surfaces.
# ---------------------------------------------------------------------------
@router.get("/reports/history/{business_id}")
async def reports_history(business_id: str, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    return await chatlogic.fetch_report_history(business_id)


class ReportLogInput(BaseModel):
    business_id: str
    period: str
    total_income: float
    total_expenses: float
    net: float
    income_breakdown: list[dict]
    expenses_breakdown: list[dict]
    # Same shape chatlogic.compute_top_items returns -- the client computes
    # its own copy for the manual "Export PDF" path (see templates/
    # Reports.html / reports.tsx), mirroring compute_report's existing
    # client-side reimplementation. Optional/defaults to [] so an older
    # frontend build that hasn't picked this up yet doesn't 422.
    top_items_breakdown: list[dict] = []
    # ISO date strings -- required for "custom" (there's no "current custom
    # range" to derive), optional for weekly/monthly/quarterly where the
    # backend can derive the current period's bounds itself.
    period_start: str | None = None
    period_end: str | None = None


@router.post("/reports/log")
async def log_report(body: ReportLogInput, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_is_business_member(user_id, body.business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    # Rejected, not silently relabelled "monthly" / the current quarter --
    # the stored row would otherwise claim a period it wasn't computed for.
    period_error = chatlogic._validate_report_period(body.period, body.period_start, body.period_end)
    if period_error:
        raise HTTPException(status_code=400, detail=period_error)
    period = body.period
    report = {
        "total_income": body.total_income,
        "total_expenses": body.total_expenses,
        "net": body.net,
        "income": body.income_breakdown,
        "expenses": body.expenses_breakdown,
    }
    created = await chatlogic.log_generated_report(
        body.business_id,
        period,
        report,
        generated_by="manual",
        period_start=body.period_start,
        period_end=body.period_end,
        top_items=body.top_items_breakdown,
    )
    return created or {}
