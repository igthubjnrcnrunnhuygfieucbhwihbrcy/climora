"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");

function geoResponse(timestamps, values) {
  const parameters = {};
  for (const [name, data] of Object.entries(values)) parameters[name] = { data };
  return {
    reference_time: "2027-01-01T15:00+00:00",
    timestamps,
    features: [{ properties: { parameters } }],
  };
}

const dailyResponse = geoResponse(
  ["2027-01-01T22:00+00:00", "2027-01-01T23:00+00:00", "2027-01-02T00:00+00:00", "2027-01-02T12:00+00:00"],
  {
    "2t_p50": [5, 7, 3, 9],
    "2t_p10": [4, 6, 2, 8],
    "2t_p90": [6, 8, 4, 10],
    "tp_p50": [0.2, 0.3, 0, 1.5],
    "tp_p10": [0.1, 0.2, 0, 1],
    "tp_p90": [0.4, 0.5, 0, 2],
    "sf_p50": [0, 0, 0, 0],
    "10u_p50": [3, 4, 0, -4],
    "10v_p50": [4, 3, 0, 0],
    "10fg_p50": [8, 9, 2, 7],
    "msl_p50": [100000, 100200, 100400, 100600],
    "tcc_p50": [90, 90, 20, 20],
    "2r_p50": [80, 82, 70, 72],
    "sund_p50": [0, 0, 1800, 1800],
    "cape_p50": [0, 0, 0, 1200],
  }
);

const storage = new Map();
const calls = [];
let failNext = false;
const context = vm.createContext({
  console, AbortSignal, AbortController,
  localStorage: {
    getItem: key => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  },
  fetch: async url => {
    calls.push(String(url));
    if (failNext) throw new Error("netwerk weg");
    if (String(url).includes("ensemble-v2")) return { ok: true, json: async () => dailyResponse };
    if (String(url).includes("nowcast-v1")) return { ok: true, json: async () => nowcastResponse() };
    throw new Error("onverwachte url: " + url);
  },
});
context.window = context;
vm.runInContext(fs.readFileSync(path.join(root, "js/api.js"), "utf8"), context);

function nowcastResponse() {
  const base = Date.now() + 900000;
  const timestamps = [new Date(base - 1800001).toISOString(), new Date(base).toISOString(), new Date(base + 900000).toISOString()];
  return geoResponse(timestamps, {
    t2m: [4, 5, 6], rr: [0, 0.4, 0], ff: [3, 4, 5], fx: [6, 7, 8],
    rh2m: [80, 81, 82], dd: [180, 190, 200],
  });
}

let passed = 0;
function check(label, fn) { fn(); passed++; console.log("OK  " + label); }

(async () => {
  const beforeOutside = calls.length;
  const outsideDaily = await context.ClimoraAPI.fetchGeoSphere(52.37, 4.9);
  const outsideNowcast = await context.ClimoraAPI.fetchGeoSphereNowcast(52.37, 4.9);
  check("dekkingsgebieden worden voordat er een request wordt gedaan afgewezen", () => {
    assert.equal(context.ClimoraAPI.geoSphereDailySupported(50.85, 5.69), true);
    assert.equal(context.ClimoraAPI.geoSphereDailySupported(52.37, 4.9), false);
    assert.equal(context.ClimoraAPI.geoSphereNowcastSupported(48.2082, 16.3738), true);
    assert.equal(context.ClimoraAPI.geoSphereNowcastSupported(52.37, 4.9), false);
    assert.equal(outsideDaily, null);
    assert.deepEqual(Array.from(outsideNowcast), []);
    assert.equal(calls.length, beforeOutside);
  });

  const result = await context.ClimoraAPI.fetchGeoSphere(50.85, 5.69, 0);
  check("ensemble-v2 wordt als onafhankelijke dagbron gemapt", () => {
    assert.ok(result);
    assert.equal(result.modelId, "geosphere_ensemble");
    assert.equal(result.name, "GeoSphere Austria");
    assert.ok(calls.some(url => url.includes("ensemble-v2-1h-1km") && url.includes("2t_p50") && url.includes("tp_p90")));
    assert.deepEqual(Array.from(result.daily.time), ["2027-01-01", "2027-01-02"]);
  });

  check("uurlijkse percentielen worden tot dagwaarden geaggregeerd", () => {
    const d = result.daily;
    assert.equal(d.temperature_2m_max[0], 7);
    assert.equal(d.temperature_2m_min[0], 5);
    assert.equal(d.temperature_2m_max[1], 9);
    assert.equal(d.temperature_2m_min[1], 3);
    assert.equal(d.temperature_2m_max_p10[0], 6);
    assert.equal(d.temperature_2m_max_p90[0], 8);
    assert.equal(d.precipitation_sum[0], 0.5);
    assert.equal(d.precipitation_sum_p10[0], 0.3);
    assert.equal(d.precipitation_sum_p90[0], 0.9);
    assert.equal(d.precipitation_sum[1], 1.5);
  });

  check("wind, druk en aanvullende velden gebruiken de juiste eenheden", () => {
    const d = result.daily;
    assert.equal(d.wind_speed_10m_max[0], 5);
    assert.equal(d.wind_gusts_10m_max[0], 9);
    assert.equal(d.pressure_msl_mean[0], 1001);
    assert.equal(d.relative_humidity_2m_mean[0], 81);
    assert.equal(d.cloud_cover_mean[0], 90);
    assert.equal(d.sunshine_duration[1], 3600);
    assert.equal(d.weather_code[0], 80);
  });

  const nowcast = await context.ClimoraAPI.fetchGeoSphereNowcast(48.2082, 16.3738, 0);
  check("nowcast filtert verleden tijden en behoudt 15-minutenwaarden", () => {
    assert.equal(nowcast.length, 2);
    assert.equal(nowcast[0].temp, 5);
    assert.equal(nowcast[0].precip, 0.4);
    assert.equal(nowcast[0].wind, 4);
    assert.equal(nowcast[0].gusts, 7);
    assert.equal(nowcast[0].humidity, 81);
    assert.equal(nowcast[0].windDir, 190);
    assert.equal(nowcast[0].precipProb, null);
  });

  failNext = true;
  const failedDaily = await context.ClimoraAPI.fetchGeoSphere(48.2, 16.37, 0);
  const failedNowcast = await context.ClimoraAPI.fetchGeoSphereNowcast(48.2, 16.37, 0);
  check("netwerkstoringen geven nette fallbacks", () => {
    assert.equal(failedDaily, null);
    assert.deepEqual(Array.from(failedNowcast), []);
  });

  console.log(`\n${passed} GeoSphere-tests geslaagd`);
})().catch(error => { console.error(error); process.exitCode = 1; });
