import os
from typing import cast

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from supabase import AsyncClient

import cache
from auth import get_current_user

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
# Async client: every query is awaited, so a database round trip no longer
# blocks the event loop (and every other request on this worker) the way
# the synchronous client did inside these async routes.
supabase: AsyncClient = AsyncClient(url, key)

router = APIRouter()


@router.get("/profile")
async def get_own_profile(user_id: str = Depends(get_current_user)):
    """The caller's own profiles row -- currently just full_name, populated
    by the on_auth_user_created trigger at signup (see
    migrations/supabase_user_profiles.sql). Powers "Welcome back, {name}" on
    the dashboard. No business_id involved -- a profile belongs to the
    account, not any one business."""
    result = await supabase.table("profiles").select("*").eq("id", user_id).execute()
    rows = cast(list[dict], result.data or [])
    return rows[0] if rows else {"id": user_id, "full_name": None}


class ProfileUpdate(BaseModel):
    full_name: str


@router.patch("/profile")
async def update_own_profile(body: ProfileUpdate, user_id: str = Depends(get_current_user)):
    """Lets a user set/correct their own display name -- the on_auth_user_
    created trigger only ever seeds this once at signup (from whatever they
    typed there, or their email if they typed nothing), with no way to fix
    it afterward until now. upsert, not update: the row should always exist
    by the time a real signed-in user reaches this (trigger + the
    migration's own backfill), but this is cheap insurance against a gap in
    either rather than a 404 for something the user did nothing wrong to
    cause."""
    full_name = body.full_name.strip()
    if not full_name:
        raise HTTPException(status_code=400, detail="Name cannot be empty")
    result = await supabase.table("profiles").upsert({"id": user_id, "full_name": full_name}).execute()
    rows = cast(list[dict], result.data or [])
    # Otherwise every business this user is a member of keeps attributing
    # their rows to the old name (see cache.profile_name_key) until the TTL
    # lapses -- this is the one write path that can change it.
    await cache.invalidate_profile_name(user_id)
    return rows[0] if rows else {"id": user_id, "full_name": full_name}
