"""
LangGraph agent powering Òwò's chat: the actual reasoning/tool-calling logic,
kept separate from ai.py (which stays the thin FastAPI route layer) since
this module also owns a server-side port of the inventory-matching logic
(exact-match / near-duplicate / oversell) that used to live only in the
frontends (mobile/src/lib/inventoryMatch.ts, static/owo-app.js) -- the agent
needs the same reasoning the manual entry forms already do.

Design (agreed before writing this):
- Read tools (get_transactions/get_inventory/get_report) execute immediately.
- Write tools (propose_transaction/propose_inventory_item) never mutate
  anything themselves -- they validate against current inventory, stash a
  pending proposal in memory, and return it for the model to present to the
  user as something to confirm. The actual database write only happens via
  execute_proposal(), called from a dedicated confirm endpoint in ai.py --
  never automatically, and never by resuming the graph itself. This keeps a
  real financial write out of graph-resume/checkpoint plumbing entirely.
- Memory is NOT a LangGraph checkpointer. ai.py loads recent rows from the
  chat_messages table, replays them as history into a fresh agent per
  request, and persists the new turn afterward. Simple, reuses the same
  supabase-py pattern as every other router in this codebase.
- Tools are bound to a single business_id via closure (build_tools), never
  accepted as a model-suppliable argument -- the model must not be able to
  pick which business it reads or writes.
"""
import asyncio
import json
import os
import random
import re
import time
import uuid
from datetime import date, timedelta
from typing import cast

from dotenv import load_dotenv
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import tool
from langchain_google_genai import ChatGoogleGenerativeAI
from langgraph.prebuilt import create_react_agent
from supabase import Client, create_client

import cache

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
supabase: Client = create_client(url, key)

# GEMINI_API_KEY in .env can hold multiple keys, comma-separated -- spreading
# traffic across each key's own free-tier daily quota instead of one key
# alone getting exhausted (as happened repeatedly while this was being
# built). A single key with no comma still works fine (a one-element list).
GEMINI_API_KEYS = [k.strip() for k in os.getenv("GEMINI_API_KEY", "").split(",") if k.strip()]

GEMINI_MODEL_NAME = "gemini-2.5-flash-lite"

# ---------------------------------------------------------------------------
# Key exhaustion tracking -- in Redis (the same Upstash instance cache.py
# already uses), not a local dict. This backend runs on Render: the
# free/starter tier spins the service down after ~15 min idle and cold-
# starts on the next request, wiping any in-process state -- but Gemini's
# daily quota obviously doesn't reset just because the dyno restarted. A
# local dict would forget a key was exhausted almost as often as it learned
# it, especially given a chat app's naturally bursty traffic (gaps well over
# 15 min are normal). Redis survives that restart, and would also share
# state correctly across multiple instances if this ever scales beyond one.
# Keyed by index into GEMINI_API_KEYS, not the key itself -- no reason to
# ever write a live secret into Redis (monitoring/slow-query logs, etc.)
# when a stable position in the same env-configured list works just as well.
# Uses cache.client directly (a plain flag key with Redis's own EXPIRE)
# rather than cache.get_json/set_json, which assume a JSON payload -- this
# only ever needs "does this key exist", not a value.
# ---------------------------------------------------------------------------
_KEY_EXHAUSTION_TTL_SECONDS = 24 * 60 * 60


def _exhaustion_redis_key(key: str) -> str:
    index = GEMINI_API_KEYS.index(key)
    return f"gemini:exhausted:{index}"


async def mark_key_exhausted(key: str) -> None:
    try:
        await cache.client.set(_exhaustion_redis_key(key), "1", ex=_KEY_EXHAUSTION_TTL_SECONDS)
    except cache.redis.RedisError:
        pass  # Redis being unreachable shouldn't break the chat request that's already in flight


async def _is_marked_exhausted(key: str) -> bool:
    try:
        return bool(await cache.client.exists(_exhaustion_redis_key(key)))
    except cache.redis.RedisError:
        return False  # fail open -- same posture as every other cache.py read


async def _pick_gemini_key(exclude: set[str] | None = None) -> str:
    """Picks a key at random from whichever aren't currently known-exhausted
    or explicitly excluded (mid-request retries pass their own already-tried
    keys here). Falls back to the full pool, ignoring both filters, if that
    leaves nothing -- something has to be attempted even when every key
    looks bad, since "exhausted" is only ever a guess based on past
    failures, not a live truth."""
    if not GEMINI_API_KEYS:
        raise RuntimeError("GEMINI_API_KEY is not set")
    exclude = exclude or set()
    not_excluded = [k for k in GEMINI_API_KEYS if k not in exclude]
    exhausted = await asyncio.gather(*(_is_marked_exhausted(k) for k in not_excluded))
    candidates = [k for k, is_exhausted in zip(not_excluded, exhausted) if not is_exhausted]
    if not candidates:
        candidates = not_excluded or GEMINI_API_KEYS
    return random.choice(candidates)


async def build_model(exclude: set[str] | None = None) -> tuple[BaseChatModel, str]:
    """Returns (model, key) -- the caller needs the key back so it can call
    mark_key_exhausted() if this specific model instance turns out to be
    rate-limited."""
    key = await _pick_gemini_key(exclude)
    return ChatGoogleGenerativeAI(model=GEMINI_MODEL_NAME, google_api_key=key, temperature=0.4), key


async def active_model_info() -> dict:
    exhausted = await asyncio.gather(*(_is_marked_exhausted(k) for k in GEMINI_API_KEYS))
    return {
        "provider": "gemini",
        "model": GEMINI_MODEL_NAME,
        "key_pool_size": len(GEMINI_API_KEYS),
        "keys_currently_exhausted": sum(exhausted),
    }

# ---------------------------------------------------------------------------
# Type mapping -- the `transactions.type` DB check constraint only allows
# 'income'/'expense', but the app-wide (and now agent-facing) concept is
# 'sale'/'expense'. Mirrors toApiType/fromApiType in mobile/src/lib/api.ts
# and static/owo-app.js -- mapped only at this boundary.
# ---------------------------------------------------------------------------
def to_api_type(t: str) -> str:
    return "income" if t == "sale" else t


