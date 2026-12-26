# CLAUDE.md

Guidance for AI assistants working in this repo. Read `README.md` first for what
the project is; this file is about how to work on it safely.

## Two parts, one boundary

- `backend/` is a **local-only build tool** (FastAPI). It downloads multi-GB adsb.lol
  archives. Never make it deployable publicly, never add unauthenticated routes that
  trigger downloads, and never suggest hosting it.
- `frontend/` is the **public static site**. It must keep working with no backend:
  it probes `HEAD /api/flights`, and on 404 loads `data/flights.json` and hides the
  Fetch tab. Do not add frontend features that require a server.
- The only contract between them is the payload shape produced by
  `backend/pipeline/collect.py` (`flights`, `airports`, `routes`, `route_max`).

## Personal data: never commit

These are gitignored and were purged from history once already. Keep it that way:

- `flighty-logs/*.csv` (contains PNR, seat, cabin, notes). Only `flighty-logs/README.md` is tracked.
- `data/` (downloaded archives, per-flight cache, negative cache, reg-to-icao cache).
- `frontend/data/flights.json` (derived from the personal log).

If asked to force-add any of these, confirm the user understands what is in the file.

## Data pipeline invariants

- **Cache key** is `date(ISO) + route + flight + tail` (`backend/pipeline/cache.py`).
  The date is normalized to ISO regardless of the CSV's format. Flighty switched
  from `M/D/YY` to ISO once and silently invalidated the whole cache; do not
  reintroduce the raw date string into any key.
- Flights are grouped and fetched **per UTC day** of takeoff, one download per day.
  Preserve this: the archive is several GB per day and the same-day dedup is what
  makes a full backfill tractable.
- Not-yet-flown flights (archive day is today or future) are skipped **without**
  writing a negative-cache entry. Genuine coverage gaps do get recorded in
  `empty_flights.json` so they are never re-downloaded.
- B- registrations are intentionally skipped in `reg_to_icao.py`. Non-US tails go
  through the adsbdb API with a local cache.
- adsb.lol archive layout: 2023 is a single `.tar` per day; 2024 onward is split
  into `.tar.aa`, `.tar.ab`, ... parts read as one stream. Some days' prod release
  is empty; fall back to staging. See `github_archive.py`.
- Dates displayed in the UI are ISO `YYYY-MM-DD`. Frontend code accepts both
  formats on input for older cached data.

## Frontend conventions

- Vanilla JS, no build step, no framework. Leaflet is vendored in
  `frontend/vendor/leaflet/` (1.9.4, unmodified); nothing loads from a third party.
- Map has no tile layer on purpose: solid dark canvas with border outlines only.
  Tracks are drawn three times at longitude offsets of -360, 0, +360 for infinite
  horizontal scroll. Any new overlay must respect that.
- `scripts/version_assets.py` rewrites local `<script>`/`<link>` URLs in
  `index.html` with content hashes. Run it before deploying; do not hand-edit the
  `?v=` values.
  It also stamps logo URLs in `airlines.json`. JSON data is not stamped: the
  frontend fetches it with `cache: "no-cache"` (use `FlightMap.getJSON`).
- Reference data in `frontend/data/` (airlines, logos, runways, airport diagrams)
  is vendored and also auto-extended by `backend/pipeline/assets.py` during a
  backfill. Committing those additions is fine; they contain no personal data.

## Verification

Prefer lightweight checks over a headless browser for small tweaks:

```bash
node --check frontend/map.js frontend/visualize.js frontend/fetch.js frontend/app.js
python -m py_compile backend/app.py backend/pipeline/*.py scripts/*.py
```

To see it running: `python -m uvicorn backend.app:app --port 8011`, then open
http://localhost:8011. Do not click "Fetch all flights" in a test unless the user
asked; it starts multi-GB downloads.
