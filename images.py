"""Shared bits for the logo / inventory photo / service photo uploads
(businesses.py, inventory.py, services.py).

Size caps: every client resizes before uploading (logos to ~256px, photos to
~800px wide, ~0.75 quality WebP/JPEG -- see resizeImageFile in static/owo-app.js and
mobile/src/lib/imageResize.ts), which lands well under these. The caps are
the backstop for a client that skips that step, so a multi-megabyte camera
photo can't reach Storage (and every low-RAM device that later renders it).

Caching: every upload already gets a fresh uuid filename, so a stored object
never changes -- safe to cache for a year. Without an explicit cache-control
Supabase serves them with its default of one hour.
"""
from urllib.parse import unquote

MAX_LOGO_BYTES = 300 * 1024
MAX_IMAGE_BYTES = 500 * 1024

ONE_YEAR_SECONDS = "31536000"


def upload_options(content_type: str) -> dict:
    # upsert "false": a uuid path never pre-exists; refusing to overwrite
    # keeps the "objects are immutable, cache forever" promise honest.
    return {"content-type": content_type, "cache-control": ONE_YEAR_SECONDS, "upsert": "false"}


def too_large_message(kind: str, limit: int) -> str:
    return f"{kind} must be {limit // 1024}KB or smaller -- try a smaller or lower-resolution image"


def storage_path_from_public_url(url: str | None, bucket: str) -> str | None:
    """'.../storage/v1/object/public/<bucket>/<path>' -> '<path>', or None
    for anything that isn't a public URL in this bucket."""
    if not url:
        return None
    marker = f"/storage/v1/object/public/{bucket}/"
    idx = url.find(marker)
    if idx == -1:
        return None
    return unquote(url[idx + len(marker):].split("?", 1)[0]) or None


async def remove_replaced(supabase, bucket: str, old_url: str | None, new_url: str | None) -> None:
    """Best-effort delete of the file an upload just replaced, so replaced
    logos/photos don't pile up in Storage forever. Never raises -- an
    orphaned file isn't worth failing the upload the user asked for."""
    old_path = storage_path_from_public_url(old_url, bucket)
    if not old_path or old_url == new_url:
        return
    try:
        await supabase.storage.from_(bucket).remove([old_path])
    except Exception:
        pass
