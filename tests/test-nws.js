/* Climora — regressietest voor de NWS-bron (Verenigde Staten).
 * Controleert de mapping van NWS-periodes naar Climora's dagformaat:
 * °F -> °C, mph -> m/s, dag/nacht-splitsing, neerslagkans en dat mm-neerslag
 * bewust onbekend blijft (null) omdat NWS die niet levert.
 * Uitvoeren: node tests/test-nws.js
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");

const points = { properties: { forecast: "https://api.weather.gov/gridpoints/TEST/1,1/forecast" } };
const forecast = { properties: { periods: [
  { name: "Dag 1", startTime: "2027-01-01T16:00:00-05:00", isDaytime: true, temperature: 47,
    probabilityOfPrecipitation: { value: 0 }, windSpeed: "3 mph", windDirection: "S", shortForecast: "Mostly Cloudy" },
  { name: "Nacht 1", startTime: "2027-01-01T18:00:00-05:00", isDaytime: false, temperature: 35,
    probabilityOfPrecipitation: { value: 33 }, windSpeed: "1 to 6 mph", windDirection: "SW", shortForecast: "Chance Light Rain" },
  { name: "Dag 2", startTime: "2027-01-02T06:00:00-05:00", isDaytime: true, temperature: 45,
    probabilityOfPrecipitation: { value: 29 }, windSpeed: "7 to 15 mph", windDirection: "NW", shortForecast: "Chance Light Rain then Partly Sunny" },
  { name: "Nacht 2", startTime: "2027-01-02T18:00:00-05:00", isDaytime: false, temperature: 28,
    probabilityOfPrecipitation: { value: 10 }, windSpeed: "Calm", windDirection: "NW", shortForecast: "Clear" },
] } };

let failNext = false;
const storage = new Map();
const context = vm.createContext({
  console, AbortSignal, AbortController,
  localStorage: {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  },
  fetch: async url => {
    if (failNext) throw new Error("netwerk weg");
    return { ok: true, json: async () => (String(url).includes("/points/") ? points : forecast) };
  },
});
context.window = context;
vm.runInContext(fs.readFileSync(path.join(root, "js/api.js"), "utf8"), context);

let passed = 0;
function check(label, fn) { fn(); passed++; console.log("OK  " + label); }

(async () => {
  const res = await context.ClimoraAPI.fetchNws(38.926, -77.402);
  assert.ok(res, "fetchNws gaf null");
  const d = res.daily;

  check("model-id en datums kloppen", () => {
    assert.equal(res.modelId, "nws_api");
    assert.deepEqual(Array.from(d.time), ["2027-01-01", "2027-01-02"]);
  });

  check("temperatuur wordt van °F naar °C gezet met dag/nacht-splitsing", () => {
    assert.equal(d.temperature_2m_max[0], 8.3);   /* 47 °F */
    assert.equal(d.temperature_2m_min[0], 1.7);   /* 35 °F */
    assert.equal(d.temperature_2m_max[1], 7.2);   /* 45 °F */
    assert.equal(d.temperature_2m_min[1], -2.2);  /* 28 °F */
  });

  check("neerslaghoeveelheid blijft onbekend, kans wordt het maximum genomen", () => {
    assert.equal(d.precipitation_sum[0], null);
    assert.equal(d.precipitation_probability_max[0], 33);
    assert.equal(d.precipitation_probability_max[1], 29);
  });

  check("wind wordt van mph naar m/s gezet en richting meegaat", () => {
    assert.equal(d.wind_speed_10m_max[0], 2.7);  /* 6 mph */
    assert.equal(d.wind_direction_10m_dominant[0], 225); /* SW */
    assert.equal(d.wind_speed_10m_max[1], 6.7);  /* 15 mph */
    assert.equal(d.wind_direction_10m_dominant[1], 315); /* NW */
  });

  check("weercode volgt het ernstigste signaal", () => {
    assert.equal(d.weather_code[0], 63); /* light rain */
    assert.equal(d.weather_code[1], 63);
  });

  failNext = true;
  const res2 = await context.ClimoraAPI.fetchNws(40.0, -75.0); /* andere coords: geen cache-treffer */
  check("netwerkstoring geeft netjes null in plaats van een exception", () => {
    assert.equal(res2, null);
  });

  console.log(`\n${passed} NWS-tests geslaagd`);
})().catch(e => { console.error(e); process.exitCode = 1; });
