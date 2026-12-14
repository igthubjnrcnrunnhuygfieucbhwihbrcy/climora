/* ClimoraWeather — CAELIA Web Worker.
   De volledige breintraining (neuraal netwerk + boosting + RNN + AnEn-matching)
   draait hier off-thread, zodat de UI tijdens het trainen vloeiend blijft —
   vooral op mobiel. CSP staat worker-src 'self' toe.

   Terugvalcontract: main.js gebruikt deze worker ALLEEN als
   typeof Worker !== "undefined"; bij een worker-fout of -timeout valt de
   UI-thread terug op de directe aanroep. De wiskunde in neuralnet.js /
   caelia.js blijft DOM-vrij, dus check-local.sh en de Node-tests draaien
   ongewijzigd de directe route.

   Shims: de modules hangen op `window` — in een worker is self de global
   scope. localStorage bestaat niet in een worker; de mini-shim hieronder
   krijgt de bestaande brein-gewichten als seed mee uit de UI-thread en
   stuurt na de training alles terug, zodat warm start, sessie-metadata en
   kennis-gedachten gewoon blijven bewaard. */
"use strict";

self.window = self;

const SHIM_STORE = Object.create(null);

self.localStorage = {
  getItem: k => (k in SHIM_STORE ? SHIM_STORE[k] : null),
  setItem: (k, v) => { SHIM_STORE[k] = String(v); },
  removeItem: k => { delete SHIM_STORE[k]; },
  key: i => Object.keys(SHIM_STORE)[i] || null,
  get length() { return Object.keys(SHIM_STORE).length; },
};

importScripts("neuralnet.js", "caelia-knowledge.js", "caelia.js");

const RUN_TIMEOUT_MS = 120000;

self.onmessage = (ev) => {
  const data = ev.data || {};
  if (data.type !== "train" || !data.payload) return;
  if (data.storage) for (const k of Object.keys(data.storage)) SHIM_STORE[k] = data.storage[k];

  const timer = setTimeout(() => {
    self.postMessage({ type: "error", message: "worker timeout" });
    self.close();
  }, RUN_TIMEOUT_MS);

  try {
    self.ClimoraCaelia.startCaeliaBrain(data.payload, (progress) => {
      if (!progress || !progress.phase) return;
      if (progress.phase === "ready" || progress.phase === "unavailable") {
        clearTimeout(timer);
        self.postMessage({ type: "done", ev: progress, storage: SHIM_STORE });
        self.close();
      } else {
        self.postMessage({ type: "progress", phase: progress.phase, progress: progress.progress, message: progress.message || null });
      }
    });
  } catch (err) {
    clearTimeout(timer);
    self.postMessage({ type: "error", message: String((err && err.message) || err) });
  }
};
