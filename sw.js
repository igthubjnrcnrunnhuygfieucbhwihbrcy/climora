/* ClimoraWeather — Service Worker: network-first met cache-terugval.
   De app blijft werken bij een kapotte/afwezige verbinding; updates worden
   altijd eerst geprobeerd (er komt dus nooit oude code binnen als er net is
   gepusht). Versie ophogen bij wijzigingen in de shell-bestanden. */
"use strict";

const CACHE = "climora-shell-v20270103geo1";

const SHELL = [
  "./",
  "./index.html",
  "./privacy.html",
  "./voorwaarden.html",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/icon-maskable.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/scenes/clear.jpg",
  "./assets/scenes/partly.jpg",
  "./assets/scenes/cloudy.jpg",
  "./assets/scenes/fog.jpg",
  "./assets/scenes/drizzle.jpg",
  "./assets/scenes/rain.jpg",
  "./assets/scenes/storm.jpg",
  "./assets/scenes/snow.jpg",
  "./css/climora.css",
  "./css/modern-2027.css",
  "./css/style.css",
  "./css/ui-refresh.css",
  "./css/theme.css",
  "./css/polish.css",
  "./css/dashboard-v6.css",
  "./css/glass-v5.css",
  "./js/climora-utils.js",
  "./js/i18n.js",
  "./js/icons.js",
  "./js/api.js",
  "./js/neuralnet.js",
  "./js/caelia-knowledge.js",
  "./js/caelia-worker.js",
  "./js/federate.js",
  "./js/calibration-seed.js",
  "./js/captain.js",
  "./js/caelia.js",
  "./js/chart.js",
  "./js/radar.js",
  "./js/weather-fx.js",
  "./js/main.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) =>
      Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "reload" }))))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* CDN's/tiles/API's: browser-regie */

  /* Network-first: vers wint altijd; cache is de terugval (offline/ storing). */
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") {
          const idx = await caches.match("./index.html");
          if (idx) return idx;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});
