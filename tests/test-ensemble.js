/* Climora — ensemble-regressietest: de Open-Meteo-modellijst (api.js) en de
 * Captain-standaardgewichten moeten altijd synchroon lopen, anders klopt het
 * transparantiepaneel niet meer met de réellement gebruikte modellen.
 * Uitvoeren: node tests/test-ensemble.js
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

const context = vm.createContext({
  console,
  localStorage: { getItem: () => null, setItem: () => {} },
});
context.window = context;
vm.runInContext(read("js/api.js"), context);
vm.runInContext(read("js/captain.js"), context);

const models = context.ClimoraAPI.OM_MODELS;
const captain = context.ClimoraCaptain;

let passed = 0;
function check(label, fn) { fn(); passed++; console.log("OK  " + label); }

check("elke model-id is uniek", () => {
  const ids = models.map(m => m.id);
  assert.equal(new Set(ids).size, ids.length);
});

check("standaardgewichten tellen op tot 1", () => {
  const sum = models.reduce((s, m) => s + m.weight, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, "som = " + sum);
});

check("Captain-gewichten komen exact overeen met api.js", () => {
  const w = captain.DEFAULT_WEIGHTS;
  for (const m of models) assert.equal(w[m.id], m.weight, m.id);
});

check("Captain kent een naam voor elk model", () => {
  for (const m of models) assert.ok(captain.MODEL_NAMES[m.id], m.id);
});

check("GEM (Canada) zit in het ensemble", () => {
  assert.ok(models.some(m => m.id === "gem_global"));
});

check("GeoSphere is bekend bij Captain met een eigen naam", () => {
  assert.equal(captain.MODEL_NAMES.geosphere_ensemble, "GeoSphere Austria");
});

check("computeWeights zonder leerdata geeft de defaults", () => {
  const { weights, learned } = captain.computeWeights("test,lok");
  assert.equal(learned, false);
  for (const m of models) assert.equal(weights[m.id], m.weight, m.id);
});

console.log(`\n${passed} ensemble-tests geslaagd`);
