import os
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from datetime import date as Date
from dotenv import load_dotenv
from supabase import create_client, Client

import cache
import chatlogic
from auth import get_current_user

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
supabase: Client = create_client(url, key)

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


async def _require_owner(user_id: str, business_id: str) -> None:
    if not await chatlogic.user_owns_business(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")


@router.post("/transactions")
async def create_transaction(transaction: TransactionCreate, user_id: str = Depends(get_current_user)):
    await _require_owner(user_id, transaction.business_id)
    result = supabase.table("transactions").insert(transaction.model_dump(mode="json")).execute()
    await cache.invalidate_business(transaction.business_id)
    return result.data

@router.get("/transactions/{business_id}")
async def get_transactions(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_owner(user_id, business_id)
    key = cache.transactions_raw_key(business_id)
    cached = await cache.get_json(key)
    if cached is not None:
        return cached
    result = supabase.table("transactions").select("*").eq("business_id", business_id).execute()
    await cache.set_json(key, result.data)
    return result.data

@router.patch("/transactions/{business_id}/{transaction_id}")
async def update_transaction(business_id: str, transaction_id: str, transaction: TransactionUpdate, user_id: str = Depends(get_current_user)):
    await _require_owner(user_id, business_id)
    # A caller-supplied business_id in the body could otherwise reassign the
    # transaction to a business the path's ownership check never covered --
    # the path's business_id is the only one trusted here.
    payload = transaction.model_dump(mode="json", exclude_unset=True)
    payload.pop("business_id", None)
    result = supabase.table("transactions").update(payload).eq("business_id", business_id).eq("id", transaction_id).execute()
    await cache.invalidate_business(business_id)
    return result.data

@router.delete("/transactions/{business_id}/{transaction_id}")
async def delete_transaction(business_id: str, transaction_id: str, user_id: str = Depends(get_current_user)):
    await _require_owner(user_id, business_id)
    result = supabase.table("transactions").delete().eq("business_id", business_id).eq("id", transaction_id).execute()
    await cache.invalidate_business(business_id)
    return result.data
