# cfo.ai

**Òwò** (Yoruba: *trade*) — a small business finance assistant: transaction tracking, inventory tracking, and an AI chat assistant that actually knows a business's real numbers (Gemini + LangGraph, tool-calling against live data). One FastAPI backend serves two frontends:

- **wa** — a server-rendered web app (Jinja2 + Tailwind + vanilla JS), in `templates/` + `static/`.
- **wp** — an Expo / React Native mobile app, in `mobile/`.

Both talk to the same backend and the same Supabase project, so a business created on one shows up on the other.

## Tech stack

| Layer          | Choice                                                    |
|----------------|-------------------------------------------------------------|
| API framework  | FastAPI + Uvicorn                                          |
| wa frontend    | Jinja2 (server-rendered HTML) + Tailwind (CDN) + vanilla JS, installable as a PWA |
| wp frontend    | Expo Router + React Native + TypeScript, built/distributed via EAS |
| Database       | Supabase (Postgres) via `supabase-py`                      |
| Auth           | Supabase Auth — JWTs verified locally (ES256, via Supabase's JWKS endpoint) |
| Cache / rate limit | Redis (Upstash), async via `redis.asyncio`              |
| AI             | Google Gemini via `langchain-google-genai`, orchestrated by a LangGraph ReAct agent (`chatlogic.py`) |
| Push notifications | Web Push (VAPID, via `pywebpush`) for wa, Expo's push HTTP API for wp — both through `push.py` |
| Tests / CI     | `pytest` (backend), `tsc --noEmit` (mobile), GitHub Actions |

## Project structure

```
main.py           # creates the FastAPI app, mounts static files, includes every router,
                   # and serves wa's HTML pages
auth.py           # get_current_user() -- verifies a Supabase-issued JWT (ES256, via JWKS)
db.py             # APIRouter for /transactions
inventory.py      # APIRouter for /inventory (CRUD, atomic stock adjust, image upload)
businesses.py     # APIRouter for /businesses (CRUD, logo upload, members/roles/permissions,
                   # account deletion -- incl. ownership transfer for a co-owned business)
debts.py          # APIRouter for /businesses/{id}/counterparties, /debts, /debt_payments,
                   # /recurring_schedules -- REST layer only, the actual logic lives in
                   # chatlogic.py (debts.py already imports chatlogic for permission checks,
                   # so chatlogic can't import back without a circular import)
profile.py        # APIRouter for /profile (GET/PATCH) -- full_name, backs "Welcome back, {name}"
push.py           # APIRouter for /push/* (subscribe/unsubscribe) + send_push_to_user() --
                   # Web Push (VAPID) for wa, Expo push for wp, always best-effort/never raises
ai.py             # APIRouter for /chat, /chat/stream (SSE), /reports -- thin route layer
chatlogic.py       # the actual agent: tools, proposal/confirm flow, report computation,
                   # inventory name-matching, member/permission checks, and all counterparty/
                   # debt/recurring-schedule logic (shared by debts.py and the chat tools) --
                   # see its own module docstring
cache.py          # async Redis (Upstash) read-through cache + invalidation helpers
rate_limit.py     # Redis-backed fixed-window rate limit middleware
prompt.txt        # persona/voice system prompt fed to the chat agent
run_dev.py        # dev server entrypoint -- use this instead of bare `uvicorn --reload`
                   # (reload can hang mid-request when .venv gets written to, and doesn't
                   # reliably pick up a brand-new file -- restart after adding one)

static/           # wa's JS + images, served at /static
  manifest.json   # PWA manifest -- installable, name/icons/theme color
  owo-sw.js       # app-shell-only service worker, registered from /owo-sw.js (see main.py)
                   # so its scope is "/" -- never caches API data (see its own header comment),
                   # but DOES handle `push`/`notificationclick` for Web Push
  icons/          # PWA icons (192/512)
templates/        # wa's Jinja2 HTML pages
  _sidebar.html       # desktop-only chrome: left nav + account avatar/popup
  _biz_drawer.html    # mobile-only business switcher drawer (wp-palette reskin)
  _loading_screen.html   # the branded "app just opened" / business-switch overlay
  _offline_banner.html   # small non-blocking "you're offline" bar
migrations/       # one-off SQL run directly against Supabase (already applied there --
                   # kept here as history, not re-run automatically)
tests/            # pytest -- auth-guard coverage (see tests/conftest.py)
.github/workflows/ci.yml   # backend syntax + pytest, mobile typecheck

mobile/           # wp -- the Expo/React Native app (its own package.json, own README-ish
                   # docs in mobile/AGENTS.md / mobile/CLAUDE.md)
  app/            # Expo Router screens (file-based routing)
  src/            # components, hooks, lib, store, types
  eas.json        # EAS build profiles (development/preview/production) + OTA update channels

landing/          # a standalone static marketing page (index.html + images) -- NOT served by
                   # the FastAPI app, deployed separately (e.g. Vercel) from Render's backend/wa
```

### The pattern for adding a new backend feature

1. Create a new file, e.g. `reports_api.py`.
2. Build an `APIRouter()` inside it with your routes.
3. In `main.py`, import the router and add:
   ```python
   from reports_api import router as reports_router
   app.include_router(reports_router)
   ```

`main.py` itself only owns the page routes (the ones returning `TemplateResponse`) — it doesn't hold business logic. Each router owns one resource.

## Setup — backend

```bash
git clone <this repo>
cd cfo.ai

python -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate   # macOS/Linux

pip install -r requirements.txt
```

Copy `.env.example` to `.env` and fill in real values:

```bash
copy .env.example .env   # Windows
# cp .env.example .env   # macOS/Linux
```

| Variable              | Used in                          | Purpose                                                              |
|------------------------|------------------------------------|--------------------------------------------------------------------|
| `SUPABASE_URL`         | everywhere                        | Supabase project REST URL — also where `auth.py` fetches the JWKS  |
| `SUPABASE_KEY`         | everywhere                        | Supabase **service role** key (not anon) — needed for storage bucket admin calls and account deletion (`supabase.auth.admin`) |
| `SUPABASE_JWT_SECRET`  | *(unused — see note)*             | Left over from an earlier HS256 setup; current auth verifies against Supabase's JWKS instead, no shared secret needed. Safe to leave blank. |
| `GEMINI_API_KEY`       | `chatlogic.py`, `ai.py`           | Google Gemini API key(s) — comma-separate several to spread traffic across each key's free-tier quota |
| `REDIS_URL`            | `cache.py`, `rate_limit.py`       | Upstash Redis **TCP** connection string (`rediss://...`), not the REST URL/token pair |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | `push.py`        | Web Push (VAPID) keypair identifying this server to browser push services — generate once (see `.env.example` for the one-liner), never regenerate after real users have subscribed (invalidates every existing browser subscription) |
| `VAPID_CLAIM_EMAIL`    | `push.py`                         | Contact email VAPID puts in its JWT claim (`mailto:...`) — required by the Push API spec, not secret |

`.env` is git-ignored — never commit it. `.env.example` is the tracked template that documents which variables are needed, without real values.

## Running the app

```bash
python run_dev.py
```

Use this instead of a bare `uvicorn main:app --reload` — reload can hang mid-request in this environment when files under `.venv` get touched.

Then visit `http://127.0.0.1:8000/` — that redirects to `/dashboard`, which sends you to `/login` if you're not signed in. Supabase Auth runs client-side (`static/owo-app.js`); after logging in you land on the dashboard.

## Setup — mobile (wp)

```bash
cd mobile
npm install
```

Set `EXPO_PUBLIC_API_BASE_URL` in `mobile/.env` to your dev machine's **LAN IP** (not `localhost` — a phone/simulator can't reach that), e.g. `http://192.168.1.20:8000`. See `mobile/.env.example`.

