/* Climora — regressietests voor de startkalibratie (js/calibration-seed.js)
 * en de Captain-fallback: zonder eigen verificaties rekent de Captain vanuit
 * geaggregeerde historie in plaats van bij nul. Eigen verificaties gaan altijd
 * voor. Uitvoeren: node tests/test-calibration.js
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

const storage = new Map();
const context = vm.createContext({
  console,
  localStorage: {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  },
});
context.window = context;
vm.runInContext(read("js/calibration-seed.js"), context);
vm.runInContext(read("js/captain.js"), context);

const C = context.ClimoraCaptain;
const seed = context.ClimoraCalibrationSeed;
let passed = 0;
function check(label, fn) { fn(); passed++; console.log("OK  " + label); }

check("startkalibratie dekt alle actieve modellen", () => {
  for (const id of Object.keys(C.DEFAULT_WEIGHTS)) assert.ok(seed.models[id], id + " ontbreekt in seed");
  assert.ok(seed.ensemble["1-3"] && seed.ensemble["4-7"] && seed.ensemble["8-16"]);
});

check("getBias valt terug op startkalibratie zonder eigen verificaties", () => {
  const e = seed.models.ecmwf_ifs025["4-7"].tmax;
  const expected = e.bias * (e.n / (e.n + 3));
  const got = C.getBias("ecmwf_ifs025", 5, "tmax");
  assert.ok(Math.abs(got - expected) < 1e-9, `verwacht ${expected}, kreeg ${got}`);
});

check("onbekend model geeft nul bias", () => {
  assert.equal(C.getBias("onbekend_model", 5, "tmax"), 0);
});

check("eigen verificaties gaan voor op de startkalibratie", () => {
  storage.set("climora_captainmemory", JSON.stringify({ "ecmwf_ifs025|tmax|4-7": { n: 10, sumErr: 20 } }));
  const got = C.getBias("ecmwf_ifs025", 5, "tmax");
  const expected = (20 / 10) * (10 / 13);
  assert.ok(Math.abs(got - expected) < 1e-9, `verwacht ${expected}, kreeg ${got}`);
  storage.set("climora_captainmemory", "{}");
});

check("ensemble-band groeit met de horizon en stopt bij dag 16", () => {
  const b1 = C.getEnsembleBand(2);
  const b2 = C.getEnsembleBand(10);
  assert.ok(b1 && b2, "banden ontbreken");
  assert.ok(b1.p10 <= b1.p90 && b2.p10 <= b2.p90);
  assert.ok((b2.p90 - b2.p10) > (b1.p90 - b1.p10), "band moet met de horizon groeien");
  assert.equal(C.getEnsembleBand(20), null);
});

console.log(`\n${passed} kalibratie-tests geslaagd`);
