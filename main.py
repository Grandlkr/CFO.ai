import os
import traceback
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from ai import router as ai_router
from businesses import router as businesses_router
from db import router as db_router
from debts import router as debts_router
from inventory import router as inventory_router
from profile import router as profile_router
from push import router as push_router
from services import router as services_router
from rate_limit import RateLimitMiddleware

app = FastAPI()
app.add_middleware(RateLimitMiddleware)
# No CORS config meant every browser-based client (the Expo web preview,
# any future deployed web build) failed silently at the preflight stage --
# curl/native clients don't hit this since CORS is a browser-only mechanism.
# Wide open for now since this is a dev backend with no deployed origin yet;
# tighten allow_origins before shipping.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
DEBUG = os.getenv("DEBUG", "").lower() in ("1", "true", "yes")


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    # Starlette/FastAPI's default behavior lets an unhandled exception
    # propagate past CORSMiddleware entirely, so the resulting 500 has no
    # Access-Control-Allow-Origin header -- browsers then report this as a
    # CORS failure ("No 'Access-Control-Allow-Origin' header is present"),
    # completely hiding the real server error. Handling it explicitly here
    # keeps it inside the normal response flow so CORSMiddleware still runs.
    print(f"Unhandled error on {request.method} {request.url.path}:\n{traceback.format_exc()}")
    detail = str(exc) if DEBUG else "Internal Server Error"
    return JSONResponse(status_code=500, content={"detail": detail})


app.mount("/static", StaticFiles(directory="static"), name="static")
app.include_router(db_router)
app.include_router(ai_router)
app.include_router(inventory_router)
app.include_router(services_router)
app.include_router(businesses_router)
app.include_router(profile_router)
app.include_router(debts_router)
app.include_router(push_router)
templates = Jinja2Templates(directory="templates")


@app.get("/dashboard")
async def dashboard(request: Request):
    return templates.TemplateResponse(request, "Dashboard.html")

@app.get("/transactions")
async def transactions(request: Request):
    return templates.TemplateResponse(request, "Transactions.html")

@app.get("/inventory")
async def inventory(request: Request):
    return templates.TemplateResponse(request, "Inventory.html")

@app.get("/chat")
async def chat(request: Request):
    return templates.TemplateResponse(request, "AI.html")

@app.get("/reports")
async def reports(request: Request):
    return templates.TemplateResponse(request, "Reports.html")

@app.get("/login")
async def auth(request: Request):
    return templates.TemplateResponse(request, "Auth.html")

@app.get("/reset-password")
async def reset_password(request: Request):
    # Where auth.js's resetPasswordForEmail redirectTo points -- Supabase
    # appends the recovery token to the URL fragment itself, nothing to
    # read server-side here.
    return templates.TemplateResponse(request, "ResetPassword.html")

@app.get("/owo-sw.js")
async def service_worker():
    # Served from the ROOT, not /static/owo-sw.js -- a service worker's
    # default scope is the directory it's served from, so this is what lets
    # it control every page ("/") instead of only /static/*. See
    # static/owo-sw.js's own header comment for what it actually caches.
    return FileResponse("static/owo-sw.js", media_type="application/javascript")

@app.get("/")
async def root():
    # Every page's bottom nav links its "Dashboard" tab to "/" -- root should
    # land there, not on auth. auth.js's post-login redirect targets "/" too,
    # so this also sends a freshly logged-in user straight to the dashboard.
    return RedirectResponse(url="/dashboard")
