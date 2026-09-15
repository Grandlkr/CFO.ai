import os
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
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

LOGO_BUCKET = "business-logos"
ALLOWED_LOGO_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
MAX_LOGO_BYTES = 2 * 1024 * 1024  # 2MB, matches the bucket's own file_size_limit

# Set once at business creation, never changed after -- the app is priced
# and reported in this currency for the business's whole lifetime.
Currency = Literal["NGN", "GHS", "KES", "ZAR", "XOF", "XAF", "RWF"]


class BusinessCreate(BaseModel):
    user_id: str
    name: str
    opening_balance: float = 0
    currency: Currency = "NGN"


@router.post("/businesses")
async def create_business(business: BusinessCreate, user_id: str = Depends(get_current_user)):
    # The body carries its own user_id (the frontend has always sent it, and
    # other endpoints/tables key off it) -- trust the token's subject over
    # it rather than removing the field, so a caller can't create a business
    # under someone else's account by just changing the body.
    if business.user_id != user_id:
        raise HTTPException(status_code=403, detail="Cannot create a business for another user")
    result = supabase.table("businesses").insert(business.model_dump(mode="json")).execute()
    await cache.invalidate_user_businesses(business.user_id)
    return result.data

@router.get("/businesses/{user_id}")
async def get_businesses(user_id: str, caller_id: str = Depends(get_current_user)):
    if user_id != caller_id:
        raise HTTPException(status_code=403, detail="Not authorized for this user")
    key = cache.businesses_list_key(user_id)
    cached = await cache.get_json(key)
    if cached is not None:
        return cached
    result = supabase.table("businesses").select("*").eq("user_id", user_id).order("created_at").execute()
    await cache.set_json(key, result.data)
    return result.data


@router.post("/businesses/{business_id}/logo")
async def upload_business_logo(business_id: str, file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_owns_business(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    if file.content_type not in ALLOWED_LOGO_TYPES:
        raise HTTPException(status_code=400, detail="Logo must be a PNG, JPEG, or WebP image")
    contents = await file.read()
    if len(contents) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=400, detail="Logo must be 2MB or smaller")

    ext = ALLOWED_LOGO_TYPES[file.content_type]
    # A fresh filename per upload (not overwriting business_id.ext in place)
    # sidesteps CDN/browser caching serving a stale logo after a re-upload.
    path = f"{business_id}/{uuid.uuid4().hex}.{ext}"
    supabase.storage.from_(LOGO_BUCKET).upload(path, contents, {"content-type": file.content_type})
    public_url = supabase.storage.from_(LOGO_BUCKET).get_public_url(path)

    result = supabase.table("businesses").update({"logo_url": public_url}).eq("id", business_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Business not found")
    await cache.invalidate_business(business_id)
    await cache.invalidate_user_businesses(rows[0]["user_id"])
    return rows[0]


class BusinessUpdate(BaseModel):
    name: str


@router.patch("/businesses/{business_id}")
async def update_business(business_id: str, body: BusinessUpdate, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_owns_business(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Business name cannot be empty")
    result = supabase.table("businesses").update({"name": name}).eq("id", business_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Business not found")
    await cache.invalidate_business(business_id)
    await cache.invalidate_user_businesses(user_id)
    return rows[0]


def _purge_business_records(business_id: str) -> None:
    """Delete every row/file that hangs off a business, everywhere except the
    `businesses` row itself. Shared by delete_business (one business) and
    delete_account (every business the user owns) so both cascades stay in
    sync -- no ON DELETE CASCADE is configured on these FKs (confirmed by
    every manual test-data cleanup this session needing to delete children
    first), so deleting the business row alone would just fail with a
    foreign-key violation. Order matters: children before the parent."""
    supabase.table("transactions").delete().eq("business_id", business_id).execute()
    supabase.table("inventory_items").delete().eq("business_id", business_id).execute()
    supabase.table("chat_messages").delete().eq("business_id", business_id).execute()
    supabase.table("report_history").delete().eq("business_id", business_id).execute()

    # Best-effort -- an orphaned logo file left in storage isn't worth
    # failing the whole delete over. (inventory-images files sit one level
    # deeper, under {business_id}/{inventory_id}/..., so a flat .list() here
    # wouldn't reach them -- a pre-existing gap, not introduced by this.)
    try:
        files = supabase.storage.from_(LOGO_BUCKET).list(business_id)
        if files:
            supabase.storage.from_(LOGO_BUCKET).remove([f"{business_id}/{f['name']}" for f in files])
    except Exception:
        pass


@router.delete("/businesses/{business_id}")
async def delete_business(business_id: str, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_owns_business(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")

    _purge_business_records(business_id)

    result = supabase.table("businesses").delete().eq("id", business_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Business not found")
    await cache.invalidate_business(business_id)
    await cache.invalidate_user_businesses(user_id)
    await cache.invalidate_chat_history(business_id)
    return {"ok": True}


@router.delete("/account")
async def delete_account(user_id: str = Depends(get_current_user)):
    """Permanently deletes the caller's account: every business they own
    (and everything that hangs off each one, via _purge_business_records),
    then the Supabase Auth user itself. Irreversible -- there is no
    confirmation step here, the frontend is responsible for that."""
    result = supabase.table("businesses").select("id").eq("user_id", user_id).execute()
    business_ids = [row["id"] for row in (result.data or [])]

    for business_id in business_ids:
        _purge_business_records(business_id)
    if business_ids:
        supabase.table("businesses").delete().eq("user_id", user_id).execute()
        for business_id in business_ids:
            await cache.invalidate_business(business_id)
            await cache.invalidate_chat_history(business_id)

    # Deletes the Supabase Auth user outright -- requires the service-role
    # key this client already runs with (the same admin API used to create
    # the inventory-images bucket). This also revokes every session/refresh
    # token for the account immediately.
    try:
        supabase.auth.admin.delete_user(user_id)
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Your business data was removed, but the account itself could not be deleted: {e}",
        )

    await cache.invalidate_user_businesses(user_id)
    return {"ok": True}
