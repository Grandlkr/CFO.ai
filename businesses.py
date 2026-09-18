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
from push import send_push_to_user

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
    created = result.data[0] if result.data else None
    if created:
        # businesses.user_id (the creator) is no longer the source of truth
        # for access -- business_members is. Every business needs a row here
        # from the moment it's created, or its own creator would fail every
        # membership check that follows.
        supabase.table("business_members").insert({
            "business_id": created["id"],
            "user_id": user_id,
            "role": "owner",
        }).execute()
        await cache.invalidate_business_members(created["id"])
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
    # "Businesses this user has access to" -- via membership, not just
    # businesses.user_id -- so a staff member sees a co-owned business on
    # their own list too, not only its original creator.
    membership = supabase.table("business_members").select("business_id").eq("user_id", user_id).execute()
    business_ids = [row["business_id"] for row in (membership.data or [])]
    if not business_ids:
        await cache.set_json(key, [])
        return []
    result = supabase.table("businesses").select("*").in_("id", business_ids).order("created_at").execute()
    await cache.set_json(key, result.data)
    return result.data


@router.post("/businesses/{business_id}/logo")
async def upload_business_logo(business_id: str, file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    if not await chatlogic.member_has_permission(user_id, business_id, "can_manage_business"):
        raise HTTPException(status_code=403, detail="You don't have permission to change this business's logo")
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
    if not await chatlogic.member_has_permission(user_id, business_id, "can_manage_business"):
        raise HTTPException(status_code=403, detail="You don't have permission to rename this business")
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
    if not await chatlogic.user_is_business_owner(user_id, business_id):
        raise HTTPException(status_code=403, detail="Only the business owner can do that")

    # Fetched before the delete so every member's own businesses-list cache
    # can be invalidated too, not just the caller's -- a co-owner/staff
    # member would otherwise keep seeing this business on their list for up
    # to CACHE_TTL_SECONDS after the owner deleted it.
    members = await chatlogic.fetch_business_members(business_id)

    _purge_business_records(business_id)

    result = supabase.table("businesses").delete().eq("id", business_id).execute()
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Business not found")
    await cache.invalidate_business(business_id)
    await cache.invalidate_business_members(business_id)
    for member in members:
        await cache.invalidate_user_businesses(member["user_id"])
    return {"ok": True}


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


def _find_user_by_email(email: str):
    """No get-user-by-email in supabase-py's admin client -- this pages
    through every account and matches locally. Fine at this app's real
    scale (a handful of members per business); revisit if this endpoint
    ever gets hot."""
    page = 1
    while True:
        response = supabase.auth.admin.list_users(page=page, per_page=200)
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

    invited = _find_user_by_email(email)
    if not invited:
        raise HTTPException(status_code=404, detail="No Òwò account exists with that email yet")

    if await chatlogic.get_business_member(invited.id, business_id):
        raise HTTPException(status_code=400, detail="That person is already a member of this business")

    result = supabase.table("business_members").insert({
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
        payload["permissions"] = {p: bool(body.permissions.get(p, False)) for p in chatlogic.MEMBER_PERMISSIONS}
    if not payload:
        raise HTTPException(status_code=400, detail="Nothing to update")

    result = (
        supabase.table("business_members")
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
    if member_user_id == user_id:
        raise HTTPException(status_code=400, detail="Owners can't remove themselves -- delete the business instead")

    target = await chatlogic.get_business_member(member_user_id, business_id)
    if not target:
        raise HTTPException(status_code=404, detail="Member not found")

    # Removing an OWNER is always strictly owner-only -- can_manage_members
    # only ever covers removing a STAFF member.
    if target.get("role") == "owner":
        if not await chatlogic.user_is_business_owner(user_id, business_id):
            raise HTTPException(status_code=403, detail="Only the business owner can remove another owner")
    elif not await chatlogic.member_has_permission(user_id, business_id, "can_manage_members"):
        raise HTTPException(status_code=403, detail="You don't have permission to remove members")

    result = (
        supabase.table("business_members")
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
    result = supabase.table("businesses").select("id").eq("user_id", user_id).execute()
    owned_business_ids = [row["id"] for row in (result.data or [])]

    # Every business this user is a member of at all (owner or staff, and
    # regardless of whether they're the businesses.user_id creator) -- used
    # purely to invalidate the member-list cache of businesses that survive
    # this account deletion via the cascade above, so a remaining co-owner/
    # staff member's UI doesn't keep showing the departed user for up to
    # CACHE_TTL_SECONDS.
    own_memberships = supabase.table("business_members").select("business_id").eq("user_id", user_id).execute()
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
        supabase.table("businesses").update({"user_id": new_owner_id}).eq("id", business_id).execute()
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
        _purge_business_records(business_id)
    if sole_owned_ids:
        supabase.table("businesses").delete().in_("id", sole_owned_ids).execute()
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
        supabase.auth.admin.delete_user(user_id)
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
