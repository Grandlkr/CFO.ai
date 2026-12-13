import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from dotenv import load_dotenv
from supabase import AsyncClient

import cache
import chatlogic
from images import MAX_LOGO_BYTES, remove_replaced, too_large_message, upload_options
from auth import get_current_user
from push import send_push_to_user

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
# Async client: every query is awaited, so a database round trip no longer
# blocks the event loop (and every other request on this worker) the way
# the synchronous client did inside these async routes.
supabase: AsyncClient = AsyncClient(url, key)

router = APIRouter()

LOGO_BUCKET = "business-logos"
ALLOWED_LOGO_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}

# Private (not public like LOGO_BUCKET) -- an export contains full financial
# data, so it's only ever reachable via a time-limited signed URL, never a
# bare public one. Created via the Supabase dashboard, not SQL -- see
# migrations/supabase_business_deletion_lifecycle.sql's header comment.
EXPORT_BUCKET = "business-exports"
# See migrations/supabase_business_deletion_lifecycle.sql for the full
# lifecycle reasoning (propose -> veto window -> archive -> retention ->
# purge, lazily advanced -- no scheduler exists in this codebase).
VETO_WINDOW = timedelta(days=3)
RETENTION_WINDOW = timedelta(days=21)

# Set once at business creation, never changed after -- the app is priced
# and reported in this currency for the business's whole lifetime.
Currency = Literal["NGN", "GHS", "KES", "ZAR", "XOF", "XAF", "RWF"]


class BusinessCreate(BaseModel):
    user_id: str
    name: str
    opening_balance: float = 0
    currency: Currency = "NGN"
    # Set once at creation, never changed after -- same treatment as
    # currency. 'item' (sells physical goods, the full inventory/stock
    # model applies) or 'service' (a salon, repair shop, consultancy --
    # no stock to track, see chatlogic.build_tools/propose_transaction).
    business_type: Literal["item", "service"] = "item"


@router.post("/businesses")
async def create_business(business: BusinessCreate, user_id: str = Depends(get_current_user)):
    # The body carries its own user_id (the frontend has always sent it, and
    # other endpoints/tables key off it) -- trust the token's subject over
    # it rather than removing the field, so a caller can't create a business
    # under someone else's account by just changing the body.
    if business.user_id != user_id:
        raise HTTPException(status_code=403, detail="Cannot create a business for another user")
    result = await supabase.table("businesses").insert(business.model_dump(mode="json")).execute()
    created = result.data[0] if result.data else None
    if created:
        # businesses.user_id (the creator) is no longer the source of truth
        # for access -- business_members is. Every business needs a row here
        # from the moment it's created, or its own creator would fail every
        # membership check that follows.
        await supabase.table("business_members").insert({
            "business_id": created["id"],
            "user_id": user_id,
            "role": "owner",
        }).execute()
        await cache.invalidate_business_members(created["id"])
    await cache.invalidate_user_businesses(business.user_id)
    return result.data

async def _fetch_user_businesses_fresh(user_id: str) -> list[dict]:
    # "Businesses this user has access to" -- via membership, not just
    # businesses.user_id -- so a staff member sees a co-owned business on
    # their own list too, not only its original creator.
    membership = await supabase.table("business_members").select("business_id").eq("user_id", user_id).execute()
    business_ids = [row["business_id"] for row in (membership.data or [])]
    if not business_ids:
        return []
    result = await supabase.table("businesses").select("*").in_("id", business_ids).order("created_at").execute()
    return result.data or []


