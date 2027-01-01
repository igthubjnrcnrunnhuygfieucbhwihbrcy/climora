/* Climora — technische regressietests (uit de v7-review van Manus, aangepast
 * aan Glass Sky: alleen de overgenomen technische fixes worden gecontroleerd,
 * geen v7-ontwerpelementen). Zonder browser, met synthetische fixtures die
 * uitsluitend hier gebruikt worden — nooit in de website.
 * Uitvoeren: node tests/test-ui-tech.js
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
let passed = 0;
function check(label, fn) { fn(); passed++; console.log("OK  " + label); }

class TestElement {
  constructor() {
    this.innerHTML = ""; this.textContent = ""; this.style = {}; this.attributes = {};
    this.classes = new Set(); this.children = []; this.dataset = {};
    this.classList = {
      add: name => this.classes.add(name), remove: name => this.classes.delete(name),
      contains: name => this.classes.has(name),
      toggle: (name, on) => { if (on === undefined) on = !this.classes.has(name); on ? this.classes.add(name) : this.classes.delete(name); },
    };
    this.span = { textContent: "" };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  querySelector(selector) { return selector === "span" ? this.span : null; }
  querySelectorAll() { return []; }
}
const elements = Object.fromEntries([...read("index.html").matchAll(/id="([^"]+)"/g)].map(m => [m[1], new TestElement()]));
const storage = new Map();
const context = vm.createContext({
  console, Date, Math, JSON, Intl, Number, String, Set, Map, AbortSignal,
  navigator: { language: "nl-NL" }, location: { hostname: "localhost" },
  localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, val) => storage.set(key, String(val)), removeItem: key => storage.delete(key) },
  document: { getElementById: id => elements[id], documentElement: {}, body: new TestElement(), querySelectorAll: () => [] },
  requestAnimationFrame: () => {},
});
context.window = context;
context.matchMedia = () => ({ matches: false });
vm.runInContext(read("js/i18n.js").replace("  const LOCALES =", "  window.__strings = STRINGS;\n  const LOCALES ="), context);
vm.runInContext(read("js/climora-utils.js"), context);
vm.runInContext(read("js/calibration-seed.js"), context);
vm.runInContext(read("js/captain.js"), context);
context.ClimoraIcons = { svg: () => "<svg aria-hidden=\"true\"></svg>" };
context.ClimoraRadar = { init: () => {} };
context.ClimoraChart = { drawTempChart: () => {} };
const main = read("js/main.js");
const testOnlyMain = main.slice(0, main.indexOf("  boot().catch")) +
  "  window.__ui = { state, renderHome, renderOverview, renderHours24, renderWeek, renderStaticTexts, renderFavs, renderNowcast, computeDryUntil, rainSentence, wmean, buildDaily };\n})();";
vm.runInContext(testOnlyMain, context);
const ui = context.__ui;
ui.state.location = { name: "Enschede", countryCode: "NL", lat: 52.22, lon: 6.89 };
ui.state.units = context.ClimoraI18N.unitsForCountry("NL");
ui.state.daily = [{ date: "2026-06-01", tmax: 20, tmin: 10, code: 2, sunrise: "2026-06-01T05:00", sunset: "2026-06-01T21:00" }];

check("nieuwe labels bestaan in NL, EN en DE", () => {
  const keys = ["hours_short_title", "hourly_unavailable", "remove_favorite", "search_unavailable", "favorites", "nowcast_sub", "search_no_results"];
  for (const lang of ["nl", "en", "de"]) for (const key of keys) assert.ok(context.__strings[lang][key], lang + ": " + key);
});
check("ontbrekende regen-, wind- en UV-waarden blijven onbekend", () => {
  ui.renderOverview(ui.state.daily[0], null);
  const html = elements["overview-grid"].innerHTML;
  assert.ok(!html.includes("0%")); assert.ok(!html.includes("0 Bft"));
  assert.equal((html.match(/class="ov-value ">—/g) || []).length, 4);
});
check("uurstrook toont 24 echte uurstappen en kan naar 48 uitbreiden", () => {
  ui.state.hourly = Array.from({ length: 48 }, (_, i) => ({ temp: 12, code: 2, timeLabel: String(i % 24).padStart(2, "0") + ":00", minutes: (i % 24) * 60, precip: 0, precipProb: 0, isDay: i % 24 > 6 && i % 24 < 21 }));
  ui.renderHours24();
  assert.equal((elements["hour-strip"].innerHTML.match(/<button /g) || []).length, 24);
  ui.state.hoursExpanded = true; ui.renderHours24();
  assert.equal((elements["hour-strip"].innerHTML.match(/<button /g) || []).length, 48);
  ui.state.hoursExpanded = false;
});
check("korte terugval noemt de werkelijke lengte en ontbrekende uurdata wist oude grafiek", () => {
  ui.state.hourly = []; ui.state.min15 = Array.from({ length: 48 }, (_, i) => ({ temp: 12, code: 2, timeLabel: "12:00", minutes: 720, precip: 0 }));
  ui.renderHours24(); assert.equal(elements["h-hours"].textContent, "Komende 12 uur");
  ui.state.min15 = []; ui.renderHours24();
  assert.equal(elements["hour-strip"].innerHTML, "");
  assert.ok(elements["hourly-chart"].classList.contains("hidden"));
});
check("ontbrekende neerslag wordt niet als een droge periode beschreven", () => {
  ui.state.min15 = [{ timeLabel: "12:00", precip: null }, { timeLabel: "12:15", precip: null }];
  assert.equal(ui.computeDryUntil(), null);
  assert.equal(ui.rainSentence(ui.state.min15), context.ClimoraI18N.t("nowcast_sub"));
});
check("weekdagen en favorieten hebben echte toetsenbordknoppen en ontsnapte plaatsnamen", () => {
  ui.renderWeek(); assert.ok(elements["week-strip"].innerHTML.includes('<button type="button"'));
  storage.set("climora_favorites", JSON.stringify([{ key: "52.00,5.00", name: '<script>alert("x")</script>', lat: 52, lon: 5 }]));
  ui.renderFavs(); const html = elements["fav-strip"].innerHTML;
  assert.ok(html.includes('class="fav-select"')); assert.ok(html.includes('class="fav-x"'));
  assert.ok(html.includes("aria-label=")); assert.ok(!html.includes("<script>"));
});
check("toekomstige 15-minutentemperatuur vervangt geen actuele uurmeting", () => {
  ui.state.hourly = [{ temp: 10, code: 2 }, { temp: 11, code: 2 }];
  ui.state.min15 = [{ temp: null }, { temp: 35 }];
  ui.renderHome();
  assert.equal(elements["hero-temp"].textContent, "10°C");
  ui.state.hourly = []; ui.state.min15 = [];
});
check("gewogen gemiddelden negeren onbekende wind zonder nul te verzinnen", () => {
  assert.equal(ui.wmean([[null, 1], [10, 1]]), 10);
  assert.equal(ui.wmean([[null, 1]]), null);
});
const mkDayModel = (id, tmax, tmin) => ({ modelId: id, daily: {
  time: ["2026-06-01"], temperature_2m_max: [tmax], temperature_2m_min: [tmin],
  precipitation_sum: [0], wind_speed_10m_max: [10], weather_code: [2],
  precipitation_probability_max: [20], sunrise: ["2026-06-01T05:00"], sunset: ["2026-06-01T21:00"] } });
check("dag 0-16 output houdt tmin<=tmax ook na biascorrectie", () => {
  storage.set("climora_captainmemory", JSON.stringify({ "m1|tmin|1-3": { n: 10, sumErr: -50 } }));
  ui.buildDaily([mkDayModel("m1", 10, 9), mkDayModel("m2", 12, 10)], { m1: 0.5, m2: 0.5 });
  const d = ui.state.daily[0];
  assert.ok(d.tmin <= d.tmax, `tmin ${d.tmin} > tmax ${d.tmax}`);
  assert.ok(d.tmaxP10 <= d.tmax && d.tmax <= d.tmaxP90, "band moet tmax bevatten");
  storage.set("climora_captainmemory", "{}");
});
check("onzekerheidsband is minimaal de historisch gemeten ensemble-fout", () => {
  ui.buildDaily([mkDayModel("m1", 10, 9), mkDayModel("m2", 12, 10)], { m1: 0.5, m2: 0.5 });
  const d = ui.state.daily[0];
  const band = context.ClimoraCaptain.getEnsembleBand(1);
  assert.ok(band, "ensemble-band ontbreekt");
  assert.ok(d.tmaxP10 <= d.tmax + band.p10 + 1e-9, `P10 ${d.tmaxP10} moet <= ${d.tmax + band.p10}`);
  assert.ok(d.tmaxP90 >= d.tmax + band.p90 - 1e-9, `P90 ${d.tmaxP90} moet >= ${d.tmax + band.p90}`);
});
check("Fahrenheit-grafiek, uurknoppen en nowcast gebruiken dezelfde eenheden", () => {
  ui.state.units = context.ClimoraI18N.unitsForCountry("US");
  ui.state.hourly = [{ temp: 10, code: 2, timeLabel: "12:00" }, { temp: 10, code: 2, timeLabel: "13:00" }];
  ui.renderHours24();
  assert.equal(elements["hourly-chart"]._lastHourPoints[0].tmax, 50);
  assert.ok(elements["hour-strip"].innerHTML.includes("50°F"));
  assert.ok(elements["chart-caption"].textContent.includes("50°"));
  ui.state.min15 = [{ precip: 25.4, timeLabel: "12:00" }];
  ui.renderNowcast();
  assert.ok(elements["nowcast-strip"].innerHTML.includes("1.00 inch"));
  ui.state.min15 = []; ui.renderNowcast();
  assert.equal(elements["nowcast-strip"].innerHTML, "");
  ui.state.units = context.ClimoraI18N.unitsForCountry("NL");
});
check("actieve volledige radar ververst locatie en nowcast bij renderAll", () => {
  const calls = [];
  const stub = () => {};
  const renderContext = vm.createContext({
    state: { location: { name: "Gent", lat: 51.05, lon: 3.72 }, page: "radar" },
    $: () => new TestElement(), document: { body: new TestElement() }, show: stub,
    renderWarnings: stub, renderFavs: stub, updateUnitToggle: stub, updateNotifyToggle: stub,
    renderHome: stub, renderDays40: stub, renderAir: stub, renderScoreboard: stub, renderStaticTexts: stub,
    renderNowcast: () => calls.push("nowcast"),
    window: { ClimoraRadar: { init: (...args) => calls.push(args) } },
  });
  const start = main.indexOf("  function renderAll(learned)");
  vm.runInContext(main.slice(start, main.indexOf("  /* ── Meldingen", start)), renderContext);
  renderContext.renderAll(false);
  assert.deepEqual(calls, [[51.05, 3.72, "radar-map", 7], "nowcast"]);
  calls.length = 0; renderContext.state.page = "home"; renderContext.renderAll(false);
  assert.equal(calls.length, 0);
});

async function radarTests() {
  const controls = Object.fromEntries(["radar-map", "radar-mini", "radar-slider", "radar-play", "radar-time"].map(id => [id, new TestElement()]));
  const timers = new Map(); let nextTimer = 0;
  const radarContext = vm.createContext({
    Date, Math, Map, String,
    document: { getElementById: id => controls[id], body: new TestElement(), hidden: false },
    setInterval: fn => { timers.set(++nextTimer, fn); return nextTimer; }, clearInterval: id => timers.delete(id),
    L: {
      map: () => ({ setView() { return this; }, remove() {}, removeLayer() {} }),
      tileLayer: () => ({ addTo: () => ({}) }), circleMarker: () => ({ addTo() {} }),
    },
    ClimoraI18N: { locale: () => "nl-NL" },
    ClimoraAPI: { fetchRadarFrames: async () => ({ host: "https://radar.example", frames: [
      { time: Date.now() / 1000 - 300, path: "/past" }, { time: Date.now() / 1000 + 300, path: "/future" },
    ] }) },
  });
  radarContext.window = radarContext;
  vm.runInContext(read("js/radar.js"), radarContext);
  await radarContext.ClimoraRadar.init(52, 6, "radar-map", 7);
  controls["radar-play"].onclick();
  assert.equal(controls["radar-play"].textContent, "▶");
  const before = JSON.stringify([controls["radar-slider"].value, controls["radar-slider"].max, controls["radar-time"].textContent]);
  await radarContext.ClimoraRadar.init(52, 6, "radar-mini", 7);
  for (const tick of timers.values()) tick();
  check("mini-radar laat de gepauzeerde volledige radarbediening ongemoeid", () => {
    assert.equal(controls["radar-play"].textContent, "▶");
    assert.equal(JSON.stringify([controls["radar-slider"].value, controls["radar-slider"].max, controls["radar-time"].textContent]), before);
  });
}

async function apiTests() {
  const epoch = Date.parse("2026-06-01T12:00:00Z");
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [epoch])); } static now() { return epoch; } }
  let response, lastUrl;
  const apiContext = vm.createContext({
    Date: FixedDate, console, JSON, Math, Map, Set, Number, String, AbortSignal,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: async url => { lastUrl = url; return { ok: true, json: async () => response }; },
  });
  apiContext.window = apiContext;
  vm.runInContext(read("js/api.js"), apiContext);
  response = { utc_offset_seconds: 7200, hourly: {
    time: ["2026-06-01T09:00", "2026-06-01T13:00", "2026-06-01T14:00"],
    temperature_2m: [9, 13, 14], precipitation: [0, 0, 0], weather_code: [2, 2, 2], wind_speed_10m: [10, 10, 10], is_day: [1, 1, 1],
  } };
  const hours = await apiContext.ClimoraAPI.fetchHourly(52.22, 6.89);
  check("actuele uurselectie gebruikt de tijdzone van de gekozen plaats", () => {
    assert.equal(hours[0].timeLabel, "13:00"); assert.equal(hours.length, 2);
    assert.ok(lastUrl.includes("wind_speed_unit=ms")); assert.equal(hours[0].isDay, true);
    assert.equal(context.ClimoraI18N.unitsForCountry("NL").wind(hours[0].wind), 36);
  });
  response = { utc_offset_seconds: 7200, minutely_15: { time: ["2026-06-01T12:00", "2026-06-01T14:00"], temperature_2m: [12, 14] } };
  const min15 = await apiContext.ClimoraAPI.fetchMinutely15(52.22, 6.89);
  check("15-minutenbron behoudt onbekende wind/neerslag en gebruikt lokale tijd correct", () => {
    assert.equal(min15.length, 1); assert.equal(min15[0].timeLabel, "14:00");
    assert.equal(min15[0].wind, null); assert.equal(min15[0].precip, null); assert.equal(min15[0].precipProb, null);
    assert.ok(lastUrl.includes("wind_speed_unit=ms")); assert.ok(!lastUrl.includes("precipitation_probability"));
  });
  response = { daily: { time: ["2026-06-01"] }, utc_offset_seconds: 7200 };
  await apiContext.ClimoraAPI.fetchOmModel(52.22, 6.89, "icon_seamless");
  check("dagmodellen vragen dezelfde interne windeenheid op", () => assert.ok(lastUrl.includes("wind_speed_unit=ms")));
  response = { properties: { timeseries: [{ time: "2026-06-01T12:00:00Z", data: { instant: { details: {} } } }] } };
  const met = await apiContext.ClimoraAPI.fetchMetNo(52.22, 6.89);
  check("ontbrekende MET-gegevens worden geen nulwaarden of oneindige temperaturen", () => {
    for (const field of ["temperature_2m_max", "temperature_2m_min", "wind_speed_10m_max", "precipitation_sum"]) assert.equal(met.daily[field][0], null, field);
  });
  await radarTests();
  console.log("\n" + passed + " controles geslaagd.");
}
apiTests().catch(error => { console.error(error); process.exitCode = 1; });
