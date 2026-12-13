"""
Credit sales/purchases and loans -- see migrations/supabase_credit_debt_system.sql
and memory/owo-credit-debt-system-design.md for the full reasoning this was
designed against. The short version:

- Trade credit (a sale/purchase made on credit): a normal `transactions` row
  is created immediately, at the moment of sale/purchase, elsewhere (db.py's
  POST /transactions) -- so Reports/dashboard/chat see it right away, same
  as a cash sale. This module just tracks the debt itself and its
  repayments; it never creates a transaction for trade debts, since the
  original one already covers the P&L side. Cash timing is reconciled by
  whatever reads the debts list (outstanding = total_repayable_amount minus
  payments so far), not by anything in here.
- A loan: disbursement creates NO transaction (borrowed cash isn't revenue,
  lent cash isn't an expense) -- the debts row itself is the record. Each
  repayment creates a transaction ONLY for its interest share (see
  chatlogic.loan_interest_share): an expense on a loan the business took,
  income on a loan it gave. The principal part is a balance-sheet movement,
  never P&L -- logging the whole repayment as an expense understated profit.

No interest amortization: a loan's total_repayable_amount is one number the
caller provides (what was agreed to be paid back), never computed from a
rate/schedule. The frontend must say this in plain words when it ships.

recurring_schedules covers both a loan's repayment schedule (debt_id set)
and a plain recurring expense like rent (debt_id null) with the same
"fulfill" action -- matching every other write in this app, a due schedule
is a reminder, never something that posts a transaction on its own.
"""
import os
from datetime import date
from typing import Literal, cast

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from supabase import AsyncClient

import cache
import chatlogic
from auth import get_current_user

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
# Async client: every query is awaited, so a database round trip no longer
# blocks the event loop (and every other request on this worker) the way
# the synchronous client did inside these async routes.
supabase: AsyncClient = AsyncClient(url, key)

router = APIRouter()


async def _require_member(user_id: str, business_id: str) -> None:
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")


async def _require_can_edit_records(user_id: str, business_id: str) -> None:
    """Correcting or removing a debt, payment, or schedule needs the same
    can_edit_records grant as editing a transaction/inventory item --
    logging a NEW one (create_debt, add_debt_payment, fulfill) stays
    member-level, same audit-trail reasoning as everywhere else."""
    if not await chatlogic.member_has_permission(user_id, business_id, "can_edit_records"):
        raise HTTPException(status_code=403, detail="You don't have permission to edit or delete records for this business")


# Fetch/summarize/payment/fulfill logic all lives in chatlogic.py now --
# shared with the chat agent's own debt tools, see that module's own header
# comment on the section for why (avoids a circular import and, more
# importantly, means this REST layer and the chat tools can never compute
# amount_paid/status differently for the same debt).
# ---------------------------------------------------------------------------
# Counterparties -- customers, suppliers, lenders. Deliberately no fuzzy
# name-matching/auto-create here (unlike inventory item resolution in
# chatlogic.py) -- that only matters for the chat agent's free-text tool
# inputs, which this pass doesn't build yet (see the module docstring).
# Manual/frontend callers resolve a counterparty_id from the list below
# themselves, same as TransactionCreate/InventoryCreate take a plain id.
# ---------------------------------------------------------------------------
class CounterpartyCreate(BaseModel):
    business_id: str
    name: str
    kind: Literal["customer", "supplier", "lender", "other"] = "other"


@router.post("/counterparties")
async def create_counterparty(body: CounterpartyCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, body.business_id)
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required")
    payload = {"business_id": body.business_id, "name": name, "kind": body.kind, "created_by": user_id}
    result = await supabase.table("counterparties").insert(payload).execute()
    await cache.invalidate_counterparties(body.business_id)
    return result.data


