/* ClimoraWeather — Live regenradar: Leaflet + RainViewer-tegels.
   Meerdere instanties: init(lat, lon, elementId, zoom).
   Volledige kaart ("radar-map") krijgt automatisch play/pause + tijdschuif. */
(function () {
  "use strict";

  const instances = new Map(); /* elementId -> { map, radarLayer, timer, frames, data, idx, playing } */

  /* Leaflet (css + js) pas laden wanneer een radar echt nodig is:
     scheelt ~150 KB parse/eval bij elke start die alleen "Vandaag" bekijkt. */
  let leafletPromise = null;
  function loadLeaflet() {
    if (typeof L !== "undefined") return Promise.resolve();
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      css.integrity = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";
      css.crossOrigin = "anonymous";
      document.head.appendChild(css);
      const s = document.createElement("script");
      s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      s.integrity = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";
      s.crossOrigin = "anonymous";
      s.onload = () => resolve();
      s.onerror = () => { leafletPromise = null; reject(new Error("Leaflet kon niet laden")); };
      document.head.appendChild(s);
    });
    return leafletPromise;
  }

  async function init(lat, lon, elementId, zoom) {
    const el = document.getElementById(elementId || "radar-map");
    if (!el) return;
    try { await loadLeaflet(); } catch { return; }
    if (typeof L === "undefined") return;

    destroy(elementId);

    const mini = elementId === "radar-mini";
    const map = L.map(el, {
      zoomControl: !mini,
      attributionControl: !mini,
      dragging: !mini,
      scrollWheelZoom: false,
      doubleClickZoom: !mini,
      /* Radartegels (RainViewer) bestaan alleen tot zoom 7; OSM tot 15.
         De kaart mag tot 15 inzoomen — de radar schaalt daarboven netjes op. */
      minZoom: 3,
      maxZoom: 15,
    }).setView([lat, lon], Math.min(zoom || 7, 7));

    const inst = { map, radarLayer: null, timer: null, frames: [], data: null, idx: 0, playing: false };
    instances.set(elementId, inst);

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      className: "osm-tiles",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);

    L.circleMarker([lat, lon], {
      radius: 6, color: "#2563eb", fillColor: "#2563eb", fillOpacity: 0.9,
    }).addTo(map);

    if (!mini) wireControls(elementId);

    try {
      const data = await window.ClimoraAPI.fetchRadarFrames();
      if (instances.get(elementId) !== inst) return;
      inst.data = data;
      inst.frames = (data.frames || []).filter(f => f.time >= Date.now() / 1000 - 3600);
      if (!inst.frames.length) return;

      let idx = inst.frames.findIndex(f => f.time >= Date.now() / 1000 - 600);
      if (idx < 0) idx = inst.frames.length - 1;
      inst.idx = idx;
      setupSlider(elementId);
      showFrame(inst, elementId);
      /* Beide kaarten lopen automatisch door; de mini-radar niet in de
         stille modus (geen beweging als de gebruiker rust vraagt). */
      if (!mini || !document.body.classList.contains("no-anim")) play(elementId, true);
    } catch {
      /* radar niet beschikbaar — kaart blijft werken */
    }
  }

  function wireControls(elementId) {
    const btn = document.getElementById("radar-play");
    const slider = document.getElementById("radar-slider");
    if (btn) {
      btn.onclick = () => {
        const inst = instances.get(elementId);
        if (!inst) return;
        play(elementId, !inst.playing);
      };
    }
    if (slider) {
      /* De schuif werkt op FRAME-INDEXEN (min/max staan daar ook op via
         setupSlider) — niet op procenten. Eerder werd de indexwaarde nog
         door 100 gedeeld, waardoor elke schuifpositie op frame 0 of 1
         uitkwam en de radar bij alle tijden hetzelfde beeld toonde. */
      slider.oninput = () => {
        const inst = instances.get(elementId);
        if (!inst || !inst.frames.length) return;
        play(elementId, false);
        const n = inst.frames.length - 1;
        inst.idx = Math.max(0, Math.min(n, Math.round(Number(slider.value))));
        showFrame(inst, elementId);
      };
    }
  }

  function setupSlider(elementId) {
    if (elementId === "radar-mini") return;
    const slider = document.getElementById("radar-slider");
    const inst = instances.get(elementId);
    if (slider && inst && inst.frames.length) {
      slider.max = String(inst.frames.length - 1);
      slider.value = String(inst.idx);
    }
  }

  function play(elementId, on) {
    const inst = instances.get(elementId);
    if (!inst) return;
    inst.playing = on;
    const btn = elementId !== "radar-mini" ? document.getElementById("radar-play") : null;
    if (btn) btn.textContent = on ? "⏸" : "▶";
    if (inst.timer) { clearInterval(inst.timer); inst.timer = null; }
    if (on) {
      inst.timer = setInterval(() => {
        if (instances.get(elementId) !== inst) { clearInterval(inst.timer); return; }
        if (document.hidden) return; /* batterij sparen bij verborgen tab */
        if (!inst.frames.length) return;
        inst.idx = (inst.idx + 1) % inst.frames.length;
        const slider = elementId !== "radar-mini" ? document.getElementById("radar-slider") : null;
        if (slider) slider.value = String(inst.idx);
        showFrame(inst, elementId);
      }, 1600);
    }
  }

  function showFrame(inst, elementId) {
    const f = inst.frames[inst.idx];
    if (!f || !inst.map || !inst.data) return;
    const isNowcast = f.kind === "nowcast" || (f.time > Date.now() / 1000);
    const url = `${inst.data.host}${f.path}/256/{z}/{x}/{y}/4/1_1.png`;
    if (inst.radarLayer) inst.map.removeLayer(inst.radarLayer);
    inst.radarLayer = L.tileLayer(url, {
      opacity: isNowcast ? 0.55 : 0.8,
      /* RainViewer serveert gratis tegels tot zoom 7; daarboven geeft het server
         een plaat met "Zoom Level Not Supported" (HTTP 200, dus niet als fout te
         zien). maxNativeZoom: 7 laat Leaflet de tegels boven 7 opschalen. */
      maxNativeZoom: 7,
      maxZoom: 15,
      attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>',
    }).addTo(inst.map);
    const el = elementId !== "radar-mini" ? document.getElementById("radar-time") : null;
    if (el) {
      const t = new Date(f.time * 1000);
      el.textContent = (f.time > Date.now() / 1000 ? "Verwacht: " : "Radar: ") +
        t.toLocaleTimeString(window.ClimoraI18N.locale(), { hour: "2-digit", minute: "2-digit" });
    }
  }

  function destroy(elementId) {
    const inst = instances.get(elementId);
    if (!inst) return;
    if (inst.timer) clearInterval(inst.timer);
    try { inst.map.remove(); } catch { /* al verwijderd */ }
    instances.delete(elementId);
  }

  window.ClimoraRadar = { init, destroy };
})();
