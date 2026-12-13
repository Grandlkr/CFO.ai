import os
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from datetime import date as Date
from dotenv import load_dotenv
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

class TransactionCreate(BaseModel):
    business_id: str
    type: str
    amount: float
    category: str
    date: Date
    note: str | None = None


class TransactionUpdate(BaseModel):
    business_id: str | None = None
    type: str | None = None
    amount: float | None = None
    category: str | None = None
    date: Date | None = None
    note: str | None = None


async def _require_member(user_id: str, business_id: str) -> None:
    """General access gate -- any role (owner or staff)."""
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")


async def _require_can_edit_records(user_id: str, business_id: str) -> None:
    """Stricter gate for correcting or removing an existing record. Any
    member can log (create) a transaction, but editing or deleting one after
    the fact needs the can_edit_records grant -- always true for an owner,
    opt-in for staff -- so a log stays a real audit trail by default rather
    than something any member could quietly alter or erase."""
    if not await chatlogic.member_has_permission(user_id, business_id, "can_edit_records"):
        raise HTTPException(status_code=403, detail="You don't have permission to edit or delete records for this business")


@router.post("/transactions")
async def create_transaction(transaction: TransactionCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, transaction.business_id)
    payload = transaction.model_dump(mode="json")
    payload["created_by"] = user_id
    result = await supabase.table("transactions").insert(payload).execute()
    await cache.invalidate_business(transaction.business_id)
    return result.data

@router.get("/transactions/{business_id}")
async def get_transactions(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    key = cache.transactions_raw_key(business_id)
    cached = await cache.get_json(key)
    rows = cached if cached is not None else None
    if rows is None:
        result = await supabase.table("transactions").select("*").eq("business_id", business_id).execute()
        rows = result.data
        await cache.set_json(key, rows)
    # Applied AFTER the cache read/write, on this request's own fresh copy --
    # the cached blob itself must stay the plain raw row shape (created_by
    # uuid and all), same reasoning as chatlogic.attach_logged_by's docstring.
    return await chatlogic.attach_logged_by(business_id, rows or [])

@router.patch("/transactions/{business_id}/{transaction_id}")
async def update_transaction(business_id: str, transaction_id: str, transaction: TransactionUpdate, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    # A caller-supplied business_id in the body could otherwise reassign the
    # transaction to a business the path's ownership check never covered --
    # the path's business_id is the only one trusted here.
    payload = transaction.model_dump(mode="json", exclude_unset=True)
    payload.pop("business_id", None)
    payload["edited_by"] = user_id
    result = await supabase.table("transactions").update(payload).eq("business_id", business_id).eq("id", transaction_id).execute()
    # Nothing matched (wrong id, or another business's row): a 404, not a
    # 200 with [] -- and no edit-history row for an edit that never happened.
    if not result.data:
        raise HTTPException(status_code=404, detail="Transaction not found")
    try:
        # Append-only audit log (see migrations/supabase_transaction_edit_history.sql)
        # -- best-effort, same as push.py's send calls: never let a logging
        # side effect fail the edit the user actually asked for.
        await supabase.table("transaction_edit_history").insert({
            "transaction_id": transaction_id,
            "business_id": business_id,
            "edited_by": user_id,
        }).execute()
    except Exception:
        pass
    await cache.invalidate_business(business_id)
    return result.data

@router.get("/transactions/{business_id}/{transaction_id}/history")
async def get_transaction_edit_history(business_id: str, transaction_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    result = (
        await supabase.table("transaction_edit_history")
        .select("*")
        .eq("business_id", business_id)
        .eq("transaction_id", transaction_id)
        .order("edited_at", desc=True)
        .execute()
    )
    rows = result.data or []
    names = await chatlogic.fetch_profiles([r.get("edited_by") for r in rows])
    for r in rows:
        r["edited_by_name"] = names.get(r.get("edited_by")) or "A team member"
    return rows

@router.delete("/transactions/{business_id}/{transaction_id}")
async def delete_transaction(business_id: str, transaction_id: str, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    result = await supabase.table("transactions").delete().eq("business_id", business_id).eq("id", transaction_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Transaction not found")
    await cache.invalidate_business(business_id)
    return result.data