@router.get("/businesses/{user_id}")
async def get_businesses(user_id: str, caller_id: str = Depends(get_current_user)):
    if user_id != caller_id:
        raise HTTPException(status_code=403, detail="Not authorized for this user")
    key = cache.businesses_list_key(user_id)
    cached = await cache.get_json(key)
    if cached is not None:
        businesses = cached
    else:
        businesses = await _fetch_user_businesses_fresh(user_id)
        await cache.set_json(key, businesses)

    # Lazy lifecycle check -- no scheduler in this codebase, see
    # _finalize_if_due's own docstring. If anything actually advanced
    # (veto window or retention window passed), re-fetch fresh rather than
    # trying to patch the cached list in place.
    due = [b for b in businesses if b.get("status") in ("pending_deletion", "archived")]
    if due:
        any_changed = False
        for business in due:
            if await _finalize_if_due(business):
                any_changed = True
        if any_changed:
            businesses = await _fetch_user_businesses_fresh(user_id)
            await cache.set_json(key, businesses)

    # Archived stays visible only to an owner (so they can restore it) --
    # this is just the list-level view; the real access gate for every
    # data-touching route is chatlogic.user_is_business_member's own
    # archived-business check.
    visible = []
    for business in businesses:
        if business.get("status") == "archived":
            member = await chatlogic.get_business_member(user_id, business["id"])
            if not member or member.get("role") != "owner":
                continue
        visible.append(business)
    return visible


