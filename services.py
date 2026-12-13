import os
import uuid
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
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

IMAGE_BUCKET = "service-images"
ALLOWED_IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}


class ServiceCreate(BaseModel):
    business_id: str
    name: str
    price: float
    image_url: str | None = None


class ServiceUpdate(BaseModel):
    business_id: str | None = None
    name: str | None = None
    price: float | None = None
    image_url: str | None = None


async def _require_member(user_id: str, business_id: str) -> None:
    """General access gate -- any role (owner or staff)."""
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")


async def _require_can_edit_records(user_id: str, business_id: str) -> None:
    """Stricter gate for correcting or removing an existing service -- same
    reasoning as inventory.py's version of this check."""
    if not await chatlogic.member_has_permission(user_id, business_id, "can_edit_records"):
        raise HTTPException(status_code=403, detail="You don't have permission to edit or delete records for this business")


async def _require_service_business(business_id: str) -> None:
    """The reverse of inventory.py's guard -- an item-based business has no
    use for a services catalog, so block writes to one just as defensively
    as inventory.py blocks writes to a service business's (nonexistent)
    inventory."""
    business = await chatlogic.fetch_business(business_id)
    if (business or {}).get("business_type") != "service":
        raise HTTPException(status_code=400, detail="This business doesn't use a services catalog")


@router.post("/services")
async def create_service(service: ServiceCreate, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, service.business_id)
    await _require_service_business(service.business_id)
    payload = service.model_dump(mode="json")
    payload["created_by"] = user_id
    result = await supabase.table("services").insert(payload).execute()
    await cache.invalidate_business(service.business_id)
    return result.data

@router.get("/services/{business_id}")
async def get_services(business_id: str, user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    key = cache.services_key(business_id)
    cached = await cache.get_json(key)
    items = cached
    if items is None:
        result = await supabase.table("services").select("*").eq("business_id", business_id).execute()
        items = result.data
        await cache.set_json(key, items)
    return await chatlogic.attach_logged_by(business_id, items or [])

@router.patch("/services/{business_id}/{service_id}")
async def update_service(business_id: str, service_id: str, service: ServiceUpdate, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    # A caller-supplied business_id in the body could otherwise reassign the
    # service to a business the path's ownership check never covered -- the
    # path's business_id is the only one trusted here.
    payload = service.model_dump(mode="json", exclude_unset=True)
    payload.pop("business_id", None)
    payload["edited_by"] = user_id
    result = await supabase.table("services").update(payload).eq("business_id", business_id).eq("id", service_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Service not found")
    await cache.invalidate_business(business_id)
    return result.data

@router.delete("/services/{business_id}/{service_id}")
async def delete_service(business_id: str, service_id: str, user_id: str = Depends(get_current_user)):
    await _require_can_edit_records(user_id, business_id)
    result = await supabase.table("services").delete().eq("business_id", business_id).eq("id", service_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Service not found")
    await cache.invalidate_business(business_id)
    return result.data


@router.post("/services/{business_id}/{service_id}/image")
async def upload_service_image(business_id: str, service_id: str, file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    await _require_member(user_id, business_id)
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="Image must be a PNG, JPEG, or WebP image")
    contents = await file.read()
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail=too_large_message("Image", MAX_IMAGE_BYTES))

    ext = ALLOWED_IMAGE_TYPES[file.content_type]
    # A fresh filename per upload (not overwriting service_id.ext in place)
    # sidesteps CDN/browser caching serving a stale photo after a re-upload,
    # same reasoning as inventory.py's image upload.
    path = f"{business_id}/{service_id}/{uuid.uuid4().hex}.{ext}"
    await supabase.storage.from_(IMAGE_BUCKET).upload(path, contents, upload_options(file.content_type))
    public_url = await supabase.storage.from_(IMAGE_BUCKET).get_public_url(path)
    previous = await supabase.table("services").select("image_url").eq("business_id", business_id).eq("id", service_id).execute()
    previous_url = (previous.data or [{}])[0].get("image_url")

    result = (
        await supabase.table("services")
        .update({"image_url": public_url})
        .eq("business_id", business_id)
        .eq("id", service_id)
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Service not found")
    await remove_replaced(supabase, IMAGE_BUCKET, previous_url, public_url)
    await cache.invalidate_business(business_id)
    return rows[0]
