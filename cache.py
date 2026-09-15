"""
Redis cache layer for the business-scoped read paths that get hit hardest:
transactions and inventory lists (read on every dashboard/transactions/
inventory page load, AND re-fetched by chatlogic's agent tools on nearly
every chat turn) and a user's businesses list. Every write path that touches
one of these tables MUST call the matching invalidate_* helper right after a
successful write -- this is explicit invalidation, not TTL-only, so the
window for stale financial data is "until the next write", not "up to
CACHE_TTL_SECONDS". The TTL below is just a safety net in case an
invalidation call is ever missed.

Redis being down or unreachable must never break the app -- every read/write
here swallows redis.RedisError and falls back to "cache miss" / "no-op", so
the caller always falls through to Supabase.

Async client (redis.asyncio), not the sync one: every caller here runs
inside a FastAPI `async def` route handler (or a LangGraph tool function
invoked through the agent's async .astream()), and Redis is now a real
network hop away (Upstash, not same-machine Docker) -- a blocking sync
Redis call inside an async handler would tie up the whole event loop for
that ~300-400ms round trip, serializing every other concurrent request that
worker is handling. All of `chatlogic.py`'s fetch_business/fetch_transactions/
fetch_inventory/user_owns_business and every route that touches these keys
had to become `async def` + `await` to match -- see those modules.
"""
import json
import os
from typing import Any

import redis.asyncio as redis
from dotenv import load_dotenv

load_dotenv()

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
CACHE_TTL_SECONDS = 300

# decode_responses=True so callers get str back from get(), not bytes.
# Explicit socket timeouts matter now in a way they didn't for local Docker
# Redis (effectively zero-latency, same machine): Upstash is a real network
# hop away, and a bare socket call with no timeout can hang indefinitely on
# an unresponsive host rather than raising promptly. A short timeout here is
# what makes the get_json/set_json/delete try/except redis.RedisError below
# actually fail fast (a socket timeout raises redis.exceptions.TimeoutError,
# a subclass of RedisError) instead of blocking a worker.
client = redis.Redis.from_url(
    REDIS_URL,
    decode_responses=True,
    socket_connect_timeout=3,
    socket_timeout=2,
)


async def get_json(key: str) -> Any | None:
    try:
        raw = await client.get(key)
    except redis.RedisError:
        return None
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        return None


async def set_json(key: str, value: Any, ttl: int = CACHE_TTL_SECONDS) -> None:
    try:
        await client.set(key, json.dumps(value, default=str), ex=ttl)
    except redis.RedisError:
        pass


async def delete(*keys: str) -> None:
    if not keys:
        return
    try:
        await client.delete(*keys)
    except redis.RedisError:
        pass


# ---------------------------------------------------------------------------
# Key helpers -- centralised so a write in one module invalidates exactly the
# key(s) another module's reads use, instead of each file inventing its own
# naming scheme.
#
# transactions has two cached shapes under one business: db.py's GET
# /transactions returns raw Supabase rows (type stays 'income'/'expense'),
# while chatlogic.fetch_transactions maps type to 'sale'/'expense' for the
# agent. Same underlying rows, different shape -- kept as separate keys
# rather than caching one and re-deriving, so neither reader risks getting
# the other's shape back.
# ---------------------------------------------------------------------------
def transactions_raw_key(business_id: str) -> str:
    return f"business:{business_id}:transactions:raw"


def transactions_chat_key(business_id: str) -> str:
    return f"business:{business_id}:transactions:chat"


def inventory_key(business_id: str) -> str:
    return f"business:{business_id}:inventory"


def chat_history_key(business_id: str) -> str:
    """The GET /chat/history page-load shape only (chatlogic.
    fetch_chat_history_cached) -- NOT the per-turn read inside /chat/stream,
    which always reads straight from Supabase since it runs immediately
    after appending the user's new message in the same request and must see
    that write. See fetch_chat_history_cached's own docstring."""
    return f"business:{business_id}:chat_history"


def business_key(business_id: str) -> str:
    """The single business row itself -- name/currency/logo_url/opening_balance.
    Backs chatlogic.fetch_business, which is on the hot path for every
    mutating request (user_owns_business calls it for the authorization
    check), not just reads."""
    return f"business:{business_id}"


def businesses_list_key(user_id: str) -> str:
    return f"user:{user_id}:businesses"


async def invalidate_business(business_id: str) -> None:
    """Call after any write to a business's own row, or its transactions or
    inventory rows -- clears all of it rather than requiring callers to know
    which piece changed. Transaction/inventory writes don't touch the
    business row, so this is occasionally one Redis DEL wider than strictly
    necessary; harmless, and simpler than tracking three narrower helpers."""
    await delete(
        business_key(business_id),
        transactions_raw_key(business_id),
        transactions_chat_key(business_id),
        inventory_key(business_id),
    )


async def invalidate_user_businesses(user_id: str) -> None:
    """Call after a business is created, renamed, deleted, or re-logo'd."""
    await delete(businesses_list_key(user_id))


async def invalidate_chat_history(business_id: str) -> None:
    """Call after every chat_messages write (chatlogic.append_chat_message)."""
    await delete(chat_history_key(business_id))
