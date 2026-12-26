/* Shared Leaflet/OSM map component, reused by the Fetch and Visualize views. */
const FlightMap = (function () {
  let map = null;
  let trackLayer = null;
  let runwayLayer = null;
  let markerLayer = null;
  let replayLayer = null;
  const WRAP = [-360, 0, 360]; // longitude offsets for horizontal infinite scroll
  // Data files change between deploys without changing name. "no-cache" makes the
  // browser revalidate each one (a cheap 304 when unchanged) instead of trusting a
  // stale copy. Images can't do this, so logo URLs carry a ?v= hash instead.
  const getJSON = (url) => fetch(url, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(url + " " + r.status);
    return r.json();
  });
  // Airport diagrams (taxiways/aprons/terminals) are a multi-MB file and are only
  // legible when zoomed in, so they are fetched the first time the map gets this close.
  const DETAIL_MIN_ZOOM = 8;
  const REDUCED_MOTION = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function init() {
    if (map) return map;
    // No tile basemap: a solid dark-blue canvas (set in CSS) with thin
    // state-boundary outlines only — minimal, no map detail.
    // preferCanvas: render the many tracks/segments on canvas for performance.
    // worldCopyJump keeps overlays visible as you pan past the antimeridian, so the
    // map scrolls horizontally without end (paired with the ±360° copies below).
    map = L.map("map", {
      zoomControl: true, attributionControl: false, preferCanvas: true, worldCopyJump: true,
      // Bound vertical panning to the world's edges (Web Mercator tops out near
      // ±85°) while leaving longitude unbounded (±Infinity), so the map still
      // scrolls east/west forever but can't drag up/down into gray void.
      maxBounds: [[-85, -Infinity], [85, Infinity]],
      maxBoundsViscosity: 1.0,
      // Respect "reduce motion": jump between views instead of animating zoom/pan.
      zoomAnimation: !REDUCED_MOTION, fadeAnimation: !REDUCED_MOTION, markerZoomAnimation: !REDUCED_MOTION,
    }).setView([39.5, -98.35], 4); // US center

    // Borders drawn underneath everything as a faint wireframe: world country
    // outlines (so international airports aren't floating in a void) plus finer
    // US state outlines on top.
    const addBorders = (url, style) =>
      getJSON(url)
        .then((geo) =>
          WRAP.forEach((off) =>
            L.geoJSON(geo, {
              style,
              interactive: false,
              coordsToLatLng: (c) => L.latLng(c[1], c[0] + off),
            }).addTo(map)
          )
        )
        .catch(() => {/* borders are decorative; ignore load failures */});
    addBorders("data/world-countries.json", {
      color: "#6f8cbd",
      weight: 1,
      opacity: 0.7,
      fill: false,
    });
    addBorders("data/us-states.json", {
      color: "#5b7bb0",
      weight: 1,
      opacity: 0.5,
      fill: false,
    });

    trackLayer = L.layerGroup().addTo(map);
    runwayLayer = L.layerGroup().addTo(map);
    markerLayer = L.layerGroup().addTo(map);
    replayLayer = L.layerGroup().addTo(map); // trail + plane, topmost
    loadRunways();
    map.on("zoomend", maybeLoadDetail);
    maybeLoadDetail();
    loadAirlines();
    return map;
  }

  function clear() {
    if (trackLayer) trackLayer.clearLayers();
    if (runwayLayer) runwayLayer.clearLayers();
    if (markerLayer) markerLayer.clearLayers();
    if (replayLayer) replayLayer.clearLayers();
  }

  // Airports are drawn once each (deduped by IATA) as glowing nodes with a label,
  // matching the cyan wireframe art style instead of bright from/to pins. When you
  // zoom in, each airport's real runway layout (a true-to-scale "bird's-eye"
  // wireframe) becomes visible — see runways.json + drawRunways().
  let seenAirports = new Set();
  let drawnAirports = []; // this run's airports, replayed once airport data loads
  let runwaysDrawnFor = new Set();
  let detailDrawnFor = new Set();
  let RUNWAYS = null; // { IATA: [ {le:[lat,lon], he:[lat,lon], width_ft} ] }
  let DETAIL = null; // { IATA: GeoJSON FeatureCollection (taxiway/apron/terminal) }
  let AIRLINES = {}; // ICAO -> {name, iata, logo} (for hover tooltips, both views)

  function loadAirlines() {
    getJSON("data/airlines.json")
      .then((d) => { AIRLINES = d || {}; })
      .catch(() => { AIRLINES = {}; });
  }

  function loadRunways() {
    if (RUNWAYS !== null) return;
    getJSON("data/runways.json")
      .then((d) => {
        RUNWAYS = d;
        drawnAirports.forEach(drawRunways); // catch airports added before load
      })
      .catch(() => {
        RUNWAYS = {};
      });
  }

  let detailRequested = false;
  function maybeLoadDetail() {
    if (detailRequested || map.getZoom() < DETAIL_MIN_ZOOM) return;
    detailRequested = true;
    map.off("zoomend", maybeLoadDetail);
    getJSON("data/airport-detail.json")
      .then((d) => {
        DETAIL = d;
        drawnAirports.forEach(drawDetail); // airports already on the map
      })
      .catch(() => {
        DETAIL = {};
      });
  }

  // Taxiways / aprons / terminals styled in the cyan wireframe family.
  function detailStyle(feature) {
    const k = feature.properties.kind;
    if (k === "taxiway") return { color: "#58a6cf", weight: 0.8, opacity: 0.5 };
    if (k === "apron")
      return { color: "#3a6088", weight: 0.4, opacity: 0.35, fillColor: "#16324e", fillOpacity: 0.22 };
    // terminal — brighter so buildings stand out
    return { color: "#9fdcff", weight: 1, opacity: 0.9, fillColor: "#7dd3fc", fillOpacity: 0.3 };
  }

  function drawDetail(a) {
    if (!DETAIL || detailDrawnFor.has(a.iata)) return;
    const fc = DETAIL[a.iata];
    if (!fc) return;
    detailDrawnFor.add(a.iata);
    L.geoJSON(fc, { style: detailStyle, interactive: false }).addTo(runwayLayer);
  }

  function airportNode(a, off) {
    const icon = L.divIcon({
      className: "airport-node",
      html: "<span></span>",
      iconSize: [12, 12],
      iconAnchor: [6, 6],
    });
    return L.marker([a.lat, a.lon + off], { icon, keyboard: false })
      .bindTooltip(a.iata, {
        permanent: true,
        direction: "right",
        offset: [6, 0],
        className: "airport-label",
      });
  }

  /* Build a true-to-scale rectangle (4 latlng corners) for one runway from its
     two centerline endpoints and width, by offsetting perpendicular to the line. */
  function runwayCorners(le, he, widthFt) {
    const half = (widthFt * 0.3048) / 2; // meters
    const latMid = ((le[0] + he[0]) / 2) * (Math.PI / 180);
    const mLat = 111320;
    const mLon = 111320 * Math.cos(latMid);
    const dxE = (he[1] - le[1]) * mLon; // east (m)
    const dyN = (he[0] - le[0]) * mLat; // north (m)
    const len = Math.hypot(dxE, dyN) || 1;
    const pE = -dyN / len; // perpendicular unit, east comp
    const pN = dxE / len; //               north comp
    const off = (lat, lon, s) => [lat + (pN * half * s) / mLat, lon + (pE * half * s) / mLon];
    return [off(le[0], le[1], 1), off(he[0], he[1], 1), off(he[0], he[1], -1), off(le[0], le[1], -1)];
  }

  function drawRunways(a) {
    if (!RUNWAYS || runwaysDrawnFor.has(a.iata)) return;
    const rwys = RUNWAYS[a.iata];
    if (!rwys) return;
    runwaysDrawnFor.add(a.iata);
    rwys.forEach((rw) => {
      L.polygon(runwayCorners(rw.le, rw.he, rw.width_ft), {
        color: "#7dd3fc",
        weight: 1,
        opacity: 0.9,
        fillColor: "#38bdf8",
        fillOpacity: 0.18,
        interactive: false,
      }).addTo(runwayLayer);
    });
  }

  function addAirport(a) {
    if (seenAirports.has(a.iata)) return;
    seenAirports.add(a.iata);
    WRAP.forEach((off) => airportNode(a, off).addTo(markerLayer));
    drawnAirports.push(a);
    drawRunways(a); // center copy only (only seen zoomed in)
    drawDetail(a);
    runBounds.extend([a.lat, a.lon]);
  }

  // One uniform glowing color for every track (a "flight footprint" look that
  // scales to any number of flights, unlike per-flight colors).
  const TRACK_COLOR = "#38bdf8";
  let runBounds = L.latLngBounds([]); // accumulates across a whole run

  // Route frequency -> opacity: routes flown often glow bright, one-offs fade.
  const MIN_OPACITY = 0.6; // a one-off route
  const MAX_OPACITY = 1.0; // the most-flown route
  let routeCounts = {};
  let routeMax = 1;

  function setRoutes(counts, max) {
    routeCounts = counts || {};
    routeMax = max || 1;
  }

  function routeKey(airports) {
    return [airports.from.iata, airports.to.iata].sort().join("|");
  }

  function routeOpacity(count) {
    if (routeMax <= 1) return MAX_OPACITY;
    const t = (count - 1) / (routeMax - 1); // 0..1
    return MIN_OPACITY + (MAX_OPACITY - MIN_OPACITY) * Math.sqrt(t); // sqrt: lift mid counts
  }

  function addTrack(feature, opacity) {
    WRAP.forEach((off) => {
      const shift = { coordsToLatLng: (c) => L.latLng(c[1], c[0] + off) };
      // Glow: a wide, faint underlay beneath a bright core line.
      const glow = L.geoJSON(feature, { style: { color: TRACK_COLOR, weight: 7, opacity: 0.18 * opacity }, interactive: false, ...shift });
      const core = L.geoJSON(feature, { style: { color: TRACK_COLOR, weight: 2, opacity: opacity }, interactive: off === 0, ...shift });
      trackLayer.addLayer(glow);
      trackLayer.addLayer(core);
      if (off === 0) {
        // Hover: highlight + tooltip (lazy so airline data resolves once loaded).
        core.bindTooltip(() => tooltipText(feature.properties), { sticky: true, direction: "top", className: "flight-tip" });
        core.on("mouseover", () => { core.setStyle({ weight: 4, opacity: 1 }); core.bringToFront(); });
        core.on("mouseout", () => core.setStyle({ weight: 2, opacity: opacity }));
        runBounds.extend(core.getBounds());
      }
    });
  }

  /* Start a fresh run: wipe the map and reset accumulated bounds. */
  function beginRun() {
    init();
    clear();
    runBounds = L.latLngBounds([]);
    seenAirports = new Set();
    drawnAirports = [];
    runwaysDrawnFor = new Set();
    detailDrawnFor = new Set();
  }

  /* Append flights (each {feature, airports}) without clearing; refit to all so far. */
  function addFlights(flights) {
    init();
    flights.forEach((fl) => {
      const count = fl.airports ? routeCounts[routeKey(fl.airports)] || 1 : 1;
      addTrack(fl.feature, routeOpacity(count));
      if (fl.airports) {
        drawConnectors(
          fl.feature.geometry,
          [fl.airports.from.lat, fl.airports.from.lon],
          [fl.airports.to.lat, fl.airports.to.lon],
          trackLayer
        );
        addAirport(fl.airports.from);
        addAirport(fl.airports.to);
      }
    });
    if (runBounds.isValid()) map.fitBounds(runBounds, { padding: [50, 50] });
  }

  // ---------------------------------------------------------------------------
  // Visualize view: all cached flights, hover tooltips, selection, color schemes,
  // and a plane-icon replay. Separate from the live Fetch rendering above.
  // ---------------------------------------------------------------------------
  let vizItems = []; // [{id, feature, count}]
  let vizAirports = {};
  let flightLayers = {}; // id -> {visible:[layers], feature, count, selected}
  let colorScheme = "route";
  let selectedId = null;
  let onSelectCb = null;
  let replay = null;
  let replaying = false;

  // Toggle pointer events on the vector canvas so tracks don't react to hover
  // (highlight/tooltip) while a replay is playing.
  function setTracksInteractive(on) {
    if (!map) return;
    const cv = map.getPane("overlayPane").querySelector("canvas");
    if (cv) cv.style.pointerEvents = on ? "" : "none";
  }
  function closeAllTooltips() {
    Object.values(flightLayers).forEach((fl) =>
      fl.visible.forEach((ly) => ly.closeTooltip && ly.closeTooltip())
    );
  }

  function segmentsOf(geom) {
    return geom.type === "LineString" ? [geom.coordinates] : geom.coordinates;
  }
  function flatCoords(geom) {
    return geom.type === "LineString" ? geom.coordinates : geom.coordinates.flat();
  }
  // Altitude (ft) sampled along the flight, with x as cumulative-distance fraction
  // (0..1) — the same axis the replay scrubber/progress uses, so a chart cursor at
  // `frac` lines up with the plane's position.
  function altitudeProfile(feature) {
    const pts = flatCoords(feature.geometry);
    if (pts.length < 2) return null;
    const ll = pts.map((c) => [c[1], c[0]]);
    const dist = [0];
    for (let i = 1; i < ll.length; i++) dist.push(dist[i - 1] + map.distance(ll[i - 1], ll[i]));
    const total = dist[dist.length - 1] || 1;
    return { x: dist.map((d) => d / total), alt: pts.map((c) => Math.max(0, c[2] || 0)) };
  }
  function tooltipText(p) {
    const a = AIRLINES[p.airline] || {};
    const logo = a.logo ? `<img class="tip-logo" src="${a.logo}" alt="" width="14" height="14">` : "";
    const name = a.name || p.airline || "";
    return `${logo}<b>${p.flight}</b> · ${name}<br>${p.date} · ${p.from}→${p.diverted_to || p.to}`;
  }
  function altColor(altFt) {
    const t = Math.max(0, Math.min(1, (altFt || 0) / 40000));
    return `hsl(${Math.round(240 * t)}, 90%, 55%)`; // 0=red (low) -> 240=blue (high)
  }

  // When ADS-B coverage starts after takeoff / ends before landing, the track
  // doesn't reach the airport — draw a dashed connector to bridge the gap.
  const CONNECT_RADIUS_M = 3000;
  function endpointsLL(geom) {
    const segs = segmentsOf(geom);
    if (!segs.length || !segs[0].length) return null;
    const f = segs[0][0];
    const lastSeg = segs[segs.length - 1];
    const l = lastSeg[lastSeg.length - 1];
    return { first: [f[1], f[0]], last: [l[1], l[0]] }; // [lat, lon]
  }
  function drawConnectors(geom, depLL, arrLL, target) {
    const e = endpointsLL(geom);
    if (!e) return;
    const style = { color: TRACK_COLOR, weight: 1.5, opacity: 0.55, dashArray: "3 7", interactive: false };
    if (depLL && map.distance(depLL, e.first) > CONNECT_RADIUS_M) L.polyline([depLL, e.first], style).addTo(target);
    if (arrLL && map.distance(arrLL, e.last) > CONNECT_RADIUS_M) L.polyline([e.last, arrLL], style).addTo(target);
  }
  function setBase(ly, w, o) { ly._bw = w; ly._bo = o; ly._bc = ly.options.color; ly.setStyle({ weight: w, opacity: o }); }
  // One place decides a layer's look. Selected wins over hover and is persistent
  // (white + thick); hover is a transient thicken; otherwise the base style.
  function styleFor(fl, ly, hovering) {
    if (fl.selected) { ly.setStyle({ color: "#ffffff", weight: ly._bw + 2.5, opacity: 1 }); ly.bringToFront(); }
    else if (hovering) { ly.setStyle({ color: ly._bc, weight: ly._bw + 2, opacity: 1 }); ly.bringToFront(); }
    else { ly.setStyle({ color: ly._bc, weight: ly._bw, opacity: ly._bo }); }
  }

  function hoverFlight(id, on) {
    if (replaying) return; // no hover highlight/tooltip during replay
    const fl = flightLayers[id];
    if (!fl) return;
    fl.visible.forEach((ly) => styleFor(fl, ly, on)); // selected stays selected on leave
  }

  function buildFlight(item) {
    const grp = L.layerGroup();
    const visible = [];
    const bind = (ly) => {
      ly.bindTooltip(() => tooltipText(item.feature.properties), { sticky: true, direction: "top", className: "flight-tip" });
      ly.on("mouseover", () => hoverFlight(item.id, true));
      ly.on("mouseout", () => hoverFlight(item.id, false));
      ly.on("click", () => onSelectCb && onSelectCb(item.id));
      visible.push(ly);
    };
    segmentsOf(item.feature.geometry).forEach((seg) => {
      const ll = seg.map((c) => [c[1], c[0]]);
      if (colorScheme === "altitude") {
        for (let i = 0; i < seg.length - 1; i++) {
          const alt = ((seg[i][2] || 0) + (seg[i + 1][2] || 0)) / 2;
          const ly = L.polyline([ll[i], ll[i + 1]], { color: altColor(alt), interactive: true });
          setBase(ly, 2.5, 0.95);
          ly.addTo(grp);
          bind(ly);
        }
      } else {
        const op = routeOpacity(item.count);
        // Draw in ±360° copies for horizontal infinite scroll; only the center
        // copy is interactive (hover/click) and tracked for highlight.
        WRAP.forEach((off) => {
          const llo = off ? ll.map((p) => [p[0], p[1] + off]) : ll;
          L.polyline(llo, { color: TRACK_COLOR, weight: 7, opacity: 0.18 * op, interactive: false }).addTo(grp);
          const core = L.polyline(llo, { color: TRACK_COLOR, interactive: off === 0 });
          setBase(core, 2, op);
          core.addTo(grp);
          if (off === 0) bind(core);
        });
      }
    });
    const props = item.feature.properties;
    const dep = vizAirports[props.from];
    const arr = vizAirports[props.diverted_to || props.to];
    drawConnectors(item.feature.geometry, dep && [dep.lat, dep.lon], arr && [arr.lat, arr.lon], grp);
    return { group: grp, visible };
  }

  function renderTracks() {
    trackLayer.clearLayers();
    flightLayers = {};
    vizItems.forEach((item) => {
      const { group, visible } = buildFlight(item);
      group.addTo(trackLayer);
      flightLayers[item.id] = { visible, feature: item.feature, count: item.count, selected: false };
    });
    if (selectedId && flightLayers[selectedId]) {
      const fl = flightLayers[selectedId];
      fl.selected = true;
      fl.visible.forEach((ly) => styleFor(fl, ly, false));
    }
  }

  /* Render all cached flights for the Visualize view. */
  function showFlights(items, airports, opts) {
    stopReplay();
    beginRun(); // clears layers + bounds + airport dedupe
    vizItems = items;
    vizAirports = airports || {};
    colorScheme = (opts && opts.colorBy) || "route";
    onSelectCb = (opts && opts.onSelect) || null;
    selectedId = null;

    renderTracks();
    Object.values(flightLayers).forEach((fl) =>
      fl.visible.forEach((ly) => runBounds.extend(ly.getBounds()))
    );
    Object.entries(vizAirports).forEach(([iata, a]) => addAirport({ iata, lat: a.lat, lon: a.lon }));
    if (runBounds.isValid()) map.fitBounds(runBounds, { padding: [50, 50] });
  }

  function setColorScheme(scheme) {
    if (scheme === colorScheme) return;
    colorScheme = scheme;
    stopReplay();
    renderTracks();
  }

  function selectFlight(id) {
    const isNew = id !== selectedId; // re-selecting (e.g. on color-scheme toggle) shouldn't re-zoom
    if (selectedId && flightLayers[selectedId]) {
      const prev = flightLayers[selectedId];
      prev.selected = false;
      prev.visible.forEach((ly) => styleFor(prev, ly, false));
    }
    selectedId = id;
    const fl = flightLayers[id];
    if (fl) {
      fl.selected = true;
      fl.visible.forEach((ly) => styleFor(fl, ly, false));
      if (isNew) {
        // Frame the map to the selected flight (visible = center-copy layers only).
        const b = L.latLngBounds([]);
        fl.visible.forEach((ly) => b.extend(ly.getBounds()));
        if (b.isValid()) map.fitBounds(b, { padding: [60, 60], maxZoom: 9 });
      }
    }
  }

  function bearing(a, b) {
    // a, b = [lon, lat]
    const toR = (d) => (d * Math.PI) / 180;
    const f1 = toR(a[1]), f2 = toR(b[1]), dl = toR(b[0] - a[0]);
    const y = Math.sin(dl) * Math.cos(f2);
    const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
  }

  function planeIconHtml() {
    // Symmetric plane, nose at top-center (points north at 0deg) so rotate(bearing) is exact.
    return (
      '<svg width="22" height="22" viewBox="0 0 24 24">' +
      '<path fill="currentColor" d="M12 2c-.6 0-1 .6-1 1.4V9.5L3 14.5V16l8-2.4V18.6L8.6 20.3v1.2L12 20.5l3.4 1V20.3L13 18.6V13.6L21 16V14.5L13 9.5V3.4C13 2.6 12.6 2 12 2Z"/></svg>'
    );
  }
  function planeIcon() {
    return L.divIcon({ className: "plane-icon", iconSize: [22, 22], iconAnchor: [11, 11], html: planeIconHtml() });
  }
  function rotatePlane(marker, deg) {
    const el = marker.getElement();
    const svg = el && el.querySelector("svg");
    if (svg) svg.style.transform = `rotate(${deg}deg)`;
  }

  function dimAll(on) {
    Object.values(flightLayers).forEach((fl) =>
      fl.visible.forEach((ly) => (on ? ly.setStyle({ opacity: 0.08 }) : styleFor(fl, ly, false)))
    );
  }

  /* Animate a plane flying along a flight's path with a growing trail. */
  function replayFlight(feature, opts) {
    stopReplay();
    const pts = flatCoords(feature.geometry);
    if (pts.length < 2) return null;
    const ll = pts.map((c) => [c[1], c[0]]);
    // Zoom to the flight so the plane is actually watchable.
    const fb = L.latLngBounds(ll);
    if (fb.isValid()) map.fitBounds(fb, { padding: [80, 80] });
    const dist = [0];
    for (let i = 1; i < ll.length; i++) dist.push(dist[i - 1] + map.distance(ll[i - 1], ll[i]));
    const total = dist[dist.length - 1] || 1;

    replaying = true;
    closeAllTooltips();
    setTracksInteractive(false);
    dimAll(true);
    const trail = L.polyline([ll[0]], { color: "#ffffff", weight: 3, opacity: 0.95 }).addTo(replayLayer);
    const plane = L.marker(ll[0], { icon: planeIcon(), interactive: false, keyboard: false }).addTo(replayLayer);
    rotatePlane(plane, bearing(pts[0], pts[1]));

    const BASE_MS = 12000; // 0.75x of the previous 9s base (slower default)
    let speed = (opts && opts.speed) || 1;
    let elapsed = 0, last = null, paused = false, raf = null;

    function frame(ts) {
      if (last == null) last = ts;
      if (!paused) elapsed += (ts - last) * speed;
      last = ts;
      const d = Math.min(total, (elapsed / BASE_MS) * total);
      let i = 1;
      while (i < dist.length && dist[i] < d) i++;
      const i0 = i - 1, i1 = Math.min(i, ll.length - 1);
      const seg = dist[i1] - dist[i0] || 1;
      const f = Math.max(0, Math.min(1, (d - dist[i0]) / seg));
      const lat = ll[i0][0] + (ll[i1][0] - ll[i0][0]) * f;
      const lon = ll[i0][1] + (ll[i1][1] - ll[i0][1]) * f;
      plane.setLatLng([lat, lon]);
      rotatePlane(plane, bearing(pts[i0], pts[i1]));
      trail.setLatLngs(ll.slice(0, i1).concat([[lat, lon]]));
      if (opts && opts.onTick) opts.onTick(d / total);
      if (d >= total && !paused) {
        // Hold at the destination (paused) — the player stays open until closed.
        paused = true;
        elapsed = BASE_MS;
        if (opts && opts.onEnd) opts.onEnd();
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    replay = {
      pause() { paused = true; },
      resume() { if (elapsed >= BASE_MS) elapsed = 0; paused = false; last = null; }, // replay if at end
      isPaused() { return paused; },
      setSpeed(s) { speed = s; },
      seek(frac) { elapsed = Math.max(0, Math.min(1, frac)) * BASE_MS; paused = true; last = null; },
      _stop() { if (raf) cancelAnimationFrame(raf); },
    };
    return replay;
  }

  function stopReplay() {
    if (replay) { replay._stop(); replay = null; }
    if (replayLayer) replayLayer.clearLayers();
    if (Object.keys(flightLayers).length) dimAll(false);
    replaying = false;
    setTracksInteractive(true);
  }

  function refresh() {
    if (map) setTimeout(() => map.invalidateSize(), 0);
  }

  return {
    init, clear, beginRun, setRoutes, addFlights, refresh,
    showFlights, setColorScheme, selectFlight, replayFlight, stopReplay, altitudeProfile,
    highlight: (id, on) => hoverFlight(id, on),
    getMap: () => map,
    getJSON,
  };
})();

document.addEventListener("DOMContentLoaded", FlightMap.init);