```bash
npx expo start
```

## Deployment

- **Backend + wa**: deployed to [Render](https://render.com) as a persistent web service (not a serverless function) — `/chat/stream` streams tokens over Server-Sent Events, which needs a long-lived connection serverless platforms like Vercel cap or cut short. Render's free tier idles the service down after ~15 min with no requests and cold-starts on the next one (~30-60s); that's also why key-exhaustion tracking lives in Redis rather than process memory (see "The chat agent" below).
- **wp**: built and distributed via [EAS](https://expo.dev) (`mobile/eas.json`). `eas build --profile preview --platform android` produces an internal-distribution APK for testers (not a Play Store build). `expo-updates` is configured, so a JS-only change afterward ships via `eas update --branch preview` — testers get it on next app open, no new APK needed. A new build is only required again for a native-config or native-dependency change.
- `mobile/.env`'s `EXPO_PUBLIC_API_BASE_URL` has to point at the deployed backend's real URL for a build testers will actually use — `http://127.0.0.1:8000` (the local-dev default) only works on the machine running it.
- **`landing/`**: a plain static site, deployed separately (e.g. Vercel) from the Render-hosted backend/wa — it has no build step and no FastAPI involvement at all.

## Routes

**Pages** (`main.py`, server-rendered HTML — wa):

| Method | Path              | Renders             |
|--------|-------------------|----------------------|
| GET    | `/`               | redirects to `/dashboard` |
| GET    | `/dashboard`      | `Dashboard.html`     |
| GET    | `/transactions`   | `Transactions.html`  |
| GET    | `/inventory`      | `Inventory.html`     |
| GET    | `/chat`           | `AI.html`            |
| GET    | `/reports`        | `Reports.html`       |
| GET    | `/login`          | `Auth.html`          |
| GET    | `/reset-password` | `ResetPassword.html` |

**JSON API** (all `Depends(get_current_user)` unless noted, and scoped to the caller's own businesses):

| Router          | Routes |
|-------------------|--------|
| `businesses.py`   | `POST /businesses`, `GET /businesses/{user_id}`, `POST /businesses/{id}/logo`, `PATCH /businesses/{id}`, `DELETE /businesses/{id}`, `GET /businesses/{id}/members`, `GET /businesses/{id}/members/me`, `POST /businesses/{id}/members` (invite by email), `PATCH /businesses/{id}/members/{user_id}` (role/permissions), `DELETE /businesses/{id}/members/{user_id}`, `DELETE /account` |
| `db.py`            | `POST /transactions`, `GET /transactions/{business_id}`, `PATCH /transactions/{business_id}/{id}`, `DELETE /transactions/{business_id}/{id}` |
| `inventory.py`     | `POST /inventory`, `GET /inventory/{business_id}`, `PATCH /inventory/{business_id}/{id}`, `DELETE /inventory/{business_id}/{id}`, `POST /inventory/{business_id}/{id}/adjust` (atomic stock delta), `POST /inventory/{business_id}/{id}/image` |
| `debts.py`         | `POST /counterparties`, `GET /counterparties/{business_id}`, `POST /debts`, `GET /debts/{business_id}`, `PATCH`/`DELETE /debts/{business_id}/{debt_id}`, `POST`/`GET /debts/{business_id}/{debt_id}/payments`, `DELETE /debts/{business_id}/{debt_id}/payments/{payment_id}`, `POST /recurring-schedules`, `GET /recurring-schedules/{business_id}`, `PATCH`/`DELETE /recurring-schedules/{business_id}/{schedule_id}`, `POST /recurring-schedules/{business_id}/{schedule_id}/fulfill` |
| `profile.py`       | `GET /profile`, `PATCH /profile` |
| `push.py`          | `GET /push/vapid-public-key`, `POST /push/subscribe/web`, `POST /push/unsubscribe/web`, `POST /push/subscribe/expo` |
| `ai.py`            | `POST /chat/stream` (SSE, the real chat agent), `GET /chat/history/{business_id}`, `POST /chat/actions/{id}/confirm`, `POST /chat/actions/{id}/discard`, `GET /reports/history/{business_id}`, `POST /reports/log`, `GET /chat/model-info` (unauthenticated), `POST /chat` (legacy, no auth/memory/tools — only still backs the Dashboard "Insights" card) |

## Auth

`auth.py` exposes `get_current_user`, a FastAPI dependency that:

1. Reads the `Authorization: Bearer <token>` header.
2. Fetches Supabase's public signing key by `kid` (via `PyJWKClient` against `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`, cached) and verifies the JWT with it — **ES256**, audience `authenticated`, 10s leeway for clock drift between this server and Supabase's.
3. Returns the `sub` claim (the Supabase user id) on success, or raises `401` on a missing/invalid/expired token.

Every data-touching route depends on this and additionally checks the caller is actually a member of the `business_id` in question (`chatlogic.user_is_business_member`, or `user_is_business_owner` for owner-only actions like deleting a business or managing members) — there's no open endpoint left.

## Co-owned businesses

A business can have more than one **owner**, plus any number of **staff** members (`business_members`, one row per person per business). An owner always has every capability; a staff member gets three fixed, owner-editable grants (`can_edit_records`, `can_manage_members`, `can_manage_business` — see `chatlogic.MEMBER_PERMISSIONS`/`effective_permissions`), never a fully custom permission set. Adding or removing an **owner** is always strictly owner-only — a `can_manage_members` grant can add/remove staff, but can never create or demote a second full owner. Activity (`created_by` on transactions/inventory items) is attributed to whoever actually logged it, and chat history is private per member even on a shared business.

`businesses.user_id` (the original creator) carries a real `ON DELETE CASCADE` FK to `auth.users` — deleting that user's account would otherwise cascade the *entire* business away, wiping it out for every co-owner/staff member too. `DELETE /account` avoids this: if another `business_members` row still has `role='owner'` on a business the departing user created, ownership is silently transferred to that co-owner first (and they get a push notification about it); only a *solely*-owned business is actually purged and deleted. Explicitly dissolving a shared business via `DELETE /businesses/{id}` is still single-owner-unilateral, unrelated to this — see Known Gaps.

## Credit sales/purchases, loans & recurring schedules

`debts.py` (routes) + `chatlogic.py` (all the actual logic, to avoid a circular import — see its own comments) track money owed either direction:

- **Trade credit** (a sale/purchase made on credit) posts a normal `transactions` row immediately, same as a cash sale — only the *cash* side is deferred, so Reports/dashboard see it right away. The `debts` row just tracks what's still outstanding.
- **A loan** posts *no* transaction at disbursement (borrowed cash isn't revenue) — the `debts` row itself is the record that the principal landed in cash immediately. Each repayment installment *does* post a real expense transaction, since that payment is the actual cash event.
- **No interest is ever calculated anywhere.** A loan's `total_repayable_amount` is always a number the user (or the chat agent, after explicitly asking) supplies — never derived from a rate/schedule.
- `recurring_schedules` covers both a loan's repayment plan (`debt_id` set) and a plain recurring expense/income like rent (`debt_id` null), on a weekly/monthly/quarterly/yearly cadence. A schedule never posts anything on its own — "fulfilling" it is a normal confirmed write, exactly like every other financial action in this app.
- The chat agent has matching `propose_*` tools for all of the above, following the same propose-then-confirm pattern as transactions/inventory (see "The chat agent" below).

## Push notifications

`push.py` sends best-effort notifications (currently just "you've been added to a business" / "you're now the primary owner") to every device/browser a user has registered, stored in `push_subscriptions` (one row per device). wa uses Web Push (VAPID, via `pywebpush`) through its existing root-scoped service worker (`static/owo-sw.js`'s `push`/`notificationclick` handlers) — a user opts in via the Enable toggle in Edit Profile. wp registers an Expo push token automatically on sign-in (`mobile/src/lib/push.ts`) and sends via Expo's push HTTP API, no SDK needed. Sending never raises or blocks whatever triggered it — a missing/expired subscription just means that device doesn't get notified.

To protect a new route:

```python
from fastapi import Depends
from auth import get_current_user

@router.get("/something")
async def something(user_id: str = Depends(get_current_user)):
    ...
```

## Caching & rate limiting

`cache.py` is a thin async wrapper (`redis.asyncio`) over Upstash Redis: read-through caching for businesses/transactions/inventory/chat history, invalidated on every write. `rate_limit.py` is a Redis-backed fixed-window limiter (120 req/min/IP by default) applied as middleware — it fails open (lets requests through) if Redis is unreachable, so a cache outage degrades performance, not availability.

## wa as a PWA

`static/manifest.json` + `static/owo-sw.js` make wa installable (Add to Home Screen / desktop install prompt). The service worker is **app-shell only** — it precaches the 5 app pages and wa's own static JS/CSS/images so a repeat load is fast and the install criteria are met, but every FastAPI route (transactions, inventory, businesses, chat, reports, auth) is always a live passthrough `fetch()`, never served from cache. For a financial app, a stale cached balance is worse than no offline support at all, so that line is deliberate — this is "the app shell loads instantly," not "browse your data offline." `_offline_banner.html` (a small non-blocking bar) and `_loading_screen.html`'s cold-start note both key off `navigator.onLine` for the times there genuinely is nothing to show yet.

## The chat agent

`chatlogic.py` builds a LangGraph ReAct agent per request, scoped to one `business_id` via closure (the model can never choose which business to read/write). Read tools (`get_transactions`, `get_inventory`, `get_report`) execute immediately; write tools (`propose_transaction`, `propose_inventory_item`, `propose_inventory_adjustment`) only ever *prepare* a proposal — every write requested in one message collapses into a single confirmation card the user approves in the app, and the actual database write only happens via a dedicated confirm endpoint, never automatically. `generate_report` is the one exception (it saves immediately — it's read-derived, not a financial write). See the module's own docstring and `_TOOL_PROTOCOL_PROMPT` for the full contract.

**Gemini key failover.** `GEMINI_API_KEY` can hold several comma-separated keys; `_pick_gemini_key` skips whichever are currently marked exhausted (a flag in Redis, ~24h TTL — not in-process memory, since Render's free/starter tier idles the service down and a restart would otherwise forget a key was exhausted long before its quota actually resets). If Gemini rate-limits the key a turn is using and nothing has reached the user yet, `/chat/stream` retries once with a different key before falling back to the same "can't reach Òwò's brain" message both frontends already show for any chat failure.

## Testing & CI

```bash
python -m pytest tests/ -v      # backend
cd mobile && npx tsc --noEmit   # mobile typecheck
```

`.github/workflows/ci.yml` runs both on every push/PR to `main`. `tests/test_auth_guards.py` covers "no/garbage token → 401" for every protected endpoint — that needs no real Supabase project (`get_current_user` rejects before touching one). Real ownership-check coverage ("owner → 200, non-owner → 403") needs a live Supabase project with real users and isn't run in CI yet.

## Known gaps

- Invoices are client-side only (built and shared as a PDF via `expo-print`/`expo-sharing` on wp) — nothing is persisted server-side.
- `rate_limit.py`'s limiter is per-IP — fine at current scale, but a shared IP (NAT, corporate proxy) shares one bucket with everyone behind it.
- CI's auth tests cover rejection paths only (see Testing & CI above) — ownership-check tests need a real Supabase project to run against.
- `DELETE /businesses/{id}` (explicitly dissolving a business, not the account-deletion path) is still single-owner-unilateral — any one owner can delete a co-owned business outright today, with no consent required from other owners. Scoped for a future session, not built yet.
- Member invites require the invitee to already have an Òwò account (`businesses.py`'s `add_business_member`) — there's no email-invite-a-new-signup flow.
- No privacy policy / terms page yet.
