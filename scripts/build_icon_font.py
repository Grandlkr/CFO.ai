"""Regenerate the self-hosted Material Symbols subset for the web app (wa).

    python scripts/build_icon_font.py

Why: the templates used to load Material Symbols Outlined from Google
Fonts. The service worker only caches this app's own origin, so offline (or
on a flaky budget-phone connection) every icon showed up as raw text like
"inventory_2". Now only the icons the app actually uses are downloaded once,
here, into static/fonts/material-symbols-outlined.woff2 (~11KB instead of
megabytes for the full font), served from our own origin and precached by
static/owo-sw.js like the rest of the app shell.

Re-run after using a NEW icon name in templates/ or static/*.js, then bump
CACHE_VERSION in static/owo-sw.js and the ?v= on owo-icons.css.

An icon name counts as used if it's the text of a .material-symbols-outlined
element, or ANY string literal in the templates/JS that is a real Material
Symbols name (icons are often set from JS). A few false positives just add
a few hundred bytes.
"""
import glob
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CODEPOINTS_URL = (
    "https://raw.githubusercontent.com/google/material-design-icons/master/"
    "variablefont/MaterialSymbolsOutlined%5BFILL%2CGRAD%2Copsz%2Cwght%5D.codepoints"
)
# Same axes the templates used from Google Fonts: weight 400, FILL 0..1
# (a few icons render filled via font-variation-settings).
CSS_URL = "https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@400,0..1&icon_names={names}&display=block"
# Google serves woff2 only to a browser-like User-Agent.
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
OUT = ROOT / "static" / "fonts" / "material-symbols-outlined.woff2"


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as res:
        return res.read()


def used_icon_names() -> list[str]:
    known = {line.split()[0] for line in fetch(CODEPOINTS_URL).decode().splitlines() if line.strip()}
    files = glob.glob(str(ROOT / "templates" / "*.html")) + [
        f for f in glob.glob(str(ROOT / "static" / "*.js")) if "tailwind" not in f and "owo-sw" not in f
    ]
    used: set[str] = set()
    for f in files:
        src = Path(f).read_text(encoding="utf-8")
        used |= {m.group(1) for m in re.finditer(r"material-symbols-outlined[^>]*>\s*([a-z0-9_]+)\s*<", src)}
        used |= {m.group(1) for m in re.finditer(r"""['"]([a-z0-9_]+)['"]""", src) if m.group(1) in known}
    unknown = sorted(n for n in used if n not in known)
    if unknown:
        raise SystemExit(f"Not Material Symbols names: {unknown}")
    return sorted(used)  # Google requires icon_names in alphabetical order


def main() -> None:
    names = used_icon_names()
    css = fetch(CSS_URL.format(names=",".join(names))).decode()
    match = re.search(r"url\((https://[^)]+)\)", css)
    if not match:
        raise SystemExit("No font URL in Google Fonts response:\n" + css[:500])
    data = fetch(match.group(1))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(data)
    print(f"Wrote {OUT.relative_to(ROOT)}: {len(names)} icons, {len(data)} bytes")


if __name__ == "__main__":
    main()
