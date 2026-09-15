"""
Lightweight per-IP rate limiting, Redis-backed -- reuses cache.py's client
and its same fail-open philosophy: Redis being down must never block real
traffic, same reasoning as every cache read/write there swallowing
redis.RedisError.

A fixed window counter (not sliding), which allows a short burst right at a
window boundary -- good enough to blunt basic abuse/scraping/a runaway
client, not meant to be a precise limiter. Nothing in this app was rate
limited at all before this (a real gap: the LLM-backed /chat/stream endpoint
in particular has no cost ceiling on how often one client can call it).
"""
import time

import redis
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response

import cache

REQUESTS_PER_WINDOW = 120
WINDOW_SECONDS = 60


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        # Static assets aren't worth limiting -- one page load already fires
        # off several JS/CSS/font requests, so a shared limit there would
        # just break normal browsing, not stop abuse.
        if request.url.path.startswith("/static"):
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"
        window = int(time.time() // WINDOW_SECONDS)
        key = f"ratelimit:{client_ip}:{window}"

        try:
            count = await cache.client.incr(key)
            if count == 1:
                await cache.client.expire(key, WINDOW_SECONDS)
        except redis.RedisError:
            return await call_next(request)

        if count > REQUESTS_PER_WINDOW:
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests -- please slow down."},
                headers={"Retry-After": str(WINDOW_SECONDS)},
            )
        return await call_next(request)