def from_api_type(t: str) -> str:
    return "sale" if t == "income" else "expense"


# ---------------------------------------------------------------------------
# Note encoding -- `transactions` has no quantity/unit_price columns, so
# those get encoded into `note` as a small parseable prefix. Same scheme as
# encodeNote/decodeNote in mobile/src/lib/txNote.ts and static/owo-app.js.
# ---------------------------------------------------------------------------
def encode_note(quantity, unit_price, user_note: str | None = None) -> str:
    prefix = f"[qty:{quantity};unit:{unit_price}]"
    return f"{prefix} {user_note}" if user_note else prefix


# ---------------------------------------------------------------------------
# Inventory matching -- ported from static/owo-app.js (normalizeName /
# levenshtein / findExactMatch / findNearDuplicate / isLowStock), so the
# agent's proposals reason about duplicates and low stock the same way the
# manual entry forms on every frontend already do.
# ---------------------------------------------------------------------------
LOW_STOCK_THRESHOLD = 5


def is_low_stock(item: dict) -> bool:
    return (item.get("quantity") or 0) <= LOW_STOCK_THRESHOLD


def normalize_name(name: str) -> str:
    return re.sub(r"\s+", " ", str(name).strip().lower())


def levenshtein(a: str, b: str) -> int:
    m, n = len(a), len(b)
    if m == 0:
        return n
    if n == 0:
        return m
    prev = list(range(n + 1))
    for i in range(1, m + 1):
        curr = [i] + [0] * n
        for j in range(1, n + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            curr[j] = min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[n]


def find_exact_match(items: list[dict], name: str) -> dict | None:
    target = normalize_name(name)
    for item in items:
        if normalize_name(item.get("name", "")) == target:
            return item
    return None


def find_near_duplicate(items: list[dict], name: str) -> dict | None:
    target = normalize_name(name)
    if not target:
        return None
    best = None
    best_distance = float("inf")
    for item in items:
        candidate = normalize_name(item.get("name", ""))
        if candidate == target:
            continue
        distance = levenshtein(target, candidate)
        max_len = max(len(target), len(candidate)) or 1
        similarity = 1 - distance / max_len
        if similarity >= 0.75 and distance < best_distance:
            best = item
            best_distance = distance
    return best


def find_contains_matches(items: list[dict], name: str) -> list[dict]:
    """Items whose name contains -- or is contained by -- `name`. Catches how
    people actually refer to stock conversationally ("rice" for "Rice (50kg
    bag)"), which find_exact_match (exact only) and find_near_duplicate
    (Levenshtein similarity, tuned for typos, not truncation -- "rice" vs
    "rice (50kg bag)" scores far under its 0.75 threshold) both miss
    entirely. Requires 3+ chars so single letters/fragments don't match
    everything."""
    target = normalize_name(name)
    if len(target) < 3:
        return []
    matches = []
    for item in items:
        candidate = normalize_name(item.get("name", ""))
        if candidate == target:
            continue
        if target in candidate or candidate in target:
            matches.append(item)
    return matches


def find_item_match(items: list[dict], name: str) -> tuple[dict | None, list[dict]]:
    """The one function tools should call to resolve an item name the model
    passes. Returns (confident_match, ambiguous_candidates):
    - confident_match set means it's safe to proceed without bothering the
      user -- an exact match, or exactly one item containing/contained by
      the given name (unambiguous even if not exact, e.g. "rice" when only
      "Rice (50kg bag)" exists).
    - Otherwise ambiguous_candidates lists what might be meant (multiple
      contains-matches, e.g. "rice" with both "Rice (50kg bag)" and
      "Rice (25kg bag)" in stock, or a single Levenshtein-near typo match)
      so the caller can ask the user to clarify rather than silently
      guessing wrong or refusing outright."""
    exact = find_exact_match(items, name)
    if exact:
        return exact, []
    contains = find_contains_matches(items, name)
    if len(contains) == 1:
        return contains[0], []
    if len(contains) > 1:
        return None, contains
    near = find_near_duplicate(items, name)
    return None, ([near] if near else [])


# ---------------------------------------------------------------------------
# Data access -- own supabase client per this codebase's existing convention
# (ai.py/db.py/inventory.py/businesses.py each create their own rather than
# sharing one), scoped reads only, never trusting a model-supplied id.
# ---------------------------------------------------------------------------
async def fetch_business(business_id: str) -> dict | None:
    # Hot path -- user_owns_business calls this on every mutating request
    # across businesses.py/db.py/inventory.py, not just reads, so an
    # uncached round-trip here was paid far more often than the other three
    # cached reads combined.
    key = cache.business_key(business_id)
    cached = await cache.get_json(key)
    if cached is not None:
        return cached
    result = supabase.table("businesses").select("*").eq("id", business_id).execute()
    # postgrest-py types .data as the recursive JSON union, not list[dict] --
    # a select() response is always a list of row-dicts in practice, so this
    # cast reflects real runtime behavior rather than working around it.
    rows = cast(list[dict], result.data or [])
    business = rows[0] if rows else None
    if business is not None:
        await cache.set_json(key, business)
    return business


async def fetch_transactions(business_id: str) -> list[dict]:
    # Cached separately from db.py's raw GET /transactions -- same rows, but
    # `type` is remapped to sale/expense below for the agent, so caching the
    # already-remapped shape under its own key avoids either reader getting
    # the other's shape back (see cache.transactions_chat_key).
    key = cache.transactions_chat_key(business_id)
    cached = await cache.get_json(key)
    if cached is not None:
        return cached
    result = supabase.table("transactions").select("*").eq("business_id", business_id).execute()
    rows = cast(list[dict], result.data or [])
    for r in rows:
        r["type"] = from_api_type(r["type"])
    await cache.set_json(key, rows)
    return rows


async def fetch_inventory(business_id: str) -> list[dict]:
    # Same key/shape as inventory.py's GET /inventory (both plain
    # `select("*")`, no transform), so a write from either surface
    # invalidating cache.inventory_key keeps both in sync.
    key = cache.inventory_key(business_id)
    cached = await cache.get_json(key)
    if cached is not None:
        return cached
    result = supabase.table("inventory_items").select("*").eq("business_id", business_id).execute()
    rows = cast(list[dict], result.data or [])
    await cache.set_json(key, rows)
    return rows


async def user_owns_business(user_id: str, business_id: str) -> bool:
    business = await fetch_business(business_id)
    return business is not None and business.get("user_id") == user_id


# ---------------------------------------------------------------------------
# Chat history -- persisted server-side per business in the existing (until
# now unused) chat_messages table, replacing wp/wa's duplicated
# localStorage-history hack. role is 'user' or 'assistant', matching
# HumanMessage/AIMessage so history_to_messages is a direct mapping.
# ---------------------------------------------------------------------------
def fetch_chat_history(business_id: str, limit: int = 40) -> list[dict]:
    result = (
        supabase.table("chat_messages")
        .select("*")
        .eq("business_id", business_id)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    rows = cast(list[dict], result.data or [])
    rows.reverse()  # oldest first, chronological order for the model
    return rows


async def append_chat_message(business_id: str, role: str, content: str) -> None:
    supabase.table("chat_messages").insert({
        "business_id": business_id,
        "role": role,
        "content": content,
    }).execute()
    await cache.invalidate_chat_history(business_id)


# Cached separately from plain fetch_chat_history -- only the page-load path
# (GET /chat/history, ai.py) goes through this. /chat/stream's internal read
# always calls fetch_chat_history directly, uncached: it runs immediately
# after append_chat_message appends the user's new message in the SAME
# request and must see that write, and it uses a different limit (40, vs
# this function's fixed 200) -- caching only this one shape keeps the key
# unambiguous without encoding the limit into it.
CHAT_HISTORY_PAGE_LIMIT = 200


async def fetch_chat_history_cached(business_id: str) -> list[dict]:
    key = cache.chat_history_key(business_id)
    cached = await cache.get_json(key)
    if cached is not None:
        return cached
    rows = fetch_chat_history(business_id, limit=CHAT_HISTORY_PAGE_LIMIT)
    await cache.set_json(key, rows)
    return rows


def history_to_messages(rows: list[dict]) -> list:
    messages = []
    for r in rows:
        if r["role"] == "user":
            messages.append(HumanMessage(content=r["content"]))
        else:
            messages.append(AIMessage(content=r["content"]))
    return messages


# ---------------------------------------------------------------------------
# Report computation -- mirrors the P&L grouping in templates/Reports.html's
# script and mobile/app/(drawer)/(tabs)/reports.tsx (group by category within
# the period, income/expense totals, net).
# ---------------------------------------------------------------------------
def _is_in_period(date_str: str, period: str, period_start: str | None = None, period_end: str | None = None) -> bool:
    d = date.fromisoformat(date_str)
    # An explicit range (chat's "custom" -- the model parses a natural-
    # language range like "March 3rd to March 20th" into ISO dates and
    # passes them) always wins over the period keyword, same precedence as
    # log_generated_report's period_start/period_end taking priority over
    # _period_bounds(period).
    if period_start and period_end:
        return date.fromisoformat(period_start) <= d <= date.fromisoformat(period_end)
    today = date.today()
    if period == "weekly":
        start = today - timedelta(days=today.weekday())  # Monday
        end = start + timedelta(days=6)  # Sunday
        return start <= d <= end
    if d.year != today.year:
        return False
    if period == "monthly":
        return d.month == today.month
    quarter = (today.month - 1) // 3
    return (d.month - 1) // 3 == quarter


def compute_report(
    transactions: list[dict],
    period: str = "monthly",
    period_start: str | None = None,
    period_end: str | None = None,
) -> dict:
    in_period = [t for t in transactions if _is_in_period(t["date"], period, period_start, period_end)]

    def group(kind: str) -> list[tuple[str, float]]:
        totals: dict[str, float] = {}
        for t in in_period:
            if t["type"] == kind:
                totals[t["category"]] = totals.get(t["category"], 0) + t["amount"]
        return sorted(totals.items(), key=lambda kv: -kv[1])

    income = group("sale")
    expenses = group("expense")
    total_income = sum(v for _, v in income)
    total_expenses = sum(v for _, v in expenses)
    return {
        "period": period,
        "income": [{"category": c, "amount": v} for c, v in income],
        "expenses": [{"category": c, "amount": v} for c, v in expenses],
        "total_income": total_income,
        "total_expenses": total_expenses,
        "net": total_income - total_expenses,
    }


# ---------------------------------------------------------------------------
# Pending proposals -- in-memory, not a new Supabase table. A proposal only
# needs to live between "the model prepared it" and "the user tapped confirm
# in the same chat session", so process-lifetime storage is enough; losing
# them on a server restart just means the user re-asks, which is fine given
# a full write-up of what was proposed is still visible in the chat history.
# ---------------------------------------------------------------------------
_PENDING_PROPOSALS: dict[str, dict] = {}
_PROPOSAL_TTL_SECONDS = 30 * 60


async def _execute_action(business_id: str, kind: str, payload: dict) -> dict:
    """Perform one write. Shared by both a lone action and each item inside a
    batch -- the actual per-kind logic doesn't change based on how it got
    confirmed."""
    if kind == "transaction":
        tx_row = {
            "business_id": business_id,
            "type": to_api_type(payload["type"]),
            "amount": payload["amount"],
            "category": payload["item_name"],
            "date": payload["date"],
            "note": payload["encoded_note"],
        }
        result = supabase.table("transactions").insert(tx_row).execute()
        created = result.data[0] if result.data else None

        effect = payload.get("inventory_effect")
        if effect:
            # inventory_items.quantity is a Postgres integer column -- a
            # Sale/Expense quantity can legitimately be entered as a decimal
            # (e.g. 2.5kg) same as the manual forms allow, but the stock
            # count itself has to land as a clean int or Postgres rejects it
            # ("invalid input syntax for type integer") rather than coercing.
            #
            # Goes through the same atomic adjust_inventory_quantity RPC the
            # manual entry forms use (inventory.py's /adjust endpoint) rather
            # than reading effect["current_qty"] (captured when the proposal
            # was first built) and writing a computed value back -- a
            # proposal can sit unconfirmed for a while, so that snapshot can
            # be well stale by confirm time; the delta is still correct
            # relative to whatever the quantity actually is *now*.
            if effect["action"] == "decrement":
                delta = -round(payload["quantity"])
                supabase.rpc(
                    "adjust_inventory_quantity",
                    {"p_business_id": business_id, "p_item_id": effect["item_id"], "p_delta": delta},
                ).execute()
            elif effect["action"] == "increment":
                delta = round(payload["quantity"])
                supabase.rpc(
                    "adjust_inventory_quantity",
                    {"p_business_id": business_id, "p_item_id": effect["item_id"], "p_delta": delta},
                ).execute()
            elif effect["action"] == "create":
                supabase.table("inventory_items").insert({
                    "business_id": business_id,
                    "name": payload["item_name"],
                    "quantity": round(payload["quantity"]) if payload["type"] == "expense" else 0,
                    "cost_price": payload["unit_price"] if payload["type"] == "expense" else 0,
                    "sell_price": payload["unit_price"] if payload["type"] == "sale" else 0,
                }).execute()
        await cache.invalidate_business(business_id)
        return {"kind": "transaction", "record": created}

    if kind == "inventory_item":
        result = supabase.table("inventory_items").insert({
            "business_id": business_id,
            "name": payload["name"],
            "quantity": payload["quantity"],
            "cost_price": payload["cost_price"],
            "sell_price": payload["sell_price"],
            "note": payload.get("note"),
        }).execute()
        created = result.data[0] if result.data else None
        await cache.invalidate_business(business_id)
        return {"kind": "inventory_item", "record": created}

    if kind == "inventory_adjustment":
        result = supabase.table("inventory_items").update(payload["changes"]).eq("id", payload["item_id"]).execute()
        updated = result.data[0] if result.data else None
        await cache.invalidate_business(business_id)
        return {"kind": "inventory_adjustment", "record": updated}

    raise ValueError(f"Unknown action kind: {kind}")


# A proposal is always a list of one or more items -- even a single edit is a
# "batch of one" -- so there's exactly one shape for the frontend to render
# and exactly one confirm/cancel action, no matter how many write tools the
# model called while handling one user message. This is what makes "log 3
# things in one message -> one confirmation, not three" work: every write
# tool call in build_tools appends to a shared per-request list (see
# build_tools) instead of creating its own proposal immediately: ai.py only
# turns that list into a single stored proposal once the whole agent turn
# for that message is done.
def store_proposal(business_id: str, items: list[dict]) -> str:
    proposal_id = str(uuid.uuid4())
    _PENDING_PROPOSALS[proposal_id] = {
        "id": proposal_id,
        "business_id": business_id,
        "items": items,  # [{action, kind, payload, summary, warnings}, ...]
        "created_at": time.time(),
    }
    return proposal_id


def get_pending_proposal(proposal_id: str) -> dict | None:
    entry = _PENDING_PROPOSALS.get(proposal_id)
    if not entry:
        return None
    if time.time() - entry["created_at"] > _PROPOSAL_TTL_SECONDS:
        _PENDING_PROPOSALS.pop(proposal_id, None)
        return None
    return entry


def discard_proposal(proposal_id: str) -> None:
    _PENDING_PROPOSALS.pop(proposal_id, None)


async def execute_proposal(proposal_id: str) -> dict:
    """Execute every item in a confirmed proposal. Raises KeyError if the
    proposal doesn't exist or has expired. Each item is attempted
    independently -- one failing (rare: e.g. the underlying row got deleted
    between proposing and confirming) doesn't block the rest; the per-item
    "ok" flags tell the caller exactly what did and didn't land, rather than
    an all-or-nothing rollback this data layer can't actually offer."""
    entry = _PENDING_PROPOSALS.pop(proposal_id, None)
    if not entry:
        raise KeyError("Proposal not found or expired")

    business_id = entry["business_id"]
    results = []
    for item in entry["items"]:
        try:
            record = await _execute_action(business_id, item["kind"], item["payload"])
            results.append({"summary": item["summary"], "ok": True, "record": record})
        except Exception as exc:
            results.append({"summary": item["summary"], "ok": False, "error": str(exc)})
    return {"items": results}


def _period_bounds(period: str) -> tuple[str, str]:
    """(period_start, period_end) as ISO date strings for the CURRENT
    weekly, monthly, or quarterly period, inclusive on both ends. 'custom'
    has no fixed bounds -- callers pass period_start/period_end explicitly
    for that case instead of calling this."""
    today = date.today()
    if period == "weekly":
        start = today - timedelta(days=today.weekday())  # Monday
        end = start + timedelta(days=6)  # Sunday
    elif period == "monthly":
        start = today.replace(day=1)
        end = (date(today.year + 1, 1, 1) if today.month == 12 else date(today.year, today.month + 1, 1)) - timedelta(days=1)
    else:  # quarterly
        start_month = (today.month - 1) // 3 * 3 + 1
        start = date(today.year, start_month, 1)
        end_month = start_month + 3
        end = (date(today.year + 1, 1, 1) if end_month > 12 else date(today.year, end_month, 1)) - timedelta(days=1)
    return start.isoformat(), end.isoformat()


def _format_period_label(period_start: str, period_end: str) -> str:
    start = date.fromisoformat(period_start)
    end = date.fromisoformat(period_end)
    span_days = (end - start).days

    # A full calendar month (the existing monthly-report shape).
    if start.day == 1 and (end + timedelta(days=1)).day == 1 and span_days <= 31:
        return start.strftime("%B %Y")

    # A full calendar quarter (the existing quarterly-report shape).
    if start.day == 1 and start.month in (1, 4, 7, 10) and 89 <= span_days <= 92:
        quarter = (start.month - 1) // 3 + 1
        return f"Q{quarter} {start.year}"

    # A single week (the weekly preset).
    if span_days <= 7:
        return f"Week of {start.strftime('%b')} {start.day}, {start.year}"

    # Anything else -- an arbitrary custom range -- shown as a plain span.
    return f"{start.strftime('%b')} {start.day} – {end.strftime('%b')} {end.day}, {end.year}"


# ---------------------------------------------------------------------------
# Report history -- powers the Reports tab's "History" list. Table (and its
# column names) were created directly by the user rather than the SQL this
# module originally proposed: report_history, with period_start/period_end
# (a date range) instead of a period+period_label pair, and net_profit
# instead of net. period_label is derived from the date range here rather
# than stored. Written to by generate_report (chat) and the dedicated
# /reports/log endpoint the manual "Export PDF" button calls, so history
# reflects both surfaces.
# ---------------------------------------------------------------------------
def fetch_report_history(business_id: str, limit: int = 50) -> list[dict]:
    result = (
        supabase.table("report_history")
        .select("*")
        .eq("business_id", business_id)
        .order("generated_at", desc=True)
        .limit(limit)
        .execute()
    )
    rows = cast(list[dict], result.data or [])
    for r in rows:
        r["period_label"] = _format_period_label(r["period_start"], r["period_end"])
    return rows


def log_generated_report(
    business_id: str,
    period: str,
    report: dict,
    generated_by: str = "manual",
    period_start: str | None = None,
    period_end: str | None = None,
) -> dict | None:
    # Explicit bounds (weekly presets and custom ranges, computed client-side
    # from the actual calendar) win over the derived current-period bounds --
    # the latter only makes sense for "the current month/quarter/week".
    if period_start is None or period_end is None:
        period_start, period_end = _period_bounds(period)
    row = {
        "business_id": business_id,
        "report_type": "pnl",
        "period_start": period_start,
        "period_end": period_end,
        "total_income": report["total_income"],
        "total_expenses": report["total_expenses"],
        "net_profit": report["net"],
        "income_breakdown": report["income"],
        "expenses_breakdown": report["expenses"],
        "generated_by": generated_by,
    }
    result = supabase.table("report_history").insert(row).execute()
    rows = cast(list[dict], result.data or [])
    created = rows[0] if rows else None
    if created:
        created["period_label"] = _format_period_label(created["period_start"], created["period_end"])
    return created


# ---------------------------------------------------------------------------
# Tools -- bound to one business_id via closure. Read tools return data
# straight to the model. Write tools only ever prepare + store a proposal;
# the JSON they return is both (a) context for the model's next reply and
# (b) what ai.py's streaming loop inspects to emit a dedicated SSE
# "proposal" event, detected directly off the ToolMessage.
# ---------------------------------------------------------------------------
def build_tools(business_id: str) -> tuple[list, list[dict]]:
    # Shared by every write tool below -- each one APPENDS its prepared
    # action here instead of creating its own proposal immediately. This is
    # what makes "log 3 things in one message" collapse into one
    # confirmation instead of three: ai.py reads this list once the whole
    # agent turn for the message is done and stores everything in it as a
    # single proposal (see store_proposal). One list per request (build_tools
    # is called fresh per /chat/stream call), so this never leaks across
    # messages or businesses.
    pending_actions: list[dict] = []

    @tool
    async def get_transactions() -> str:
        """Get every recorded sale and expense for this business, most recent
        first (capped at the 100 most recent). Call this before answering
        anything about revenue, expenses, cash flow, or a specific
        transaction -- never guess or reuse a figure from earlier in the
        conversation without re-checking it."""
        rows = await fetch_transactions(business_id)
        rows.sort(key=lambda r: r["date"], reverse=True)
        return json.dumps(rows[:100], default=str)

    @tool
    async def get_inventory() -> str:
        """Get every current inventory item for this business -- name,
        quantity, cost price, sell price, and is_low_stock (the same
        threshold the app's own low-stock badges/alerts use, so this always
        agrees with what the owner sees on screen). Call this before
        answering anything about stock levels, low stock, or inventory
        value -- and see the proactive-restock instruction below: don't just
        report is_low_stock, act on it."""
        items = await fetch_inventory(business_id)
        for item in items:
            item["is_low_stock"] = is_low_stock(item)
        return json.dumps(items, default=str)

    @tool
    async def get_report(period: str = "monthly", period_start: str = "", period_end: str = "") -> str:
        """Compute a Profit & Loss summary for this business: income and
        expenses grouped by category, totals, and net profit. period must be
        'weekly' (the current Mon-Sun week), 'monthly' (default), 'quarterly',
        or 'custom'. For 'custom', also pass period_start and period_end as
        'YYYY-MM-DD' dates -- parse them yourself from whatever range the
        user described (e.g. "March 3rd to March 20th", "last week" ->
        weekly instead, "since the 1st" -> this month's 1st to today)."""
        if period not in ("weekly", "monthly", "quarterly", "custom"):
            period = "monthly"
        transactions = await fetch_transactions(business_id)
        return json.dumps(
            compute_report(transactions, period, period_start or None, period_end or None), default=str
        )

    @tool
    async def propose_transaction(type: str, item_name: str, quantity: float, unit_price: float | None = None, note: str = "") -> str:
        """Prepare a Sale or Expense for the user to review and confirm in
        the app -- this does NOT save anything. type must be exactly 'sale'
        or 'expense'. unit_price is the price for ONE unit, not the total --
        amount is computed here as quantity * unit_price, so never pass a
        pre-multiplied total as unit_price. If the user gave you a total
        instead of a per-unit price, divide it by quantity first, and
        mention in your reply that you've done that so they can correct you
        if the total (not the unit price) was actually what they meant.
        If the user did NOT mention a price at all, OMIT unit_price entirely
        (leave it unset) rather than guessing or defaulting to 0 -- this tool
        will then use that item's own sell_price (sale) or cost_price
        (expense) already on file, and tell you which price it used so you
        can pass that along to the user. Always use this instead of
        claiming you've logged, saved, or recorded something -- say you've
        prepared it for their approval. This tool identifies the inventory
        item itself (fuzzy-matches a short name like "rice" to "Rice (50kg
        bag)" when unambiguous) -- if the result includes an "ambiguous"
        list, STOP and ask the user which item they meant instead of
        guessing or calling this again blindly. If it returns a
        "type": "error" for insufficient stock, that sale is BLOCKED, not
        just a warning -- tell the user plainly and ask them to adjust the
        quantity or cancel, don't retry with the same numbers."""
        type = (type or "").strip().lower()
        if type not in ("sale", "expense"):
            return json.dumps({"type": "error", "message": "type must be 'sale' or 'expense'"})

        inventory = await fetch_inventory(business_id)
        match, ambiguous = find_item_match(inventory, item_name)
        if ambiguous:
            return json.dumps({
                "type": "error",
                "message": f"'{item_name}' matches more than one possibility -- ask the user which they meant.",
                "ambiguous": [{"name": i["name"], "quantity": i["quantity"]} for i in ambiguous],
            })

        # Overselling beyond what's actually on the shelf is a data-integrity
        # error, not a judgment call (unlike selling below cost, which stays
        # a soft warning in propose_transaction's manual-entry mirrors on wa/
        # wp) -- block it outright rather than queuing an impossible sale.
        if type == "sale" and match and quantity > (match.get("quantity") or 0):
            return json.dumps({
                "type": "error",
                "message": f"Only {match['quantity']} of '{match['name']}' is in stock, but this would sell {quantity} -- ask the user to adjust the quantity or cancel.",
                "available_quantity": match["quantity"],
            })

        price_source = "given"
        if unit_price is None:
            if match:
                unit_price = (match.get("sell_price") if type == "sale" else match.get("cost_price")) or 0
                price_source = "inventory_default"
                if not unit_price:
                    field = "sell price" if type == "sale" else "cost price"
                    return json.dumps({
                        "type": "error",
                        "message": f"No price was given and '{match['name']}' has no {field} on file -- ask the user what price to use.",
                    })
            else:
                field = "sell price" if type == "sale" else "cost price"
                return json.dumps({
                    "type": "error",
                    "message": f"No price was given for new item '{item_name}' -- ask the user for a {field} per unit before calling this again.",
                })

        amount = round(quantity * unit_price, 2)
        inventory_effect: dict | None = None

        if type == "sale":
            if match:
                inventory_effect = {"action": "decrement", "item_id": match["id"], "current_qty": match["quantity"]}
            else:
                inventory_effect = {"action": "create"}
        else:  # expense
            if match:
                inventory_effect = {"action": "increment", "item_id": match["id"], "current_qty": match["quantity"]}

        resolved_name = match["name"] if match else item_name
        payload = {
            "type": type,
            "item_name": resolved_name,
            "quantity": quantity,
            "unit_price": unit_price,
            "amount": amount,
            "encoded_note": encode_note(quantity, unit_price, note or None),
            "date": date.today().isoformat(),
            "inventory_effect": inventory_effect,
        }
        summary = f"{'Sale' if type == 'sale' else 'Expense'}: {resolved_name} × {quantity} @ {unit_price}/unit = {amount}"
        pending_actions.append({
            "action": "create_transaction",
            "kind": "transaction",
            "payload": payload,
            "summary": summary,
            "details": {"type": type, "item_name": resolved_name, "quantity": quantity, "unit_price": unit_price, "amount": amount},
            "warnings": [],
        })
        return json.dumps({"type": "queued", "summary": summary, "warnings": [], "unit_price": unit_price, "price_source": price_source})

    @tool
    async def propose_inventory_item(name: str, quantity: int, cost_price: float, sell_price: float, note: str = "") -> str:
        """Prepare a new inventory item for the user to review and confirm
        in the app -- this does NOT save anything. cost_price and sell_price
        are both PER UNIT (e.g. the price for one bag, one bottle), never a
        total for the whole quantity -- if the user gives you a total cost
        for the batch, divide by quantity first and say so in your reply.
        Always use this instead of claiming you've added something to
        inventory. If the result includes an "ambiguous" list (a similarly-
        named item already exists), ask the user whether they meant to
        adjust that one instead of creating a duplicate -- don't call this
        again until they clarify."""
        inventory = await fetch_inventory(business_id)
        match, ambiguous = find_item_match(inventory, name)
        if match:
            return json.dumps({
                "type": "error",
                "message": f"'{name}' already exists in inventory with {match['quantity']} in stock -- use propose_inventory_adjustment instead, or ask the user if they really want a duplicate.",
            })
        if ambiguous:
            return json.dumps({
                "type": "error",
                "message": f"'{name}' is close to existing item name(s) -- confirm with the user this is meant to be a new, separate item before proceeding.",
                "ambiguous": [{"name": i["name"], "quantity": i["quantity"]} for i in ambiguous],
            })

        payload = {"name": name, "quantity": quantity, "cost_price": cost_price, "sell_price": sell_price, "note": note or None}
        summary = f"New item: {name}, qty {quantity}, cost {cost_price}/unit, sell {sell_price}/unit"
        pending_actions.append({
            "action": "create_inventory_item",
            "kind": "inventory_item",
            "payload": payload,
            "summary": summary,
            "details": payload,
            "warnings": [],
        })
        return json.dumps({"type": "queued", "summary": summary, "warnings": []})

    @tool
    async def propose_inventory_adjustment(
        item_name: str,
        quantity: int | None = None,
        cost_price: float | None = None,
        sell_price: float | None = None,
    ) -> str:
        """Prepare an adjustment to an EXISTING inventory item's quantity,
        cost price, and/or sell price -- this does NOT save anything. Use
        this when the user wants to correct, restock, or re-price an item
        already in inventory (e.g. "I actually have 20 bags of rice, not
        12" or "bump the rice sell price to 2200"). cost_price and
        sell_price are both PER UNIT, never a total -- if the user gives a
        total, divide by quantity first and say so. Only pass the field(s)
        that should change; leave the rest as null/unset. This tool
        fuzzy-matches a short name like "rice" to "Rice (50kg bag)" when
        there's exactly one reasonable match -- if the result includes an
        "ambiguous" list, STOP and ask the user which item they meant
        instead of guessing."""
        inventory = await fetch_inventory(business_id)
        item, ambiguous = find_item_match(inventory, item_name)
        if not item:
            message = f"No inventory item matching '{item_name}' was found."
            payload: dict = {"type": "error", "message": message}
            if ambiguous:
                payload["ambiguous"] = [{"name": i["name"], "quantity": i["quantity"]} for i in ambiguous]
                message += " Did the user mean one of these? Ask before proceeding."
                payload["message"] = message
            return json.dumps(payload)

        changes: dict = {}
        change_parts: list[str] = []
        if quantity is not None:
            changes["quantity"] = quantity
            change_parts.append(f"quantity {item['quantity']} → {quantity}")
        if cost_price is not None:
            changes["cost_price"] = cost_price
            change_parts.append(f"cost price {item['cost_price']} → {cost_price}/unit")
        if sell_price is not None:
            changes["sell_price"] = sell_price
            change_parts.append(f"sell price {item['sell_price']} → {sell_price}/unit")
        if not changes:
            return json.dumps({"type": "error", "message": "No fields to change were provided."})

        summary = f"Update {item['name']}: " + ", ".join(change_parts)
        payload = {"item_id": item["id"], "item_name": item["name"], "changes": changes}
        pending_actions.append({
            "action": "adjust_inventory",
            "kind": "inventory_adjustment",
            "payload": payload,
            "summary": summary,
            "details": payload,
            "warnings": [],
        })
        return json.dumps({"type": "queued", "summary": summary, "warnings": []})

    @tool
    async def generate_report(period: str = "monthly", period_start: str = "", period_end: str = "") -> str:
        """Generate a Profit & Loss report for this business and save it so
        the user can view/download it from the Reports tab. period must be
        'weekly' (the current Mon-Sun week), 'monthly' (default), 'quarterly',
        or 'custom'. For 'custom', also pass period_start and period_end as
        'YYYY-MM-DD' dates -- parse them yourself from whatever range the
        user described. Use this only when the user explicitly asks you to
        generate/create/produce/make a report -- for a casual question about
        the numbers, use get_report instead, which answers without saving
        anything. After calling this, tell the user the report is ready in
        the Reports tab -- the app shows a link there, you don't need to
        describe how to navigate."""
        if period not in ("weekly", "monthly", "quarterly", "custom"):
            period = "monthly"
        resolved_start = period_start or None
        resolved_end = period_end or None
        transactions = await fetch_transactions(business_id)
        report = compute_report(transactions, period, resolved_start, resolved_end)
        created = log_generated_report(
            business_id, period, report, generated_by="chat",
            period_start=resolved_start, period_end=resolved_end,
        )
        if resolved_start and resolved_end:
            fallback_start, fallback_end = resolved_start, resolved_end
        else:
            fallback_start, fallback_end = _period_bounds(period if period != "custom" else "monthly")
        return json.dumps({
            "type": "report_ready",
            "report_id": created["id"] if created else None,
            "period_label": created["period_label"] if created else _format_period_label(fallback_start, fallback_end),
            "total_income": report["total_income"],
            "total_expenses": report["total_expenses"],
            "net": report["net"],
        })

    @tool
    async def generate_invoice(recipient: str, line_items: list[dict], due_date: str = "", note: str = "") -> str:
        """Prepare an invoice the user can download/share as a PDF right in
        this chat -- this does NOT save anything and does NOT touch
        inventory or transactions (an invoice is a bill you're proposing to
        send, not a completed sale, so no confirmation step is needed
        either). recipient is who it's for (a customer/company name).
        line_items is a list of objects like
        {"item_name": "rice", "quantity": 3, "unit_price": 2500} --
        unit_price is optional per line; omit it to use that item's own
        sell_price on file. item_name must match something in this
        business's inventory (short/partial names are fuzzy-matched, same
        as propose_transaction) -- an invoice can only bill for stock this
        business actually has. due_date is an optional 'YYYY-MM-DD' string.
        If any item_name doesn't match anything in inventory, or matches
        more than one item, STOP and ask the user to clarify instead of
        guessing. After calling this, tell the user the invoice is ready to
        download here in the chat -- don't describe navigating anywhere
        else, the app renders a download button directly under your reply."""
        if not line_items:
            return json.dumps({"type": "error", "message": "At least one line item is required."})
        if not recipient or not recipient.strip():
            return json.dumps({"type": "error", "message": "An invoice needs a recipient -- ask the user who it's for."})

        inventory = await fetch_inventory(business_id)
        resolved_lines = []
        for raw in line_items:
            name = str(raw.get("item_name") or "").strip()
            quantity = raw.get("quantity")
            if not name or quantity is None:
                return json.dumps({"type": "error", "message": "Each line item needs an item_name and quantity."})
            match, ambiguous = find_item_match(inventory, name)
            if not match:
                message = f"'{name}' doesn't match anything in inventory -- an invoice can only bill for stock this business has."
                error_payload: dict = {"type": "error", "message": message}
                if ambiguous:
                    error_payload["ambiguous"] = [{"name": i["name"], "quantity": i["quantity"]} for i in ambiguous]
                    error_payload["message"] += " Did the user mean one of these? Ask before proceeding."
                return json.dumps(error_payload)
            unit_price = raw.get("unit_price")
            if unit_price is None:
                unit_price = match.get("sell_price") or 0
            line_amount = round(float(quantity) * float(unit_price), 2)
            resolved_lines.append({
                "description": match["name"],
                "quantity": quantity,
                "unit_price": unit_price,
                "amount": line_amount,
            })

        total = round(sum(l["amount"] for l in resolved_lines), 2)
        business = await fetch_business(business_id)
        return json.dumps({
            "type": "invoice_ready",
            "business_name": business["name"] if business else "",
            "currency": business["currency"] if business else "NGN",
            "recipient": recipient.strip(),
            "due_date": due_date or None,
            "note": note or None,
            "lines": resolved_lines,
            "total": total,
        })

    tools = [
        get_transactions, get_inventory, get_report,
        propose_transaction, propose_inventory_item, propose_inventory_adjustment,
        generate_report, generate_invoice,
    ]
    return tools, pending_actions


# ---------------------------------------------------------------------------
# Agent construction -- prompt.txt stays the persona/voice document, edited
# independently of this file. The tool-use protocol is a separate addendum
# here since it's about the technical contract (never claim a save happened,
# always re-check data via tools), not tone.
# ---------------------------------------------------------------------------
with open("prompt.txt", "r", encoding="utf-8") as f:
    _PERSONA_PROMPT = f.read()

_TOOL_PROTOCOL_PROMPT = """

## Tools
You have tools to look up this business's real transactions, inventory, and \
Profit & Loss report -- call every one of them that's relevant before \
answering any question about numbers. Never guess, estimate, or reuse a \
figure from earlier in the conversation without re-checking it; data may \
have changed.

One user message can need more than one tool call to be fully handled --
don't stop after the first tool result just because it returned something.
Before you write your final reply, check whether anything the user actually
asked for is still unaddressed, and if so call another tool for it. This
covers every case where the full intent spans more than one tool:
- A question touching more than one area at once (e.g. "how much did I make
  this month and what's running low on stock?" needs get_report AND
  get_inventory -- not just whichever you'd reach for first).
- A message mixing a question with a change (e.g. "what's my rice stock and
  can you restock it to 20?" needs get_inventory to check first, then
  propose_inventory_adjustment).
- Several separate changes in one message (see the paragraph below -- one
  tool call per change, all bundled into a single confirmation).
Only stop calling tools once every part of what the user asked for has
actually been addressed, or you've hit something you genuinely need to ask
them about first (an ambiguous item name, a missing detail).

If the user asks you to log a sale, an expense, add a new inventory item, or \
adjust/restock/re-price an existing one, call propose_transaction, \
propose_inventory_item, or propose_inventory_adjustment. These tools only \
PREPARE the action -- they never save anything themselves. If the user asks \
for several changes in one message (e.g. restock three items, or log a sale \
and adjust a price), call the relevant tool once per change -- ALL of them \
get bundled into ONE confirmation card the user approves once, not one card \
per change, so there's no reason to hold any of them back. The user must \
approve that card before anything is written. Never tell the user something \
has been "logged", "saved", "updated", or "added" -- say you've prepared it \
(or "prepared N changes") for their approval. If a tool result includes \
warnings (selling more than is in stock), surface those plainly before the \
user confirms.

cost_price, sell_price, and unit_price are always PER UNIT (the price for \
ONE bag/bottle/item), never a total for the whole quantity. If the user \
gives you a total instead (e.g. "I spent 50000 on 10 bags"), divide it by \
quantity yourself before calling the tool, and say in your reply that you \
converted it to a per-unit price (e.g. "5000/bag") so they can correct you \
if that math or assumption was wrong. Always state prices as per-unit in \
your own replies too, so the user is never unsure whether a number is a \
unit price or a total. If the user never mentioned a price at all for a \
sale/expense, don't invent one and don't pass 0 -- leave unit_price unset \
when calling propose_transaction and it'll use that item's price already \
on file instead; mention which price it used in your reply.

propose_transaction, propose_inventory_adjustment, and generate_invoice \
resolve the inventory item name themselves, including short/partial names \
("rice" for an item actually named "Rice (50kg bag)") -- you don't need an \
exact match. If a tool result includes an "ambiguous" list, it means more \
than one item could be meant (or a close-but-not-certain match) -- STOP and \
ask the user which one, listing the candidates, instead of guessing or \
calling the tool again with the same name.

Selling more than is currently in stock is BLOCKED, not just a warning --
propose_transaction returns a "type": "error" for it instead of queuing the
sale. When that happens, tell the user plainly how much is actually in
stock and ask them to either sell that amount instead or cancel; don't
retry the same call expecting it to go through.

If the user asks you to generate/create/produce/make a report, call \
generate_report -- this one DOES save immediately (no confirmation needed, \
it's read-derived, not a financial write) and makes it available in the \
Reports tab. Tell the user it's ready there; don't describe navigation \
steps, the app shows a link.

If the user asks you to create/generate/draft an invoice for a customer, \
call generate_invoice with the recipient and line items (item name + \
quantity, and a per-unit price only if they actually gave one). Like \
generate_report, this doesn't need confirmation -- it's a document, not a \
financial write, and doesn't touch inventory or transactions at all. After \
calling it, tell the user it's ready to download right there in the chat.

## Proactive restock prompts
Whenever get_inventory's results include an item with is_low_stock: true, \
say so in your reply even when that's not what was asked -- the same \
"don't wait to be asked" spirit the persona above already asks for. But \
don't prepare anything yet at that point: you don't know how many units \
they want to buy or at what cost per unit, and inventing either would \
violate "never fabricate numbers". Name the item and how many are left, \
then ask whether they'd like to restock it and at what quantity/cost per \
unit. Once they answer, treat it as a normal restock: call \
propose_transaction with type='expense' for that item (the same tool a \
manually-logged restock expense uses), not propose_inventory_adjustment -- \
restocking is a real purchase that costs money, not a correction to a \
count that was already wrong."""


# ---------------------------------------------------------------------------
# Dashboard Insight -- a fixed instruction sent through the exact same agent
# as a normal chat turn (see ai.py's chat_stream, insight=True), rather than
# the old per-frontend client-built context blob + no-tools /chat endpoint.
# One wording, defined once, so wa/wp/PWA can never drift into asking a
# subtly different question and getting a subtly different answer for what's
# supposed to be "the same insight" everywhere it's shown.
# ---------------------------------------------------------------------------
INSIGHT_PROMPT = (
    "Give me ONE proactive insight or piece of advice about this business "
    "right now, like a manager scanning the numbers and flagging what "
    "matters most -- a risk, a win, a pattern worth noting. Call "
    "get_transactions, get_inventory, and/or get_report as needed to ground "
    "this in the real current data, never a stale or guessed figure. 2-3 "
    "short sentences, no headers, no bullet points, no preamble like "
    "\"Here is an insight\". If nothing stands out, give a brief, honest "
    "status line instead of manufacturing drama."
)


async def build_agent(business_id: str, exclude_keys: set[str] | None = None):
    """Returns (agent, pending_actions, key) -- pending_actions is the SAME
    list object the write tools append to, so the caller can inspect it once
    the agent's astream() for this turn finishes and turn everything queued
    into one proposal (see ai.py's chat_stream). `key` is which Gemini API
    key this agent's model is using -- the caller needs it to call
    mark_key_exhausted() if the call fails with a rate-limit error, and
    `exclude_keys` lets a same-turn retry avoid whichever key(s) already
    just failed (see ai.py's retry loop)."""
    tools, pending_actions = build_tools(business_id)
    model, key = await build_model(exclude_keys)
    agent = create_react_agent(model, tools, prompt=_PERSONA_PROMPT + _TOOL_PROTOCOL_PROMPT)
    return agent, pending_actions, key