@router.post("/businesses/{business_id}/logo")
async def upload_business_logo(business_id: str, file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    if not await chatlogic.member_has_permission(user_id, business_id, "can_manage_business"):
        raise HTTPException(status_code=403, detail="You don't have permission to change this business's logo")
    if file.content_type not in ALLOWED_LOGO_TYPES:
        raise HTTPException(status_code=400, detail="Logo must be a PNG, JPEG, or WebP image")
    contents = await file.read()
    if len(contents) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=400, detail=too_large_message("Logo", MAX_LOGO_BYTES))

    ext = ALLOWED_LOGO_TYPES[file.content_type]
    # A fresh filename per upload (not overwriting business_id.ext in place)
    # sidesteps CDN/browser caching serving a stale logo after a re-upload.
    path = f"{business_id}/{uuid.uuid4().hex}.{ext}"
    await supabase.storage.from_(LOGO_BUCKET).upload(path, contents, upload_options(file.content_type))
    public_url = await supabase.storage.from_(LOGO_BUCKET).get_public_url(path)

    previous = await supabase.table("businesses").select("logo_url").eq("id", business_id).execute()
    result = await supabase.table("businesses").update({"logo_url": public_url}).eq("id", business_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Business not found")
    await remove_replaced(supabase, LOGO_BUCKET, (previous.data or [{}])[0].get("logo_url"), public_url)
    await cache.invalidate_business(business_id)
    await _invalidate_all_members_businesses(business_id)
    return rows[0]


class BusinessUpdate(BaseModel):
    name: str


@router.patch("/businesses/{business_id}")
async def update_business(business_id: str, body: BusinessUpdate, user_id: str = Depends(get_current_user)):
    if not await chatlogic.member_has_permission(user_id, business_id, "can_manage_business"):
        raise HTTPException(status_code=403, detail="You don't have permission to rename this business")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Business name cannot be empty")
    result = await supabase.table("businesses").update({"name": name}).eq("id", business_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Business not found")
    await cache.invalidate_business(business_id)
    await _invalidate_all_members_businesses(business_id)
    return rows[0]


async def _invalidate_all_members_businesses(business_id: str) -> None:
    """A rename or new logo shows up in EVERY member's businesses list, not
    just the editor's -- clearing only one user's cached list left the other
    members seeing the old name/logo for up to the cache TTL."""
    for member in await chatlogic.fetch_business_members(business_id):
        await cache.invalidate_user_businesses(member["user_id"])


async def _purge_business_records(business_id: str) -> None:
    """Delete every row/file that hangs off a business, everywhere except the
    `businesses` row itself. Shared by delete_business (one business) and
    delete_account (every business the user owns) so both cascades stay in
    sync -- no ON DELETE CASCADE is configured on these FKs (confirmed by
    every manual test-data cleanup this session needing to delete children
    first), so deleting the business row alone would just fail with a
    foreign-key violation. Order matters: children before the parent.

    The debt tables DO cascade from businesses, but debts.counterparty_id
    is ON DELETE RESTRICT -- if Postgres happened to reach counterparties
    before debts during the cascade, the whole delete would fail. Deleting
    them explicitly here, schedules -> debts (payments cascade) ->
    counterparties, removes that dependency on cascade order."""
    await supabase.table("recurring_schedules").delete().eq("business_id", business_id).execute()
    await supabase.table("debts").delete().eq("business_id", business_id).execute()
    await supabase.table("counterparties").delete().eq("business_id", business_id).execute()
    await supabase.table("transactions").delete().eq("business_id", business_id).execute()
    await supabase.table("inventory_items").delete().eq("business_id", business_id).execute()
    await supabase.table("chat_messages").delete().eq("business_id", business_id).execute()
    await supabase.table("report_history").delete().eq("business_id", business_id).execute()

    # Best-effort -- an orphaned logo file left in storage isn't worth
    # failing the whole delete over. (inventory-images files sit one level
    # deeper, under {business_id}/{inventory_id}/..., so a flat .list() here
    # wouldn't reach them -- a pre-existing gap, not introduced by this.)
    try:
        files = await supabase.storage.from_(LOGO_BUCKET).list(business_id)
        if files:
            await supabase.storage.from_(LOGO_BUCKET).remove([f"{business_id}/{f['name']}" for f in files])
    except Exception:
        pass


async def _build_business_export(business_id: str) -> str | None:
    """A full, non-lossy JSON snapshot of everything scoped to this business
    -- delivered to every co-owner the instant deletion is even proposed
    (see delete_business below), independent of whether it's later vetoed,
    restored, or actually purged. A recovery artifact, not a human-readable
    report, hence JSON rather than the PDF exports used elsewhere in this
    app. Returns None (never raises) on any failure -- a failed export must
    never block the deletion proposal itself, the frontend just won't have
    a link to show."""
    try:
        business = (await supabase.table("businesses").select("*").eq("id", business_id).execute()).data
        debts = (await supabase.table("debts").select("*").eq("business_id", business_id).execute()).data or []
        debt_ids = [d["id"] for d in debts]
        export = {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "business": business[0] if business else None,
            "transactions": (await supabase.table("transactions").select("*").eq("business_id", business_id).execute()).data,
            "inventory_items": (await supabase.table("inventory_items").select("*").eq("business_id", business_id).execute()).data,
            "debts": debts,
            "debt_payments": (await supabase.table("debt_payments").select("*").in_("debt_id", debt_ids).execute()).data if debt_ids else [],
            "counterparties": (await supabase.table("counterparties").select("*").eq("business_id", business_id).execute()).data,
            "recurring_schedules": (await supabase.table("recurring_schedules").select("*").eq("business_id", business_id).execute()).data,
            "business_members": (await supabase.table("business_members").select("*").eq("business_id", business_id).execute()).data,
        }
        path = f"{business_id}/{uuid.uuid4().hex}.json"
        await supabase.storage.from_(EXPORT_BUCKET).upload(
            path, json.dumps(export, default=str).encode("utf-8"), {"content-type": "application/json"}
        )
        signed = await supabase.storage.from_(EXPORT_BUCKET).create_signed_url(path, int(RETENTION_WINDOW.total_seconds()))
        return signed.get("signedURL") or signed.get("signedUrl")
    except Exception:
        return None


async def _finalize_if_due(business: dict) -> bool:
    """Lazily advances a business past its veto/retention deadline once
    either has actually passed -- there's no scheduler in this codebase
    (Render's free tier idles down between requests anyway, so a real timer
    wouldn't reliably fire even if built), so this runs opportunistically
    wherever a business is read, primarily GET /businesses/{user_id} (every
    session's most common read). Returns whether anything actually changed;
    a no-op call (nothing due yet) is cheap and safe to make speculatively."""
    status = business.get("status")
    now = datetime.now(timezone.utc)

    if status == "pending_deletion":
        deadline = business.get("deletion_veto_deadline")
        if not deadline or datetime.fromisoformat(deadline) > now:
            return False
        purge_at = now + RETENTION_WINDOW
        await supabase.table("businesses").update({
            "status": "archived", "deletion_veto_deadline": None, "deletion_purge_at": purge_at.isoformat(),
        }).eq("id", business["id"]).execute()
        await supabase.table("business_deletion_requests").update({
            "status": "archived", "archived_at": now.isoformat(),
        }).eq("business_id", business["id"]).eq("status", "pending").execute()
        await cache.invalidate_business(business["id"])
        members = await chatlogic.fetch_business_members(business["id"])
        business_name = business.get("name") or "Your business"
        for member in members:
            if member.get("role") == "owner":
                await send_push_to_user(
                    member["user_id"], "Business archived",
                    f"{business_name} has been archived and is restorable for the next 21 days.",
                    {"type": "business_archived", "business_id": business["id"]},
                )
            await cache.invalidate_user_businesses(member["user_id"])
        return True

    if status == "archived":
        purge_at = business.get("deletion_purge_at")
        if not purge_at or datetime.fromisoformat(purge_at) > now:
            return False
        # The real, final, permanent purge -- reuses the exact same cascade
        # every other hard-delete path in this file already goes through.
        # No explicit "mark business_deletion_requests as purged" update
        # here (confirmed by direct testing, not just reasoned about) --
        # business_deletion_requests.business_id is ON DELETE CASCADE, so
        # the request row is gone the instant the businesses row below is
        # deleted, regardless of write order. Once a business is truly,
        # permanently gone, there's nothing left for that row to usefully
        # reference anyway -- the audit trail's job is tracking a deletion
        # in progress (pending/vetoed/archived/restored) while the business
        # still exists, not surviving its own subject's permanent removal.
        members = await chatlogic.fetch_business_members(business["id"])
        await _purge_business_records(business["id"])
        await supabase.table("businesses").delete().eq("id", business["id"]).execute()
        await cache.invalidate_business(business["id"])
        await cache.invalidate_business_members(business["id"])
        for member in members:
            await cache.invalidate_user_businesses(member["user_id"])
        return True

    return False


@router.post("/businesses/{business_id}/deletion/veto")
async def veto_business_deletion(business_id: str, user_id: str = Depends(get_current_user)):
    """Any co-owner (not just whoever proposed it) can cancel a pending
    deletion within the veto window -- see migrations/supabase_business_
    deletion_lifecycle.sql."""
    if not await chatlogic.user_is_business_owner(user_id, business_id):
        raise HTTPException(status_code=403, detail="Only a business owner can cancel a pending deletion")
    business = await chatlogic.fetch_business(business_id)
    if not business or business.get("status") != "pending_deletion":
        raise HTTPException(status_code=409, detail="No pending deletion to cancel")

    await supabase.table("businesses").update({"status": "active", "deletion_veto_deadline": None}).eq("id", business_id).execute()
    await supabase.table("business_deletion_requests").update({
        "status": "vetoed", "vetoed_by": user_id, "vetoed_at": datetime.now(timezone.utc).isoformat(),
    }).eq("business_id", business_id).eq("status", "pending").execute()
    await cache.invalidate_business(business_id)

    members = await chatlogic.fetch_business_members(business_id)
    business_name = business.get("name") or "The business"
    for member in members:
        await send_push_to_user(
            member["user_id"], "Deletion cancelled", f"{business_name}'s pending deletion was cancelled.",
            {"type": "business_deletion_cancelled", "business_id": business_id},
        )
        await cache.invalidate_user_businesses(member["user_id"])
    return {"ok": True, "status": "active"}


@router.post("/businesses/{business_id}/deletion/restore")
async def restore_business(business_id: str, user_id: str = Depends(get_current_user)):
    """Un-archives a business within its retention window -- owner-only,
    same reasoning as veto above. Worker access is naturally restored the
    moment status flips back to 'active' (see chatlogic.user_is_business_
    member's own archived-business check) -- nothing else to undo, since a
    worker's access/data was never touched at any earlier stage."""
    if not await chatlogic.user_is_business_owner(user_id, business_id):
        raise HTTPException(status_code=403, detail="Only a business owner can restore an archived business")
    business = await chatlogic.fetch_business(business_id)
    if not business or business.get("status") != "archived":
        raise HTTPException(status_code=409, detail="This business isn't archived")

    await supabase.table("businesses").update({
        "status": "active", "deletion_veto_deadline": None, "deletion_purge_at": None,
    }).eq("id", business_id).execute()
    await supabase.table("business_deletion_requests").update({"status": "restored"}).eq("business_id", business_id).eq("status", "archived").execute()
    await cache.invalidate_business(business_id)

    members = await chatlogic.fetch_business_members(business_id)
    business_name = business.get("name") or "The business"
    for member in members:
        await send_push_to_user(
            member["user_id"], "Business restored", f"{business_name} has been restored.",
            {"type": "business_restored", "business_id": business_id},
        )
        await cache.invalidate_user_businesses(member["user_id"])
    return {"ok": True, "status": "active"}


@router.delete("/businesses/{business_id}")
async def delete_business(business_id: str, user_id: str = Depends(get_current_user)):
    """No longer an instant, single-owner-unilateral purge -- proposes
    deletion instead: a veto window any co-owner can cancel, then archived
    (still fully recoverable) for a retention window, then a real permanent
    purge. See _finalize_if_due for how the lifecycle actually advances."""
    if not await chatlogic.user_is_business_owner(user_id, business_id):
        raise HTTPException(status_code=403, detail="Only a business owner can do that")
    business = await chatlogic.fetch_business(business_id)
    if not business:
        raise HTTPException(status_code=404, detail="Business not found")
    if business.get("status", "active") != "active":
        raise HTTPException(status_code=409, detail="A deletion is already pending, or this business is already archived")

    now = datetime.now(timezone.utc)
    veto_deadline = now + VETO_WINDOW
    export_url = await _build_business_export(business_id)

    request_result = await supabase.table("business_deletion_requests").insert({
        "business_id": business_id,
        "requested_by": user_id,
        "veto_deadline": veto_deadline.isoformat(),
        "export_path": export_url,
    }).execute()
    request_row = request_result.data[0] if request_result.data else None

    await supabase.table("businesses").update({
        "status": "pending_deletion", "deletion_veto_deadline": veto_deadline.isoformat(),
    }).eq("id", business_id).execute()
    await cache.invalidate_business(business_id)

    # Every co-owner gets the export link and can veto; every staff member
    # is notified too (per the product decision: notified, never empowered
    # to block) but gets no export link and no veto endpoint access at all
    # (chatlogic.user_is_business_owner gates both above).
    members = await chatlogic.fetch_business_members(business_id)
    business_name = business.get("name") or "your business"
    for member in members:
        if member.get("role") == "owner":
            await send_push_to_user(
                member["user_id"], "Business deletion requested",
                f"{business_name} will be archived in 3 days unless an owner cancels it.",
                {
                    "type": "business_deletion_requested", "business_id": business_id,
                    "export_url": export_url, "veto_deadline": veto_deadline.isoformat(),
                },
            )
        else:
            await send_push_to_user(
                member["user_id"], "Business deletion requested",
                f"An owner has requested to delete {business_name}. It will be archived in 3 days.",
                {"type": "business_deletion_requested", "business_id": business_id},
            )
        await cache.invalidate_user_businesses(member["user_id"])

    return {
        "ok": True, "status": "pending_deletion", "veto_deadline": veto_deadline.isoformat(),
        "export_url": export_url, "request_id": request_row["id"] if request_row else None,
    }


class MemberInvite(BaseModel):
    email: str
    role: Literal["owner", "staff"] = "staff"


class MemberUpdate(BaseModel):
    # Both optional, PATCH-style -- send only what's changing. `permissions`
    # is always the COMPLETE 3-key object when provided (a wholesale
    # overwrite, not a partial merge) -- see MEMBER_PERMISSIONS; unknown
    # keys are silently dropped rather than rejected, so this stays
    # forward-compatible with an older frontend build.
    role: Literal["owner", "staff"] | None = None
    permissions: dict[str, bool] | None = None


def _attach_effective_permissions(member: dict) -> dict:
    member["permissions"] = chatlogic.effective_permissions(member)
    return member


@router.get("/businesses/{business_id}/members/me")
async def get_my_membership(business_id: str, user_id: str = Depends(get_current_user)):
    """The caller's own role AND effective permissions on this business --
    lighter than fetching the whole member list just to find your own row.
    permissions is always fully resolved here (owner -> everything true),
    never the raw stored column -- see chatlogic.effective_permissions."""
    member = await chatlogic.get_business_member(user_id, business_id)
    if not member:
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    return _attach_effective_permissions(member)


@router.get("/businesses/{business_id}/members")
async def list_business_members(business_id: str, user_id: str = Depends(get_current_user)):
    if not await chatlogic.user_is_business_member(user_id, business_id):
        raise HTTPException(status_code=403, detail="Not authorized for this business")
    members = await chatlogic.fetch_business_members(business_id)
    names = await chatlogic.fetch_profiles([m["user_id"] for m in members])
    for m in members:
        m["full_name"] = names.get(m["user_id"])
        _attach_effective_permissions(m)
    return members


async def _find_user_by_email(email: str):
    """No get-user-by-email in supabase-py's admin client -- this pages
    through every account and matches locally. Fine at this app's real
    scale (a handful of members per business); revisit if this endpoint
    ever gets hot."""
    page = 1
    while True:
        response = await supabase.auth.admin.list_users(page=page, per_page=200)
        users = response if isinstance(response, list) else list(getattr(response, "users", []) or [])
        if not users:
            return None
        match = next((u for u in users if (u.email or "").strip().lower() == email), None)
        if match or len(users) < 200:
            return match
        page += 1


@router.post("/businesses/{business_id}/members")
async def add_business_member(business_id: str, body: MemberInvite, user_id: str = Depends(get_current_user)):
    """Adds an existing Òwò account as a member of this business. The
    invitee must already have an account -- there's no email-invite/signup
    flow here yet, that's frontend/product work for later; this just makes
    co-ownership possible to set up at all from the backend.

    Adding a STAFF member only needs can_manage_members -- adding an OWNER
    is always strictly owner-only, same reasoning as update/remove below:
    a delegated "manage members" grant must never be usable to create a
    second full owner."""
    if body.role == "owner":
        if not await chatlogic.user_is_business_owner(user_id, business_id):
            raise HTTPException(status_code=403, detail="Only the business owner can add another owner")
    elif not await chatlogic.member_has_permission(user_id, business_id, "can_manage_members"):
        raise HTTPException(status_code=403, detail="You don't have permission to add members")
    email = body.email.strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="email is required")

    invited = await _find_user_by_email(email)
    if not invited:
        raise HTTPException(status_code=404, detail="No Òwò account exists with that email yet")

    if await chatlogic.get_business_member(invited.id, business_id):
        raise HTTPException(status_code=400, detail="That person is already a member of this business")

    result = await supabase.table("business_members").insert({
        "business_id": business_id,
        "user_id": invited.id,
        "role": body.role,
    }).execute()
    await cache.invalidate_business_members(business_id)
    await cache.invalidate_user_businesses(invited.id)

    business = await chatlogic.fetch_business(business_id)
    business_name = (business or {}).get("name") or "a business"
    await send_push_to_user(
        invited.id,
        "Added to " + business_name,
        f"You're now a {body.role} on {business_name}.",
        {"type": "member_added", "business_id": business_id},
    )

    return _attach_effective_permissions(result.data[0]) if result.data else {}


@router.patch("/businesses/{business_id}/members/{member_user_id}")
async def update_business_member(business_id: str, member_user_id: str, body: MemberUpdate, user_id: str = Depends(get_current_user)):
    """role and permissions are gated differently on purpose: a role change
    always touches 'owner' on one side or the other (there are only two
    roles), so it's always strictly owner-only -- a can_manage_members grant
    can promote nobody, demote nobody. Editing a STAFF member's permissions
    is the one thing that grant is actually for."""
    if member_user_id == user_id:
        raise HTTPException(status_code=400, detail="Cannot change your own role or permissions")

    target = await chatlogic.get_business_member(member_user_id, business_id)
    if not target:
        raise HTTPException(status_code=404, detail="Member not found")

    payload: dict = {}
    if body.role is not None:
        if not await chatlogic.user_is_business_owner(user_id, business_id):
            raise HTTPException(status_code=403, detail="Only the business owner can change roles")
        payload["role"] = body.role
    if body.permissions is not None:
        if target.get("role") == "owner" or body.role == "owner":
            raise HTTPException(status_code=400, detail="Permissions don't apply to an owner -- an owner already has everything")
        if not await chatlogic.member_has_permission(user_id, business_id, "can_manage_members"):
            raise HTTPException(status_code=403, detail="You don't have permission to change members' permissions")
        new_permissions = {p: bool(body.permissions.get(p, False)) for p in chatlogic.MEMBER_PERMISSIONS}
        # A delegated can_manage_members grant can't hand out more than its
        # holder has: staff with only "manage members" must not be able to
        # give someone (e.g. a friend, or a second account) edit-records or
        # manage-business. Revoking stays allowed. Owners hold everything.
        caller_permissions = chatlogic.effective_permissions(await chatlogic.get_business_member(user_id, business_id))
        current_permissions = chatlogic.effective_permissions(target)
        escalated = [
            p for p, granted in new_permissions.items()
            if granted and not current_permissions.get(p) and not caller_permissions.get(p)
        ]
        if escalated:
            raise HTTPException(status_code=403, detail="You can't grant a permission you don't have yourself: " + ", ".join(escalated))
        payload["permissions"] = new_permissions
    if not payload:
        raise HTTPException(status_code=400, detail="Nothing to update")

    result = (
        await supabase.table("business_members")
        .update(payload)
        .eq("business_id", business_id)
        .eq("user_id", member_user_id)
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Member not found")
    await cache.invalidate_business_members(business_id)
    return _attach_effective_permissions(rows[0])


@router.delete("/businesses/{business_id}/members/{member_user_id}")
async def remove_business_member(business_id: str, member_user_id: str, user_id: str = Depends(get_current_user)):
    target = await chatlogic.get_business_member(member_user_id, business_id)
    if not target:
        raise HTTPException(status_code=404, detail="Member not found")

    if member_user_id == user_id:
        # Staff can always leave a business on their own. An owner can't
        # just walk away from it -- the business would be left ownerless
        # (or cascade-deleted with businesses.user_id) -- so they delete it,
        # or have another owner remove them.
        if target.get("role") == "owner":
            raise HTTPException(status_code=400, detail="Owners can't remove themselves -- delete the business instead")
    # Removing an OWNER is always strictly owner-only -- can_manage_members
    # only ever covers removing a STAFF member.
    if target.get("role") == "owner":
        if not await chatlogic.user_is_business_owner(user_id, business_id):
            raise HTTPException(status_code=403, detail="Only the business owner can remove another owner")
    elif member_user_id != user_id and not await chatlogic.member_has_permission(user_id, business_id, "can_manage_members"):
        raise HTTPException(status_code=403, detail="You don't have permission to remove members")

    result = (
        await supabase.table("business_members")
        .delete()
        .eq("business_id", business_id)
        .eq("user_id", member_user_id)
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Member not found")
    await cache.invalidate_business_members(business_id)
    await cache.invalidate_user_businesses(member_user_id)
    return {"ok": True}


@router.delete("/account")
async def delete_account(user_id: str = Depends(get_current_user)):
    """Permanently deletes the caller's account: every business they SOLELY
    own (and everything that hangs off each one, via _purge_business_records),
    then the Supabase Auth user itself. Irreversible -- there is no
    confirmation step here, the frontend is responsible for that.

    businesses.user_id is a hard `on delete cascade` FK to auth.users
    (confirmed directly against the live schema, not documented anywhere
    else) -- deleting the auth user cascades the ENTIRE business away the
    instant it's the value of that column, regardless of what
    business_members says. So a co-owned business (another business_members
    row with role='owner', besides this user) is never purged/deleted here:
    ownership is transferred to that remaining co-owner (oldest-standing
    first, arbitrary but deterministic) by reassigning businesses.user_id
    BEFORE the auth user is deleted, which defuses the cascade -- the
    business, its data, and every other member survive untouched. Only a
    business this user SOLELY owns (no other 'owner' row) is actually
    purged and deleted, exactly as before. Either way, the departing user's
    own business_members row(s) -- on every business, owned or not --
    cascade-delete automatically once their auth user is gone (that FK does
    have on delete cascade), so no explicit removal is needed for those."""
    result = await supabase.table("businesses").select("id").eq("user_id", user_id).execute()
    owned_business_ids = [row["id"] for row in (result.data or [])]

    # Every business this user is a member of at all (owner or staff, and
    # regardless of whether they're the businesses.user_id creator) -- used
    # purely to invalidate the member-list cache of businesses that survive
    # this account deletion via the cascade above, so a remaining co-owner/
    # staff member's UI doesn't keep showing the departed user for up to
    # CACHE_TTL_SECONDS.
    own_memberships = await supabase.table("business_members").select("business_id").eq("user_id", user_id).execute()
    member_business_ids = {row["business_id"] for row in (own_memberships.data or [])}

    sole_owned_ids: list[str] = []
    transferred: dict[str, str] = {}  # business_id -> new owner user_id

    for business_id in owned_business_ids:
        members = await chatlogic.fetch_business_members(business_id)
        other_owners = [m for m in members if m.get("role") == "owner" and m.get("user_id") != user_id]
        if other_owners:
            other_owners.sort(key=lambda m: m.get("created_at") or "")
            transferred[business_id] = other_owners[0]["user_id"]
        else:
            sole_owned_ids.append(business_id)

    for business_id, new_owner_id in transferred.items():
        await supabase.table("businesses").update({"user_id": new_owner_id}).eq("id", business_id).execute()
        await cache.invalidate_business(business_id)
        business = await chatlogic.fetch_business(business_id)
        await send_push_to_user(
            new_owner_id,
            "You're now the primary owner",
            f"{(business or {}).get('name') or 'A shared business'} is now yours to manage -- a co-owner's account was deleted.",
            {"type": "ownership_transferred", "business_id": business_id},
        )

    # Fetched before purging so every remaining member's businesses-list
    # cache can be invalidated too, not just the caller's -- same reasoning
    # as delete_business above.
    other_members_by_business = {
        business_id: await chatlogic.fetch_business_members(business_id) for business_id in sole_owned_ids
    }

    for business_id in sole_owned_ids:
        await _purge_business_records(business_id)
    if sole_owned_ids:
        await supabase.table("businesses").delete().in_("id", sole_owned_ids).execute()
        for business_id in sole_owned_ids:
            await cache.invalidate_business(business_id)
            await cache.invalidate_business_members(business_id)
            await cache.invalidate_chat_history(business_id, user_id)
            for member in other_members_by_business[business_id]:
                await cache.invalidate_user_businesses(member["user_id"])

    # Deletes the Supabase Auth user outright -- requires the service-role
    # key this client already runs with (the same admin API used to create
    # the inventory-images bucket). This also revokes every session/refresh
    # token for the account immediately, and cascades away this user's
    # business_members rows (including on transferred businesses),
    # push_subscriptions, and profile.
    try:
        await supabase.auth.admin.delete_user(user_id)
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Your business data was removed, but the account itself could not be deleted: {e}",
        )

    await cache.invalidate_user_businesses(user_id)
    # Every business this user was a member of and that SURVIVED (skip
    # sole_owned_ids -- already invalidated above, right before deletion) --
    # their business_members row just vanished via cascade, so remaining
    # members' member-list view needs a fresh read instead of serving a
    # stale cache with the departed user still in it for up to
    # CACHE_TTL_SECONDS.
    for business_id in member_business_ids - set(sole_owned_ids):
        await cache.invalidate_business_members(business_id)
    return {"ok": True}
