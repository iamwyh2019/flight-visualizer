"""Cache-bust the static site's local assets by stamping a content hash onto
their URLs: scripts and stylesheets in frontend/index.html, and airline logo
images in frontend/data/airlines.json.

Browsers cache map.js / style.css / etc. aggressively, so after you scp a new
build the old files keep getting served. This rewrites each local <script>/<link>
reference to `file.js?v=<hash>`, where <hash> is an md5 of that file's contents.
Because the hash changes only when the file changes, browsers refetch exactly the
files that changed and keep the rest cached.

Run it before you copy frontend/ up to the server:

    python scripts/version_assets.py
    scp -r frontend/ user@host:/var/www/flight-map/

Absolute URLs (https://...) are left untouched.

JSON data files are not stamped: the frontend fetches them with cache "no-cache",
so the browser revalidates them on every load. Images can't be fetched that way,
which is why logo URLs get a hash here.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
HTML = FRONTEND / "index.html"
AIRLINES = FRONTEND / "data" / "airlines.json"

# href="style.css" / src="map.js", optionally already carrying a ?v=... we replace.
# Skips absolute URLs (http:, https:, //).
REF = re.compile(
    r'(?P<attr>href|src)="(?P<path>(?!https?:|//)[^"?]+\.(?:js|css))(?:\?v=[^"]*)?"'
)


def _hash(path: Path) -> str:
    return hashlib.md5(path.read_bytes()).hexdigest()[:8]


def stamp_logos() -> None:
    """Rewrite each airline's logo path to `...png?v=<hash>` in airlines.json.

    The backfill appends new airlines with a bare path; this (re)stamps them all.
    """
    if not AIRLINES.is_file():
        return
    data = json.loads(AIRLINES.read_text(encoding="utf-8"))
    n = changed = 0
    for entry in data.values():
        logo = (entry or {}).get("logo")
        if not logo:
            continue
        path = logo.split("?", 1)[0]
        asset = FRONTEND / path
        if not asset.is_file():
            continue
        stamped = f"{path}?v={_hash(asset)}"
        n += 1
        if stamped != logo:
            entry["logo"] = stamped
            changed += 1
    if changed:
        AIRLINES.write_text(json.dumps(data), encoding="utf-8")
    print(f"Stamped {n} logo(s) in {AIRLINES.relative_to(ROOT)}"
          + ("" if changed else " (no change)"))


def main() -> None:
    text = HTML.read_text(encoding="utf-8")
    changed: list[str] = []

    def stamp(m: re.Match) -> str:
        path = m.group("path")
        asset = FRONTEND / path
        if not asset.is_file():
            return m.group(0)  # referenced file missing — leave it alone
        h = _hash(asset)
        changed.append(f"{path}?v={h}")
        return f'{m.group("attr")}="{path}?v={h}"'

    new = REF.sub(stamp, text)
    if new != text:
        HTML.write_text(new, encoding="utf-8")
    for c in changed:
        print(f"  {c}")
    print(f"Stamped {len(changed)} asset(s) in {HTML.relative_to(ROOT)}"
          + ("" if new != text else " (no change)"))
    stamp_logos()


if __name__ == "__main__":
    main()
