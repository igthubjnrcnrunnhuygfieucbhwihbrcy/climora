/* ClimoraWeather — CAELIA-kwaliteitspoort: GEDRAGstest.
 * Bewijst (i.t.t. de oude bron-tekstcontroles) dat de poort écht werkt:
 *  1. Op een archief mét leerbaar signaal traint het brein en haalt de
 *     poort het van de klimaatbaseline (validationC < baselineC).
 *  2. Op een archief van pure ruis weigert de poort het brein
 *     (passed === false) én levert CAELIA tóch gewoon 24 bruikbare dagen —
 *     een mislukte training mag de app nooit breken.
 *  3. De rapportcijfers zijn intern consistent (brainVersion, anen-velden).
 * Gebruik: node tests/test-caelia-gate.js
 */
"use strict";

const fs = require("fs");

global.window = global;
global.localStorage = {
  _s: {},
  getItem(k) { return this._s[k] ?? null; },
  setItem(k, v) { this._s[k] = String(v); },
};

eval(fs.readFileSync("js/neuralnet.js", "utf8"));
eval(fs.readFileSync("js/caelia-knowledge.js", "utf8"));
eval(fs.readFileSync("js/caelia.js", "utf8"));

function makeArchive(days, fn) {
  const arch = { time: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_sum: [] };
  const start = Date.now() - days * 86400000;
  for (let i = 0; i < days; i++) {
    const d = new Date(start + i * 86400000);
    arch.time.push(d.toISOString().slice(0, 10));
    arch.temperature_2m_max.push(fn.tmax(i));
    arch.temperature_2m_min.push(fn.tmin(i));
    arch.precipitation_sum.push(fn.precip(i));
  }
  return arch;
}

function makeW16() {
  const w16 = [];
  for (let i = 1; i <= 16; i++) {
    const d = new Date(Date.now() + i * 86400000);
    w16.push({ date: d.toISOString().slice(0, 10), tmax: 15, tmin: 7, tmaxP10: 13, tmaxP90: 17,
               precip: 1, precipProb: 40, wind: 5, windDir: 230, code: 2, pressure: 1012 });
  }
  return w16;
}

function train(archive) {
  const profile = window.ClimoraCaelia.buildClimateProfile(archive);
  const ext = window.ClimoraCaelia.extendTo40(makeW16(), profile, archive, false);
  return new Promise(resolve => {
    window.ClimoraCaelia.startCaeliaBrain({ lat: 52.1, lon: 5.1, daily: makeW16(), extended: ext.days, archive },
      e => { if (e.phase === "ready" || e.phase === "unavailable") resolve(e); });
  }).then(ev => ({ ev, extDays: ext.days.length }));
}

/* Deterministische pseudo-ruis (LCG) — de test mag nooit flikkeren. */
function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (1664525 * s + 1013904223) >>> 0) / 4294967296;
}

(async () => {
  /* Scenario 1: seizoenscyclus + vast herhalend signaal → poort moet halen. */
  const leerbaar = makeArchive(4 * 365, {
    tmax: i => 14 + Math.sin(i / 365 * 2 * Math.PI) * 10 + (i % 7 === 0 ? 2.5 : 0),
    tmin: i => 6 + Math.sin(i / 365 * 2 * Math.PI) * 8,
    precip: i => (i % 3 === 0 ? 2.5 : 0),
  });
  const go = await train(leerbaar);
  const g = go.ev.report && go.ev.report.qualityGate;
  if (!g) throw new Error("s1: kwaliteitspoort ontbreekt in het rapport");
  if (!g.passed) throw new Error("s1: poort gemist op leerbaar signaal (AI " + g.validationC + " vs klimaat " + g.baselineC + ")");
  if (!(g.validationC < g.baselineC)) throw new Error("s1: AI niet beter dan klimaat terwijl poort sloeg");
  if (go.ev.report.brainVersion !== "v11") throw new Error("s1: onverwachte breinversie " + go.ev.report.brainVersion);
  if (go.extDays !== 24) throw new Error("s1: geen 24 verrijkte dagen");
  console.log("OK  leerbaar signaal: poort GEHAALD (" + g.mode + ") — AI " + g.validationC + "\u00b0C vs klimaat " + g.baselineC + "\u00b0C");

  /* Scenario 2: pure ruis → poort moet weigeren, app blijft werken. */
  const rnd = lcg(20261216);
  const ruis = makeArchive(4 * 365, {
    tmax: () => 10 + rnd() * 20,
    tmin: () => 4 + rnd() * 12,
    precip: () => rnd() * 3,
  });
  const ro = await train(ruis);
  const gr = ro.ev.report && ro.ev.report.qualityGate;
  if (!gr) throw new Error("s2: kwaliteitspoort ontbreekt in het rapport");
  if (gr.passed) throw new Error("s2: poort sloeg ten onrechte door op pure ruis (AI " + gr.validationC + " vs klimaat " + gr.baselineC + ")");
  if (ro.extDays !== 24) throw new Error("s2: geweigerd brein mag de 40-daagse pijler niet breken");
  console.log("OK  pure ruis: poort GEWEIGERD (AI " + gr.validationC + "\u00b0C vs klimaat " + gr.baselineC + "\u00b0C) — 40-daagse pijler blijft intact");

  console.log("CAELIA-poort gedragstest: 2/2 scenario's geslaagd.");
})().catch(e => { console.error("FAIL " + e.message); process.exit(1); });
