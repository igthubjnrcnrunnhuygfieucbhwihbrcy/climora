/* ClimoraWeather — Federatie v1: het collectieve brein.
 * Hoe meer apparaten meedoen, hoe slimmer én sneller CAELIA wordt:
 *  - SLIMMER: elke getrainde browser doneert geanonimiseerde, gemiddelde
 *    netwerkgewichten per klimaatcel (0,5° grid — geen namen, geen exacte
 *    locatie, geen PII). Donaties worden samengevoegd in
 *    data/collective-brain.json en komen via een warm start bij iedereen
 *    terug: het netwerk begint dan al met kennis van andere apparaten.
 *  - SNELLER: met een collectieve warm start traint CAELIA in 8 epochs
 *    i.p.v. 25 (korte verfijning i.p.v. leren vanaf nul).
 * Privacy: alleen {W,B}-gewichten + sessieteller; doneren is opt-in.
 * Donaties gaan naar een eigen Cloudflare Worker (KV-namespace, lopend
 * gemiddelde server-side, geen IP-opslag in eigen code) en de snapshot kan
 * óók als bestand ge-exporteerd worden voor een PR in
 * data/collective-brain.json (terugval + handmatige route). */
(function () {
  "use strict";

  const OPTIN_KEY = "climora_federate_optin";
  const DONATE_KEY = cell => `caelia_donation_${cell}`;
  const CACHE_KEY = "caelia_collective_cache";
  const SNAPSHOT_URL = "data/collective-brain.json";
  /* Eigen Cloudflare Worker voor het collectieve brein (opt-in):
     snapshot lezen + donaties direct naartoe. data/collective-brain.json
     blijft als terugval bestaan voor als de worker onbereikbaar is. */
  const WORKER_URL = "https://climora-api.boertjesgijs.workers.dev";

  function cellOf(lat, lon) {
    /* 0,5° klimaatcel: deelt locatie af tot grof raster (geen exacte plek) */
    const c = (v) => Math.round(v * 2) / 2;
    return `${c(lat).toFixed(1)}_${c(lon).toFixed(1)}`;
  }

  function optIn() { try { return localStorage.getItem(OPTIN_KEY) === "1"; } catch { return false; } }
  function setOptIn(on) { try { localStorage.setItem(OPTIN_KEY, on ? "1" : "0"); } catch { /* negeer */ } }

  /** Doneer gemiddelde gewichten voor deze cel (alleen bij opt-in). */
  function donate(lat, lon, net, sessions, brainVersion) {
    if (!optIn() || !net || !net.W) return false;
    const cell = cellOf(lat, lon);
    let cur = null;
    try { cur = JSON.parse(localStorage.getItem(DONATE_KEY(cell))); } catch { cur = null; }
    /* Andere breinversie? Dan is het oude gemiddelde niet vergelijkbaar —
       opnieuw beginnen i.p.v. verouderde gewichten blijven mengen. */
    if (cur && cur.brainVersion && brainVersion && cur.brainVersion !== brainVersion) cur = null;
    const n = (cur && cur.count) || 0;
    /* lopend gemiddelde van gewichten (w0 = eerste donatie) */
    const merged = { W: [], B: [], count: n + 1, sessions: ((cur && cur.sessions) || 0) + (sessions || 1),
      brainVersion: brainVersion || (cur && cur.brainVersion) || null };
    for (let l = 0; l < net.W.length; l++) {
      merged.W.push(net.W[l].map((row, i) => row.map((w, j) => ((cur && cur.W[l][i][j] || 0) * n + w) / (n + 1))));
      merged.B.push(net.B[l].map((b, i) => ((cur && cur.B[l][i] || 0) * n + b) / (n + 1)));
    }
    try { localStorage.setItem(DONATE_KEY(cell), JSON.stringify(merged)); } catch { return false; }
    /* Fire-and-forget donatie naar de worker (alleen breinversie v11, die de
       server accepteert). Fouten zijn hier bewust onzichtbaar: doneren mag
       nooit de app verstoren. */
    if (merged.brainVersion === "v11") {
      try {
        fetch(`${WORKER_URL}/brain/donate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cell, W: merged.W, B: merged.B, count: 1, sessions: merged.sessions, brainVersion: "v11" }),
          keepalive: true,
          signal: AbortSignal.timeout(8000),
        }).catch(() => { /* negeer */ });
      } catch { /* negeer */ }
    }
    return true;
  }

  /** Haal de collectieve snapshot op (één keer per sessie, offline-safe). */
  let fetched = false;
  async function fetchSnapshot() {
    if (fetched) return cached();
    fetched = true;
    /* 1) Eigen worker; 2) statische snapshot; 3) localStorage-cache. */
    try {
      const r = await fetch(`${WORKER_URL}/brain/snapshot`, { cache: "no-cache", signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const data = await r.json();
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* vol */ }
        return data;
      }
    } catch { /* worker onbereikbaar: statische snapshot proberen */ }
    try {
      const r = await fetch(SNAPSHOT_URL, { cache: "no-cache" });
      if (r.ok) {
        const data = await r.json();
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* vol */ }
        return data;
      }
    } catch { /* offline of bestand ontbreekt: cache gebruiken */ }
    return cached();
  }

  function cached() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || { cells: {} }; } catch { return { cells: {} }; }
  }

  /** Collectieve warm start voor deze locatie (of null). */
  function warmFor(lat, lon) {
    const cell = cellOf(lat, lon);
    const snap = cached();
    const e = snap && snap.cells && snap.cells[cell];
    if (e && e.W && e.B && (e.devices || 1) > 0) return { ...e, cell };
    return null;
  }

  /** Exporteer de eigen donatie als breincodedocument — bedoeld voor een PR
   *  naar data/collective-brain.json (eerst nakijken, nooit auto-push). */
  function exportBrainFile(lat, lon) {
    const cell = cellOf(lat, lon);
    let don = null;
    try { don = JSON.parse(localStorage.getItem(DONATE_KEY(cell))); } catch { don = null; }
    if (!don) return null;
    return { cell, entry: { W: don.W, B: don.B, sessions: don.sessions, devices: don.count, brainVersion: don.brainVersion || null, updated: new Date().toISOString() } };
  }

  function downloadBrainFile(lat, lon) {
    const doc = exportBrainFile(lat, lon);
    if (!doc) return false;
    const blob = new Blob([JSON.stringify({ cells: { [doc.cell]: doc.entry } }, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `collectieve-breincel-${doc.cell}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return true;
  }

  function stats() {
    const snap = cached();
    const cells = snap && snap.cells ? Object.keys(snap.cells).length : 0;
    let donations = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("caelia_donation_")) {
          const v = JSON.parse(localStorage.getItem(k));
          donations += (v && v.count) || 0;
        }
      }
    } catch { /* negeer */ }
    return { optIn: optIn(), cells, donations };
  }

  window.ClimoraFederate = { cellOf, donate, warmFor, fetchSnapshot, exportBrainFile, downloadBrainFile, stats, optIn, setOptIn };
})();
