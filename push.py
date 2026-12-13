"""
Push notification subscriptions + sending -- covers both frontends:

- wp (mobile): an Expo push token, from Notifications.getExpoPushTokenAsync()
  on-device. Sent via Expo's push HTTP API (https://exp.host/...) -- no SDK
  needed, it's a plain JSON POST.
- wa (web): a browser PushSubscription, from
  registration.pushManager.subscribe(...) in static/owo-app.js. wa is
  already an installable PWA with a root-scoped service worker
  (static/owo-sw.js), which is the actual prerequisite for Web Push --
  a subscription's `push` event only reaches a service worker, there's no
  way to receive push while the page itself isn't open. Sent via VAPID
  (pywebpush), signed with VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY (see .env).

One row per device/browser in push_subscriptions -- a user can be signed in
on several at once, each notified independently. Sending is always
best-effort: send_push_to_user() never raises, so a push failure (expired
token, revoked browser subscription, VAPID keys not configured yet) must
never break whatever action triggered the notification (e.g. adding a
business member still succeeds either way).
"""
import asyncio
import os

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from pywebpush import WebPushException, webpush
from supabase import AsyncClient

from auth import get_current_user

load_dotenv()

url: str = os.environ["SUPABASE_URL"]
key: str = os.environ["SUPABASE_KEY"]
# Async client: every query is awaited, so a database round trip no longer
# blocks the event loop (and every other request on this worker) the way
# the synchronous client did inside these async routes.
supabase: AsyncClient = AsyncClient(url, key)

VAPID_PUBLIC_KEY = os.environ.get("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "")
VAPID_CLAIM_EMAIL = os.environ.get("VAPID_CLAIM_EMAIL", "mailto:support@owo.app")

router = APIRouter()


@router.get("/push/vapid-public-key")
async def get_vapid_public_key():
    # Public by design -- this is the whole point of VAPID's asymmetric
    # keypair, the browser needs this to call pushManager.subscribe(). Never
    # expose VAPID_PRIVATE_KEY anywhere.
    return {"key": VAPID_PUBLIC_KEY}


class WebSubscribeBody(BaseModel):
    endpoint: str
    keys: dict


class WebUnsubscribeBody(BaseModel):
    endpoint: str


class ExpoSubscribeBody(BaseModel):
    token: str


@router.post("/push/subscribe/web")
async def subscribe_web(body: WebSubscribeBody, user_id: str = Depends(get_current_user)):
    existing = (
        await supabase.table("push_subscriptions").select("id")
        .eq("user_id", user_id).eq("platform", "web").eq("web_endpoint", body.endpoint).execute()
    )
    payload = {
        "user_id": user_id,
        "platform": "web",
        "web_endpoint": body.endpoint,
        "web_p256dh": body.keys.get("p256dh"),
        "web_auth": body.keys.get("auth"),
    }
    if existing.data:
        await supabase.table("push_subscriptions").update(payload).eq("id", existing.data[0]["id"]).execute()
    else:
        await supabase.table("push_subscriptions").insert(payload).execute()
    return {"ok": True}


@router.post("/push/unsubscribe/web")
async def unsubscribe_web(body: WebUnsubscribeBody, user_id: str = Depends(get_current_user)):
    await supabase.table("push_subscriptions").delete() \
        .eq("user_id", user_id).eq("platform", "web").eq("web_endpoint", body.endpoint).execute()
    return {"ok": True}


@router.post("/push/subscribe/expo")
async def subscribe_expo(body: ExpoSubscribeBody, user_id: str = Depends(get_current_user)):
    existing = (
        await supabase.table("push_subscriptions").select("id")
        .eq("user_id", user_id).eq("platform", "expo").eq("expo_token", body.token).execute()
    )
    payload = {"user_id": user_id, "platform": "expo", "expo_token": body.token}
    if existing.data:
        await supabase.table("push_subscriptions").update(payload).eq("id", existing.data[0]["id"]).execute()
    else:
        await supabase.table("push_subscriptions").insert(payload).execute()
    return {"ok": True}


async def _send_expo(client: httpx.AsyncClient, token: str, title: str, body: str, data: dict) -> None:
    await client.post("https://exp.host/--/api/v2/push/send", json={
        "to": token, "title": title, "body": body, "data": data,
    })


def _send_web_sync(endpoint: str, p256dh: str, auth: str, title: str, body: str, data: dict) -> None:
    import json
    webpush(
        subscription_info={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        data=json.dumps({"title": title, "body": body, "data": data}),
        vapid_private_key=VAPID_PRIVATE_KEY,
        vapid_claims={"sub": VAPID_CLAIM_EMAIL},
    )


async def send_push_to_user(user_id: str, title: str, body: str, data: dict | None = None) -> None:
    """Fire-and-forget notification to every device/browser this user has
    registered. Never raises -- callers should call this without wrapping
    it, and can safely ignore the return value."""
    data = data or {}
    try:
        rows = (await supabase.table("push_subscriptions").select("*").eq("user_id", user_id).execute()).data or []
    except Exception:
        return
    stale_ids = []
    async with httpx.AsyncClient(timeout=10) as client:
        for row in rows:
            try:
                if row["platform"] == "expo" and row.get("expo_token"):
                    await _send_expo(client, row["expo_token"], title, body, data)
                elif row["platform"] == "web" and row.get("web_endpoint") and VAPID_PRIVATE_KEY:
                    await asyncio.to_thread(
                        _send_web_sync, row["web_endpoint"], row["web_p256dh"], row["web_auth"], title, body, data
                    )
            except WebPushException as e:
                # 404/410 = the subscription is gone for good (browser data
                # cleared, site uninstalled) -- clean it up so future sends
                # don't keep retrying a dead endpoint forever.
                status = getattr(e.response, "status_code", None)
                if status in (404, 410):
                    stale_ids.append(row["id"])
            except Exception:
                continue
    for row_id in stale_ids:
        try:
            await supabase.table("push_subscriptions").delete().eq("id", row_id).execute()
        except Exception:
            pass
