/* Visualize view controller: loads all cached flights, builds the flight list,
 * wires hover/click selection, color-scheme toggle, and plane-icon replay. */
const Visualize = (function () {
  let loaded = false;
  let data = null; // /api/flights response
  let items = []; // [{id, feature, count, props, sortKey}]
  let selectedId = null;
  let scheme = "route";
  let speed = 1;
  let fAirline = "";
  let fYear = "";
  let airlines = {}; // ICAO -> {name, iata, logo}

  const airlineName = (c) => (airlines[c] && airlines[c].name) || c;
  const airlineLogo = (c) => (airlines[c] && airlines[c].logo) || "";
  let replaying = false;
  let paused = false;
  let replayCtl = null;

  const $ = (id) => document.getElementById(id);

  // Normalize any source date to ISO YYYY-MM-DD. Data is ISO now, but older
  // exports used "M/D/YY"; accept both so display and filtering stay consistent.
  function isoDate(s) {
    s = (s || "").trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) {
      const y = m[3].length === 2 ? "20" + m[3] : m[3];
      return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    }
    return s;
  }

  function buildItems() {
    items = data.flights.map((f) => {
      const p = f.properties;
      const key = [p.from, p.diverted_to || p.to].sort().join("|");
      const date = isoDate(p.date);
      return {
        id: [date, p.flight, p.tail_number].join("_"),
        feature: f,
        count: data.routes[key] || 1,
        props: p,
        date,
        year: Number(date.slice(0, 4)),
        // Full takeoff timestamp when available so same-day flights order by time.
        sortKey: p.takeoff ? Date.parse(p.takeoff) : Date.parse(date),
      };
    });
    items.sort((a, b) => b.sortKey - a.sortKey); // reverse chronological
  }

  function getVisible() {
    return items.filter(
      (it) => (!fAirline || it.props.airline === fAirline) && (!fYear || it.year === Number(fYear))
    );
  }

  function populateFilters() {
    const airlinesList = [...new Set(items.map((it) => it.props.airline))].filter(Boolean).sort();
    const years = [...new Set(items.map((it) => it.year))].sort((a, b) => b - a);
    // Customizable <select> (appearance: base-select): the leading <button> with
    // <selectedcontent> mirrors the chosen option, and options may hold a logo.
    // Browsers without support drop the button and the <img>/<span> tags and show
    // a plain text dropdown, so each option's text must read fine on its own.
    const SEL_BTN = "<button><selectedcontent></selectedcontent></button>";
    const opt = (value, label, logo) =>
      `<option value="${value}">` +
      (logo ? `<img class="opt-logo" src="${logo}" alt="" width="16" height="16">` : "") +
      `<span class="opt-name">${label}</span></option>`;
    $("filter-airline").innerHTML =
      SEL_BTN + opt("", "All airlines") + airlinesList.map((a) => opt(a, airlineName(a), airlineLogo(a))).join("");
    $("filter-year").innerHTML = SEL_BTN + opt("", "All years") + years.map((y) => opt(y, y)).join("");
  }

  function applyFilter() {
    const vis = getVisible();
    if (selectedId && !vis.some((it) => it.id === selectedId)) {
      selectedId = null;
      stopReplay();
    }
    renderList();
    render();
  }

  function renderList() {
    const list = $("flight-list");
    list.innerHTML = "";
    const vis = getVisible();
    vis.forEach((it) => {
      // A real <button> inside a list item: focusable, Enter/Space selects, and
      // assistive tech gets the row count from the <ul>.
      const li = document.createElement("li");
      const row = document.createElement("button");
      row.type = "button";
      row.className = "fl-row";
      row.dataset.id = it.id;
      if (it.id === selectedId) { row.classList.add("selected"); row.setAttribute("aria-current", "true"); }
      const logo = airlineLogo(it.props.airline);
      const logoHtml = logo
        ? `<img class="fl-logo" src="${logo}" alt="" width="16" height="16" loading="lazy" title="${airlineName(it.props.airline)}">`
        : `<span class="fl-logo ph"></span>`;
      const dest = it.props.diverted_to || it.props.to;
      row.innerHTML =
        logoHtml +
        `<span class="fl-date">${it.date}</span>` +
        `<span class="fl-num">${it.props.flight}</span>` +
        `<span class="fl-route" aria-label="${it.props.from} to ${dest}">${it.props.from}→${dest}</span>`;
      row.addEventListener("click", () => select(it.id, false));
      // Hover and keyboard focus both highlight the track on the map.
      ["mouseenter", "focus"].forEach((ev) => row.addEventListener(ev, () => FlightMap.highlight(it.id, true)));
      ["mouseleave", "blur"].forEach((ev) => row.addEventListener(ev, () => FlightMap.highlight(it.id, false)));
      li.appendChild(row);
      list.appendChild(li);
    });
    const total = items.length;
    $("flight-count").textContent = vis.length === total ? `(${total})` : `(${vis.length}/${total})`;
  }

  function select(id, fromMap) {
    if (replaying) stopReplay();
    selectedId = id;
    FlightMap.selectFlight(id);
    document.querySelectorAll(".fl-row").forEach((r) => {
      const on = r.dataset.id === id;
      r.classList.toggle("selected", on);
      if (on) r.setAttribute("aria-current", "true");
      else r.removeAttribute("aria-current");
    });
    if (fromMap) {
      // ids have no quotes, so a quoted attribute selector is safe.
      const row = document.querySelector(`.fl-row[data-id="${id}"]`);
      if (row) row.scrollIntoView({ block: "nearest" });
    }
    replayIdleLabel();
  }

  function render() {
    FlightMap.setRoutes(data.routes, data.route_max);
    FlightMap.showFlights(getVisible(), data.airports, {
      colorBy: scheme,
      onSelect: (id) => select(id, true),
    });
    if (selectedId) FlightMap.selectFlight(selectedId);
    replayIdleLabel();
  }

  // Idle state of the left "Replay" button.
  function replayIdleLabel() {
    if (selectedId) {
      $("replay-btn").disabled = false;
      $("replay-btn").innerHTML = "▶ Replay selected";
    } else {
      $("replay-btn").disabled = true;
      $("replay-btn").innerHTML = "Select a flight to replay";
    }
  }

  // --- bottom replay player ---
  let t0 = 0, t1 = 0; // selected flight takeoff/landing (ms)
  const pad = (n) => String(n).padStart(2, "0");
  // Flight time (elapsed duration), not wall-clock — avoids cross-timezone confusion.
  const fmtDur = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000));
    const h = Math.floor(m / 60);
    return h ? h + "h " + pad(m % 60) + "m" : m + "m";
  };

  function updateProgress(frac) {
    const seek = $("rp-seek");
    const cur = t1 > t0 ? fmtDur(frac * (t1 - t0)) : "--";
    // Setting .value from script fires no "input" event, so this can't loop.
    seek.value = Math.round(frac * 1000);
    seek.style.setProperty("--slider-progress", (frac * 100).toFixed(1) + "%"); // filled part (WebKit)
    seek.setAttribute("aria-valuetext", cur);
    $("rp-cur").textContent = cur;
    drawChart(frac);
  }
  // Single place that keeps the play/pause button's glyph and name in sync.
  function setPaused(on) {
    paused = on;
    const btn = $("rp-play");
    btn.textContent = on ? "▶" : "⏸";
    btn.setAttribute("aria-label", on ? "Play" : "Pause");
    btn.title = on ? "Play" : "Pause";
  }
  function onReplayEnd() { setPaused(true); }

  // --- altitude-vs-progress line chart (top of the player) ---
  let chartProfile = null;
  const fmtFt = (ft) => Math.round(ft).toLocaleString() + " ft";

  function altAt(frac) {
    const { x, alt } = chartProfile;
    if (frac <= 0) return alt[0];
    if (frac >= 1) return alt[alt.length - 1];
    let i = 1;
    while (i < x.length && x[i] < frac) i++;
    const t = (frac - x[i - 1]) / ((x[i] - x[i - 1]) || 1);
    return alt[i - 1] + (alt[i] - alt[i - 1]) * t;
  }

  function drawChart(frac) {
    const cv = $("rp-chart");
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!chartProfile) return;

    const padL = 4, padR = 4, padT = 14, padB = 4;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const peak = Math.max(1000, ...chartProfile.alt);
    const maxAlt = Math.ceil(peak / 10000) * 10000; // nice round ceiling for ticks
    const X = (t) => padL + t * plotW;
    const Y = (a) => padT + plotH - (a / maxAlt) * plotH;

    // Horizontal grid + altitude labels every 10k ft.
    ctx.font = "10px ui-monospace, monospace";
    ctx.textBaseline = "bottom";
    for (let a = 0; a <= maxAlt; a += 10000) {
      const y = Y(a);
      ctx.strokeStyle = "rgba(125, 211, 252, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      if (a > 0) {
        ctx.fillStyle = "rgba(148, 163, 184, 0.7)";
        ctx.fillText(a / 1000 + "k", padL + 2, y - 1);
      }
    }

    // Altitude profile: filled area + bright line.
    ctx.beginPath();
    chartProfile.x.forEach((t, i) => {
      const px = X(t), py = Y(chartProfile.alt[i]);
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.lineTo(X(1), Y(0));
    ctx.lineTo(X(0), Y(0));
    ctx.closePath();
    ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
    ctx.fill();

    ctx.beginPath();
    chartProfile.x.forEach((t, i) => {
      const px = X(t), py = Y(chartProfile.alt[i]);
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.stroke();

    // Cursor at the current progress + a dot on the curve and an altitude readout.
    const cx = X(Math.max(0, Math.min(1, frac)));
    const cy = Y(altAt(frac));
    ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, padT);
    ctx.lineTo(cx, padT + plotH);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();

    const label = fmtFt(altAt(frac));
    ctx.font = "11px ui-monospace, monospace";
    ctx.textBaseline = "top";
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = "#7dd3fc";
    ctx.textAlign = "left";
    ctx.fillText(label, Math.min(cx + 4, padL + plotW - tw), 1);
  }

  function startReplay() {
    if (!selectedId) return;
    const fl = items.find((it) => it.id === selectedId);
    if (!fl) return;
    const p = fl.props;
    t0 = p.takeoff ? Date.parse(p.takeoff) : 0;
    t1 = p.landing ? Date.parse(p.landing) : 0;
    $("rp-start").textContent = "0m";
    $("rp-end").textContent = t1 > t0 ? fmtDur(t1 - t0) : "--";
    setPaused(false);
    chartProfile = FlightMap.altitudeProfile(fl.feature);
    $("replay-player").classList.remove("hidden");
    updateProgress(0); // after un-hiding so the canvas has a measurable width
    replayCtl = FlightMap.replayFlight(fl.feature, { speed, onTick: updateProgress, onEnd: onReplayEnd });
    if (!replayCtl) { $("replay-player").classList.add("hidden"); return; }
    replaying = true;
  }
  function onReplayClick() { if (selectedId && !replaying) startReplay(); }

  function togglePlay() {
    if (!replayCtl) return;
    setPaused(!paused);
    if (paused) replayCtl.pause();
    else replayCtl.resume();
  }
  function stopReplay() {
    FlightMap.stopReplay();
    replaying = false;
    paused = false;
    replayCtl = null;
    chartProfile = null;
    $("replay-player").classList.add("hidden");
    replayIdleLabel();
  }

  // Scrubber is a native range input, so mouse, touch and arrow keys all seek.
  function onSeekInput(e) {
    if (!replayCtl) return;
    const frac = Number(e.target.value) / 1000;
    replayCtl.seek(frac); // seeking pauses the replay
    setPaused(true);
    updateProgress(frac);
  }

  // Mark one button of a segmented group as the pressed one (visual + ARIA).
  function setSeg(groupId, active) {
    $(groupId).querySelectorAll(".seg-btn").forEach((x) => {
      x.classList.toggle("active", x === active);
      x.setAttribute("aria-pressed", x === active ? "true" : "false");
    });
  }

  function wireControls() {
    $("color-toggle").querySelectorAll(".seg-btn").forEach((b) =>
      b.addEventListener("click", () => {
        scheme = b.dataset.scheme;
        setSeg("color-toggle", b);
        $("alt-legend").classList.toggle("hidden", scheme !== "altitude");
        FlightMap.setColorScheme(scheme);
        if (selectedId) FlightMap.selectFlight(selectedId);
        stopReplay();
      })
    );
    $("rp-speed").querySelectorAll(".seg-btn").forEach((b) =>
      b.addEventListener("click", () => {
        speed = Number(b.dataset.speed);
        setSeg("rp-speed", b);
        if (replayCtl) replayCtl.setSpeed(speed);
      })
    );
    $("replay-btn").addEventListener("click", onReplayClick);
    $("rp-play").addEventListener("click", togglePlay);
    $("rp-close").addEventListener("click", stopReplay);
    $("rp-seek").addEventListener("input", onSeekInput);
    $("filter-airline").addEventListener("change", (e) => { fAirline = e.target.value; applyFilter(); });
    $("filter-year").addEventListener("change", (e) => { fYear = e.target.value; applyFilter(); });
  }

  let wired = false;
  function activate() {
    if (!wired) { wireControls(); wired = true; }
    if (!loaded) {
      $("flight-list").innerHTML = '<li class="fl-msg">Loading…</li>';
      // Live backend if present; otherwise the static export (no-backend deploy).
      const loadFlights = fetch("/api/flights")
        .then((r) => { if (!r.ok) throw new Error("no api"); return r.json(); })
        .catch(() => fetch("data/flights.json").then((r) => r.json()));
      Promise.all([
        loadFlights,
        fetch("data/airlines.json").then((r) => r.json()).catch(() => ({})),
      ])
        .then(([d, al]) => {
          data = d;
          airlines = al || {};
          loaded = true;
          buildItems();
          populateFilters();
          renderList();
          render();
        })
        .catch(() => {
          $("flight-list").innerHTML = '<li class="fl-msg">Failed to load flights.</li>';
        });
    } else {
      render(); // re-draw (the shared map may have been used by Fetch)
    }
  }

  function deactivate() {
    stopReplay();
  }

  return { activate, deactivate };
})();
