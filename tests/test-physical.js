/* Climora — fysische invarianttests voor de CAELIA-lange termijn (dag 17–40).
 * Elke gegenereerde dag moet voldoen aan: tmin <= tmax, neerslag >= 0 en de
 *-onzekerheidsband moet de voorspelde tmax bevatten. Uitvoeren:
 * node tests/test-physical.js
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

global.window = global;
global.localStorage = { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); } };
eval(fs.readFileSync("js/calibration-seed.js", "utf8"));
eval(fs.readFileSync("js/captain.js", "utf8"));
eval(fs.readFileSync("js/caelia.js", "utf8"));

const arch = { time: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_sum: [] };
const start = Date.now() - 3 * 365 * 86400000;
for (let i = 0; i < 3 * 365; i++) {
  const d = new Date(start + i * 86400000);
  arch.time.push(d.toISOString().slice(0, 10));
  arch.temperature_2m_max.push(14 + Math.sin(i / 365 * 2 * Math.PI) * 10 + (i % 7 === 0 ? 1.5 : 0));
  arch.temperature_2m_min.push(6 + Math.sin(i / 365 * 2 * Math.PI) * 8);
  arch.precipitation_sum.push(i % 3 === 0 ? 2.5 : 0);
}
const profile = window.ClimoraCaelia.buildClimateProfile(arch);
const w16 = [];
for (let i = 1; i <= 16; i++) {
  const d = new Date(Date.now() + i * 86400000);
  w16.push({ date: d.toISOString().slice(0, 10), tmax: 15, tmin: 7, tmaxP10: 13, tmaxP90: 17,
             precip: 1, precipProb: 40, wind: 5, windDir: 230, code: 2, pressure: 1012 });
}
const ext = window.ClimoraCaelia.extendTo40(w16, profile, arch, false);
assert.equal(ext.days.length, 24, "CAELIA moet 24 dagen leveren");

let checked = 0;
for (const d of ext.days) {
  assert.ok(d.tmin <= d.tmax, `${d.date}: tmin ${d.tmin} > tmax ${d.tmax}`);
  assert.ok(d.precip >= 0, `${d.date}: negatieve neerslag`);
  assert.ok(d.tmaxP10 <= d.tmax && d.tmax <= d.tmaxP90, `${d.date}: band bevat tmax niet`);
  checked++;
}
console.log(`OK  ${checked} CAELIA-dagen voldoen aan de fysische invarianten (tmin<=tmax, neerslag>=0, band bevat tmax)`);
