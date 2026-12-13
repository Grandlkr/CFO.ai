import os
import uuid
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from datetime import date
from dotenv import load_dotenv
from supabase import AsyncClient

import cache
import chatlogic
from images import MAX_IMAGE_BYTES, remove_replaced, too_large_message, upload_options
from auth import get_current_user

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
# Async client: every query is awaited, so a database round trip no longer
# blocks the event loop (and every other request on this worker) the way
# the synchronous client did inside these async routes.
supabase: AsyncClient = AsyncClient(url, key)

router = APIRouter()

IMAGE_BUCKET = "inventory-images"
ALLOWED_IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}


class InventoryCreate(BaseModel):
    business_id: str
    name: str
    quantity: int
    cost_price: float
    sell_price: float
    note: str | None = None
    image_url: str | None = None


class InventoryUpdate(BaseModel):
    business_id: str | None = None
    name: str | None = None
    quantity: int | None = None
    cost_price: float | None = None
    sell_price: float | None = None
    note: str | None = None
    image_url: str | None = None


class InventoryAdjust(BaseModel):
    # Positive to restock, negative to sell -- same sign convention every
    # call site already used for its client-computed delta.
    delta: int


async def _require_member(user_id: str, business_id: str) -> None:
    """General access gate -- any role (owner or staff)."""
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")


async def _require_can_edit_records(user_id: str, business_id: str) -> None:
    """Stricter gate for correcting or removing an existing item. Any member
    can add stock (create) and record the routine sale/restock quantity
    effect (adjust), but overriding a field outright (PATCH) or deleting an
    item needs the can_edit_records grant -- same reasoning as db.py's
    version of this check."""
    if not await chatlogic.member_has_permission(user_id, business_id, "can_edit_records"):
        raise HTTPException(status_code=403, detail="You don't have permission to edit or delete records for this business")


@router.post("/inventory")
async def create_inventory(inventory: InventoryCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, inventory.business_id)
    business = await chatlogic.fetch_business(inventory.business_id)
    if (business or {}).get("business_type") == "service":
        raise HTTPException(status_code=400, detail="This business doesn't track inventory")
    payload = inventory.model_dump(mode="json")
    payload["created_by"] = user_id
    result = await supabase.table("inventory_items").insert(payload).execute()
    await cache.invalidate_business(inventory.business_id)
    return result.data

@router.get("/inventory/{business_id}")
async def get_inventory(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    key = cache.inventory_key(business_id)
    cached = await cache.get_json(key)
    items = cached
    if items is None:
        result = await supabase.table("inventory_items").select("*").eq("business_id", business_id).execute()
        items = result.data
        await cache.set_json(key, items)
    # Applied AFTER the cache read/write, on this request's own fresh copy --
    # the cached blob (shared with chatlogic.fetch_inventory) must stay the
    # plain raw row shape, same reasoning as chatlogic.attach_logged_by's
    # docstring.
    return await chatlogic.attach_logged_by(business_id, items or [])

@router.patch("/inventory/{business_id}/{inventory_id}")
async def update_inventory(business_id: str, inventory_id: str, inventory: InventoryUpdate, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    # A caller-supplied business_id in the body could otherwise reassign the
    # item to a business the path's ownership check never covered -- the
    # path's business_id is the only one trusted here.
    payload = inventory.model_dump(mode="json", exclude_unset=True)
    payload.pop("business_id", None)
    payload["edited_by"] = user_id
    result = await supabase.table("inventory_items").update(payload).eq("business_id", business_id).eq("id", inventory_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Stock item not found")
    await cache.invalidate_business(business_id)
    return result.data

@router.delete("/inventory/{business_id}/{inventory_id}")
async def delete_inventory(business_id: str, inventory_id: str, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    result = await supabase.table("inventory_items").delete().eq("business_id", business_id).eq("id", inventory_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Stock item not found")
    await cache.invalidate_business(business_id)
    return result.data


@router.post("/inventory/{business_id}/{inventory_id}/adjust")
async def adjust_inventory(business_id: str, inventory_id: str, body: InventoryAdjust, user_id: str = Depends(get_current_user)):
    """Atomically add body.delta to the item's quantity (floored at 0) via
    the adjust_inventory_quantity Postgres function (supabase_adjust_
    inventory_quantity.sql) -- a single UPDATE ... SET quantity = quantity +
    delta run by the database, not a read-then-write in this process. Use
    this instead of PATCH .../inventory/{id} with a client-computed quantity
    whenever the new value is "current +/- N" rather than a value the user
    actually typed (renaming, editing cost/sell price stay plain PATCHes).
    Member-level, not owner-only: this is the routine stock effect of a
    normal sale/restock, the same thing staff are already allowed to log."""
    await _require_member(user_id, business_id)
    business = await chatlogic.fetch_business(business_id)
    if (business or {}).get("business_type") == "service":
        raise HTTPException(status_code=400, detail="This business doesn't track inventory")
    result = await supabase.rpc(
        "adjust_inventory_quantity",
        {"p_business_id": business_id, "p_item_id": inventory_id, "p_delta": body.delta},
    ).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Stock item not found")
    await cache.invalidate_business(business_id)
    return rows[0]


@router.post("/inventory/{business_id}/{inventory_id}/image")
async def upload_inventory_image(business_id: str, inventory_id: str, file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="Image must be a PNG, JPEG, or WebP image")
    contents = await file.read()
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail=too_large_message("Image", MAX_IMAGE_BYTES))

    ext = ALLOWED_IMAGE_TYPES[file.content_type]
    # A fresh filename per upload (not overwriting inventory_id.ext in place)
    # sidesteps CDN/browser caching serving a stale photo after a re-upload,
    # same reasoning as businesses.py's logo upload.
    path = f"{business_id}/{inventory_id}/{uuid.uuid4().hex}.{ext}"
    await supabase.storage.from_(IMAGE_BUCKET).upload(path, contents, upload_options(file.content_type))
    public_url = await supabase.storage.from_(IMAGE_BUCKET).get_public_url(path)
    previous = await supabase.table("inventory_items").select("image_url").eq("business_id", business_id).eq("id", inventory_id).execute()
    previous_url = (previous.data or [{}])[0].get("image_url")

    result = (
        await supabase.table("inventory_items")
        .update({"image_url": public_url})
        .eq("business_id", business_id)
        .eq("id", inventory_id)
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Stock item not found")
    await remove_replaced(supabase, IMAGE_BUCKET, previous_url, public_url)
    await cache.invalidate_business(business_id)
    return rows[0]
