# Flight Visualizer

Draws the **real ADS-B ground tracks** of your past flights on a dark, minimal map,
using your [Flighty](https://flighty.com) export and
[adsb.lol](https://adsb.lol)'s free open archive. Not great-circle arcs: the actual
flown trajectory, including holds, go-arounds, and diversions.

Single-user hobby project. The public site is a pure static page; the data pipeline
runs on your laptop.

## What you get

- Every flight in your log rendered as a track, with hover tooltips (airline logo
  and name, route, date, tail) and click-to-select.
- A replay player: a plane icon flies the route with a scrubber and speed control.
- **Route** and **Altitude** color schemes, plus airline and year filters.
- Runway and taxiway diagrams drawn at each airport as you zoom in.
- An infinitely scrolling map (east/west) with country and US state outlines only.
  No tiles, no keys, no third-party map provider.

## How it works

```
Flighty CSV  ->  fetcher (local, Python)  ->  data/cache/flights/*.geojson
                                                     |
                             scripts/export_static.py
                                                     v
                                    frontend/data/flights.json  ->  static site
```

Two decoupled parts:

- **Fetcher** (`backend/`): a FastAPI app you run locally. For each UTC day in your
  log it downloads that day's adsb.lol archive (several GB), extracts only your
  aircraft's trace, slices your leg out of it, and saves a few-KB GeoJSON feature
  per flight. Same-day flights share one download. Coverage gaps are remembered so
  they are never re-downloaded. **Never deploy this publicly.** Anyone could trigger
  hundreds of GB of downloads.
- **Visualizer** (`frontend/`): the public site. Plain HTML, CSS, and JS with
  Leaflet. When no backend is present it loads `data/flights.json` instead and hides
  the fetch tab automatically.

Data sources:

| Data | Source |
|---|---|
| Flight log (dates, flight numbers, tail numbers) | Your Flighty CSV export |
| Aircraft traces | [adsb.lol](https://github.com/adsblol/globe_history) daily archives (ODbL) |
| US tail number to ICAO hex | `icao-nnumber-converter-us` (offline) |
| Other registrations to ICAO hex | [adsbdb](https://www.adsbdb.com) API, cached locally |
| Airport coordinates | `airportsdata` |
| Runways | [OurAirports](https://ourairports.com) |
| Taxiways, aprons, terminals | OpenStreetMap via Overpass |
| Airline names and logos | OpenFlights and Kiwi's logo CDN |

Coverage note: adsb.lol's archive starts in 2023, so earlier flights cannot be
resolved. B- registrations (mainland China, Taiwan, Hong Kong) are skipped by
configuration because their ICAO mapping is not reliably available.

## Setup

Requires Python 3.10+.

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
```

1. Export your flights from Flighty as CSV and drop the file into `flighty-logs/`.
   The fetcher uses the lexically last `*.csv` there, so Flighty's date-stamped
   filenames pick the newest export automatically. The folder is gitignored
   because the export contains PNR, seat, and notes.
2. Start the fetcher and open the GUI:

   ```bash
   python -m uvicorn backend.app:app --port 8011
   ```

   Open http://localhost:8011, click **Fetch all flights**, and let it run. It
   streams progress day by day, can be paused and resumed, and stops if you close
   the tab. Already-cached flights are skipped on later runs, so re-running after a
   new export only fetches what is new.
3. Switch to the **Visualize** tab to see the map.

Optional: set `GITHUB_TOKEN` in your environment to raise the GitHub API rate limit
used for locating the daily archives. Not required.

## Publishing the static site

```bash
python scripts/export_static.py     # cache -> frontend/data/flights.json
python scripts/version_assets.py    # cache-bust local asset URLs in index.html
```

`frontend/` is now self-contained. Serve it from any static host (Caddy, nginx,
GitHub Pages, Cloudflare Pages). See [DEPLOY.md](DEPLOY.md) for configs.

`frontend/data/flights.json` is gitignored by default since it is derived from
your personal log. Commit it, or force-add it, if you deploy through a Pages-style
host that builds from the repo.

## Repo layout

```
backend/            FastAPI fetcher + pipeline (csv -> icao -> archive -> slice -> geojson)
frontend/           Static site (index.html, map.js, visualize.js, fetch.js, style.css)
frontend/data/      Vendored reference data: borders, runways, airport diagrams, airline logos
scripts/            export_static, version_assets, enrich_cache, one-time asset builders
flighty-logs/       Your Flighty CSV exports (gitignored except the README)
data/               Downloaded archives and the per-flight cache (gitignored)
flight-map-spec.md  Original design notes and data-source evaluation
DEPLOY.md           Server configs for the static deploy
```

## Privacy

Nothing personal is committed to this repo. The Flighty export, the per-flight
cache, and the exported `flights.json` are all gitignored. What you publish on
your own site is your call: the exported file contains your routes, dates, flight
numbers, and tail numbers, but not PNRs, seats, or notes.

## License

Code is [MIT](LICENSE). Track data from adsb.lol is licensed under the
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); airport geometry from
OpenStreetMap is also ODbL. Airline logos remain the property of their owners.