@router.get("/counterparties/{business_id}")
async def list_counterparties(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    return await chatlogic.fetch_counterparties(business_id)


# ---------------------------------------------------------------------------
# Debts -- direction ('receivable' | 'payable') x origin ('trade' | 'loan' |
# 'other'). amount_paid/outstanding/status are always computed here from
# debt_payments, never stored -- same reasoning as chatlogic.compute_report
# aggregating transactions fresh rather than caching a derived total that
# could drift.
# ---------------------------------------------------------------------------
class DebtCreate(BaseModel):
    business_id: str
    counterparty_id: str
    direction: Literal["receivable", "payable"]
    origin: Literal["trade", "loan", "other"] = "trade"
    principal_amount: float
    # Defaults to principal_amount when omitted -- always correct for trade
    # (no interest concept applies); a loan should set this explicitly to
    # whatever was actually agreed to be paid back.
    total_repayable_amount: float | None = None
    # Set for a 'trade' debt (the sale/purchase transaction created
    # elsewhere, at the same moment) -- never set for a 'loan' (a
    # disbursement has no transaction, see module docstring).
    linked_transaction_id: str | None = None
    due_date: date | None = None
    description: str | None = None


class DebtUpdate(BaseModel):
    # direction/origin/principal_amount/counterparty_id are intentionally
    # not editable -- those define what the debt fundamentally IS; a wrong
    # entry gets deleted and re-created, not corrected in place.
    total_repayable_amount: float | None = None
    due_date: date | None = None
    description: str | None = None


@router.post("/debts")
async def create_debt(body: DebtCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, body.business_id)
    if body.principal_amount <= 0:
        raise HTTPException(status_code=400, detail="principal_amount must be positive")
    counterparty = await chatlogic.get_counterparty(body.business_id, body.counterparty_id)
    if not counterparty:
        raise HTTPException(status_code=404, detail="Counterparty not found for this business")

    payload = {
        "business_id": body.business_id,
        "counterparty_id": body.counterparty_id,
        "direction": body.direction,
        "origin": body.origin,
        "principal_amount": body.principal_amount,
        "total_repayable_amount": body.total_repayable_amount if body.total_repayable_amount is not None else body.principal_amount,
        "linked_transaction_id": body.linked_transaction_id,
        "due_date": body.due_date.isoformat() if body.due_date else None,
        "description": body.description,
        "created_by": user_id,
    }
    result = await supabase.table("debts").insert(payload).execute()
    await cache.invalidate_debts(body.business_id)
    return result.data


@router.get("/debts/{business_id}")
async def list_debts(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    debts = await chatlogic.get_debts_summarized(business_id)
    return await chatlogic.attach_logged_by(business_id, debts)


@router.patch("/debts/{business_id}/{debt_id}")
async def update_debt(business_id: str, debt_id: str, body: DebtUpdate, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    payload = body.model_dump(mode="json", exclude_unset=True)
    if not payload:
        raise HTTPException(status_code=400, detail="Nothing to update")
    payload["edited_by"] = user_id
    result = await supabase.table("debts").update(payload).eq("business_id", business_id).eq("id", debt_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Debt not found")
    await cache.invalidate_debts(business_id)
    return rows[0]


@router.delete("/debts/{business_id}/{debt_id}")
async def delete_debt(business_id: str, debt_id: str, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    # debt_payments cascade via ON DELETE CASCADE -- no manual cleanup here.
    # Any transactions those payments created (loan repayments) are left in
    # place deliberately -- deleting the DEBT record shouldn't silently
    # erase real cash-movement history from Reports.
    result = await supabase.table("debts").delete().eq("business_id", business_id).eq("id", debt_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Debt not found")
    await cache.invalidate_debts(business_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Debt payments -- the one place origin actually changes behavior. Shared
# between the direct endpoint below and fulfill_recurring_schedule, so the
# loan-creates-a-transaction logic exists exactly once.
# ---------------------------------------------------------------------------
class DebtPaymentCreate(BaseModel):
    amount: float
    # Named payment_date, not date -- a field literally named `date` on a
    # Pydantic model collides with the `date` type import itself during
    # Python 3.14's lazy annotation evaluation (confirmed directly: it
    # crashes the app at import time with "unsupported operand type(s) for
    # |: 'NoneType' and 'NoneType'", since the field name shadows the type
    # inside the class's own annotation namespace).
    payment_date: date | None = None
    note: str | None = None


@router.post("/debts/{business_id}/{debt_id}/payments")
async def add_debt_payment(business_id: str, debt_id: str, body: DebtPaymentCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    try:
        return await chatlogic.record_debt_payment(business_id, debt_id, body.amount, body.payment_date or chatlogic.today_local(), body.note, user_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/debts/{business_id}/{debt_id}/payments")
async def list_debt_payments(business_id: str, debt_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    debt_row = await chatlogic.get_debt(business_id, debt_id)
    if not debt_row:
        raise HTTPException(status_code=404, detail="Debt not found")
    result = await supabase.table("debt_payments").select("*").eq("debt_id", debt_id).order("date").execute()
    rows = cast(list[dict], result.data or [])
    return await chatlogic.attach_logged_by(business_id, rows)


@router.delete("/debts/{business_id}/{debt_id}/payments/{payment_id}")
async def delete_debt_payment(business_id: str, debt_id: str, payment_id: str, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    # The debt must belong to the business in the URL -- the permission
    # check above is for THAT business, and this deletes a transaction too.
    if not await chatlogic.get_debt(business_id, debt_id):
        raise HTTPException(status_code=404, detail="Debt not found")
    result = await supabase.table("debt_payments").select("*").eq("id", payment_id).eq("debt_id", debt_id).execute()
    rows = cast(list[dict], result.data or [])
    if not rows:
        raise HTTPException(status_code=404, detail="Payment not found")
    payment = rows[0]

    await supabase.table("debt_payments").delete().eq("id", payment_id).execute()
    # Cleans up the expense transaction a loan-repayment payment created --
    # otherwise deleting a mistaken payment leaves a phantom expense sitting
    # in Reports with nothing behind it anymore.
    if payment.get("linked_transaction_id"):
        await supabase.table("transactions").delete().eq("business_id", business_id).eq("id", payment["linked_transaction_id"]).execute()
        await cache.invalidate_business(business_id)

    await cache.invalidate_debts(business_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Recurring schedules -- covers a loan's repayment schedule (debt_id set)
# and a plain recurring expense/income (debt_id null) with the same
# "fulfill" action. Never auto-posts -- matches every other write in this
# app, a due schedule is a reminder until explicitly confirmed.
# ---------------------------------------------------------------------------
Frequency = Literal["weekly", "monthly", "quarterly", "yearly", "custom_days"]


class RecurringScheduleCreate(BaseModel):
    business_id: str
    debt_id: str | None = None
    # Only meaningful when debt_id is null -- a loan-linked schedule is
    # always an expense (repaying what's owed), implied by the debt itself.
    kind: Literal["expense", "income"] = "expense"
    category: str
    amount_per_period: float
    frequency: Frequency
    custom_interval_days: int | None = None
    next_due_date: date
    end_date: date | None = None


class RecurringScheduleUpdate(BaseModel):
    category: str | None = None
    amount_per_period: float | None = None
    frequency: Frequency | None = None
    custom_interval_days: int | None = None
    next_due_date: date | None = None
    end_date: date | None = None
    active: bool | None = None


@router.post("/recurring-schedules")
async def create_recurring_schedule(body: RecurringScheduleCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, body.business_id)
    if body.debt_id and not await chatlogic.get_debt(body.business_id, body.debt_id):
        raise HTTPException(status_code=404, detail="Debt not found for this business")
    error = chatlogic.validate_schedule_fields(
        body.frequency, body.custom_interval_days, body.amount_per_period, body.next_due_date, body.end_date
    )
    if error:
        raise HTTPException(status_code=400, detail=error)

    payload = {
        "business_id": body.business_id,
        "debt_id": body.debt_id,
        "kind": body.kind,
        "category": body.category,
        "amount_per_period": body.amount_per_period,
        "frequency": body.frequency,
        "custom_interval_days": body.custom_interval_days if body.frequency == "custom_days" else None,
        "next_due_date": body.next_due_date.isoformat(),
        "end_date": body.end_date.isoformat() if body.end_date else None,
        "created_by": user_id,
    }
    result = await supabase.table("recurring_schedules").insert(payload).execute()
    await cache.invalidate_recurring_schedules(body.business_id)
    return result.data


@router.get("/recurring-schedules/{business_id}")
async def list_recurring_schedules(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    schedules = await chatlogic.fetch_recurring_schedules(business_id)
    return await chatlogic.attach_logged_by(business_id, schedules)


@router.patch("/recurring-schedules/{business_id}/{schedule_id}")
async def update_recurring_schedule(business_id: str, schedule_id: str, body: RecurringScheduleUpdate, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    payload = body.model_dump(mode="json", exclude_unset=True)
    if not payload:
        raise HTTPException(status_code=400, detail="Nothing to update")
    existing = await chatlogic.get_recurring_schedule(business_id, schedule_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Schedule not found")
    # Validate the row as it will be AFTER the update, so e.g. switching to
    # custom_days without an interval, or moving end_date before the next
    # due date, is caught here rather than as a database 500 (or silently).
    merged = {**existing, **payload}
    error = chatlogic.validate_schedule_fields(
        merged.get("frequency"), merged.get("custom_interval_days"), merged.get("amount_per_period"),
        merged.get("next_due_date"), merged.get("end_date"),
    )
    if error:
        raise HTTPException(status_code=400, detail=error)
    payload["edited_by"] = user_id
    result = await supabase.table("recurring_schedules").update(payload).eq("business_id", business_id).eq("id", schedule_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Schedule not found")
    await cache.invalidate_recurring_schedules(business_id)
    return rows[0]


@router.delete("/recurring-schedules/{business_id}/{schedule_id}")
async def delete_recurring_schedule(business_id: str, schedule_id: str, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    result = await supabase.table("recurring_schedules").delete().eq("business_id", business_id).eq("id", schedule_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Schedule not found")
    await cache.invalidate_recurring_schedules(business_id)
    return {"ok": True}


class ScheduleFulfillInput(BaseModel):
    # Override the schedule's default amount for this one occurrence (e.g.
    # a slightly different rent payment this month) -- omit to use
    # amount_per_period as-is.
    amount: float | None = None
    # Named occurrence_date, not date -- see DebtPaymentCreate.payment_date's
    # comment for why a field literally named `date` breaks at import time.
    occurrence_date: date | None = None
    note: str | None = None


@router.post("/recurring-schedules/{business_id}/{schedule_id}/fulfill")
async def fulfill_recurring_schedule(business_id: str, schedule_id: str, body: ScheduleFulfillInput, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    try:
        return await chatlogic.fulfill_recurring_schedule(
            business_id, schedule_id, body.amount, body.occurrence_date or chatlogic.today_local(), body.note, user_id
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
