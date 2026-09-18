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
| Tests / CI     | `pytest` (backend), `tsc --noEmit` (mobile), GitHub Actions |

## Project structure

```
main.py           # creates the FastAPI app, mounts static files, includes every router,
                   # and serves wa's HTML pages
auth.py           # get_current_user() -- verifies a Supabase-issued JWT (ES256, via JWKS)
db.py             # APIRouter for /transactions
inventory.py      # APIRouter for /inventory (CRUD, atomic stock adjust, image upload)
businesses.py     # APIRouter for /businesses (CRUD, logo upload, account deletion)
ai.py             # APIRouter for /chat, /chat/stream (SSE), /reports -- thin route layer
chatlogic.py       # the actual agent: tools, proposal/confirm flow, report computation,
                   # inventory name-matching -- see its own module docstring
cache.py          # async Redis (Upstash) read-through cache + invalidation helpers
rate_limit.py     # Redis-backed fixed-window rate limit middleware
prompt.txt        # persona/voice system prompt fed to the chat agent
run_dev.py        # dev server entrypoint -- use this instead of bare `uvicorn --reload`
                   # (reload can hang mid-request when .venv gets written to)

static/           # wa's JS + images, served at /static
  manifest.json   # PWA manifest -- installable, name/icons/theme color
  owo-sw.js       # app-shell-only service worker, registered from /owo-sw.js (see main.py)
                   # so its scope is "/" -- never caches API data, see its own header comment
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
| `businesses.py`   | `POST /businesses`, `GET /businesses/{user_id}`, `POST /businesses/{id}/logo`, `PATCH /businesses/{id}`, `DELETE /businesses/{id}`, `DELETE /account` |
| `db.py`            | `POST /transactions`, `GET /transactions/{business_id}`, `PATCH /transactions/{business_id}/{id}`, `DELETE /transactions/{business_id}/{id}` |
| `inventory.py`     | `POST /inventory`, `GET /inventory/{business_id}`, `PATCH /inventory/{business_id}/{id}`, `DELETE /inventory/{business_id}/{id}`, `POST /inventory/{business_id}/{id}/adjust` (atomic stock delta), `POST /inventory/{business_id}/{id}/image` |
| `ai.py`            | `POST /chat/stream` (SSE, the real chat agent), `GET /chat/history/{business_id}`, `POST /chat/actions/{id}/confirm`, `POST /chat/actions/{id}/discard`, `GET /reports/history/{business_id}`, `POST /reports/log`, `GET /chat/model-info` (unauthenticated), `POST /chat` (legacy, no auth/memory/tools — only still backs the Dashboard "Insights" card) |

## Auth

`auth.py` exposes `get_current_user`, a FastAPI dependency that:

1. Reads the `Authorization: Bearer <token>` header.
2. Fetches Supabase's public signing key by `kid` (via `PyJWKClient` against `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`, cached) and verifies the JWT with it — **ES256**, audience `authenticated`, 10s leeway for clock drift between this server and Supabase's.
3. Returns the `sub` claim (the Supabase user id) on success, or raises `401` on a missing/invalid/expired token.

Every data-touching route depends on this and additionally checks the caller is actually a member of the `business_id` in question (`chatlogic.user_is_business_member`, or `user_is_business_owner` for owner-only actions like deleting a business or managing members) — there's no open endpoint left.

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
