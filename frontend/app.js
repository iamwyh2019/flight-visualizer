/* Page bootstrap: view (tab) switching and static-deploy detection. */
// Simple tab switching; the map is shared and just resized on show.
function showView(view) {
  document.querySelectorAll(".tab").forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
  document.getElementById("view-fetch").classList.toggle("hidden", view !== "fetch");
  document.getElementById("view-visualize").classList.toggle("hidden", view !== "visualize");
  if (view === "visualize") Visualize.activate();
  else Visualize.deactivate();
  FlightMap.refresh();
}
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    location.hash = btn.dataset.view === "visualize" ? "#visualize" : "";
    showView(btn.dataset.view);
  });
});
// Deep-link: open directly on a view via #visualize.
if (location.hash === "#visualize") showView("visualize");

// Static deploy (no backend): hide the Fetch tab and open the map.
fetch("/api/flights", { method: "HEAD" })
  .then((r) => { if (!r.ok) throw new Error("no backend"); })
  .catch(() => {
    // Static deploy: only the map exists, so hide the whole tab switcher.
    document.querySelector(".tabs").classList.add("hidden");
    showView("visualize");
  });
