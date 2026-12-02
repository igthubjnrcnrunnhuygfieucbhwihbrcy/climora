/* Test: kluis (AES-GCM roundtrip), federatie, health, guardian-staging. */
"use strict";
let passed = 0, failed = 0;
function ok(cond, msg) { if (cond) { passed++; console.log("ok:", msg); } else { failed++; console.log("FAIL:", msg); } }

/* ---- stubs ---- */
const store = {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  get length() { return Object.keys(store).length; },
  key: i => Object.keys(store)[i] || null,
};
global.window = { crypto: globalThis.crypto, location: { protocol: "https:", hostname: "test" } };
global.location = window.location;
Object.defineProperty(globalThis, "navigator", { value: { language: "nl-NL" }, configurable: true });
global.document = {
  querySelector: () => null,
  documentElement: { innerHTML: "<html></html>" },
  createElement: () => ({ click() {}, remove() {}, set href(v) {}, get href() { return ""; } }),
  body: { appendChild() {} },
};
global.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(require("fs").readFileSync("data/collective-brain.json", "utf8")) });
global.btoa = s => Buffer.from(s, "binary").toString("base64");
global.atob = s => Buffer.from(s, "base64").toString("binary");

require("../js/vault.js");
require("../js/federate.js");
require("../js/health.js");
require("../js/guardian.js");

(async () => {
  /* ===== 1. VAULT ===== */
  const V = window.ClimoraVault;
  const KEY = "sk-or-v1-testkey1234567890abcdef";
  try { await V.setKey("kort", KEY); ok(false, "korte wachtzin geweigerd"); } catch (e) { ok(true, "korte wachtzin geweigerd"); }
  try { await V.setKey("wachtzin-lang-genoeg", "ongeldige-key"); ok(false, "slechte key geweigerd"); } catch (e) { ok(true, "slechte key geweigerd (moet met sk-or- beginnen)"); }
  const saved = await V.setKey("mijn-sterke-wachtzin", KEY);
  ok(saved === true, "key opgeslagen in kluis");
  const blob = JSON.parse(store["climora_vault_v1"]);
  ok(blob.salt && blob.iv && blob.ct && !JSON.stringify(blob).includes("sk-or-v1-testkey"), "blob versleuteld, key niet in leesbare tekst");
  ok(V.hasKey() === true, "hasKey true");
  ok(await V.verify("mijn-sterke-wachtzin") === true, "verify met juiste wachtzin");
  ok(await V.verify("verkeerde-wachtzin") === false, "verify met foute wachtzin");
  ok(await V.getKey("mijn-sterke-wachtzin") === KEY, "getKey roundtrip geeft originele key");
  ok(await V.getKey("verkeerde-wachtzin") === null, "getKey met foute wachtzin geeft null");
  const st = V.status();
  ok(st && st.sealed === true || st.hasKey === true || st.present === true, "status toont gesloten kluis: " + JSON.stringify(st));
  V.clear();
  ok(store["climora_vault_v1"] === undefined, "clear verwijdert de kluis");
  ok(await V.getKey("mijn-sterke-wachtzin") === null, "na clear geeft getKey null");

  /* ===== 2. FEDERATIE ===== */
  const F = window.ClimoraFederate;
  ok(typeof F.cellOf(52.37, 4.89) === "string", "cellOf geeft cel-sleutel: " + F.cellOf(52.37, 4.89));
  ok(F.cellOf(52.37, 4.89) === F.cellOf(52.6, 5.0), "zelfde cel voor nabije punten");
  ok(F.cellOf(52.9, 4.89) !== F.cellOf(52.37, 4.89), "andere cel voor 0,5+ graden verschil");
  ok(F.donate(52.37, 4.89, null, 1) === false, "donatie zonder opt-in geweigerd");
  F.setOptIn(true);
  ok(F.optIn() === true, "opt-in aan");
  const fakeNet = { W: [[[0.5, -0.25]], [[1, 2], [3, 4]]], B: [[0.1, 0.2], [0.3]] };
  ok(F.donate(52.37, 4.89, fakeNet, 3) === true, "donatie opgeslagen");
  const snap = await F.fetchSnapshot();
  ok(snap && snap.cells, "snapshot opgehaald uit data/collective-brain.json");
  const exp = F.exportBrainFile(52.37, 4.89);
  ok(exp && exp.cell && exp.entry.W && exp.entry.devices >= 1, "exportBrainFile bevat cel + gewichten + devices");
  const doc = { cells: { [exp.cell]: exp.entry } };
  ok(JSON.stringify(doc).length > 10, "breinbestand serialiseert");
  ok(F.warmFor(52.37, 4.89) === null, "warmFor zonder snapshot-cel geeft null");
  store["caelia_collective_cache"] = JSON.stringify({ cells: { [F.cellOf(52.37, 4.89)]: { W: fakeNet.W, B: fakeNet.B, devices: 3, sessions: 7 } } });
  const warm = F.warmFor(52.37, 4.89);
  ok(warm && warm.devices === 3, "warmFor geeft collectieve warm start uit cache (3 apparaten)");
  const s2 = F.stats();
  ok(typeof s2.cells === "number" && typeof s2.optIn === "boolean", "stats werkt: " + JSON.stringify(s2));

  /* ===== 3. HEALTH ===== */
  const H = window.ClimoraHealth;
  const report = await H.collect({ circulation: true, seasonal: true, air: true, warnings: [] });
  ok(report.app === "ClimoraWeather" && Array.isArray(report.checks), "healthrapport structuur");
  const names = report.checks.map(c => c.name);
  ok(["modules", "csp", "https", "keyleak", "storage", "api", "sources", "vault", "federatie"].every(n => names.includes(n)), "alle check-namen aanwezig: " + names.join(","));
  ok(report.checks.every(c => c.status === "ok" || c.status === "waarschuwing"), "statuses zijn ok/waarschuwing");
  ok(!JSON.stringify(report).includes("sk-or"), "rapport bevat geen keys");
  const low = H.riskScore(report);
  ok(low >= 0 && low <= 10, "risicoscore in bereik: " + low);
  const badReport = { checks: [{ name: "keyleak", status: "waarschuwing" }, { name: "csp", status: "waarschuwing" }] };
  ok(H.riskScore(badReport) === 10, "keylek + waarschuwing = max risico 10");

  /* ===== 4. GUARDIAN (staging zonder netwerk) ===== */
  const G = window.ClimoraGuardian;
  ok(Array.isArray(G.CHAIN) && G.CHAIN.length === 4, "guardian-keten heeft 4 modellen: " + G.CHAIN.length);
  const result = {
    model: "test-model", risk: 4,
    advice: {
      risico: 4, samenvatting: "Site is gezond.",
      bevindingen: [{ naam: "test", ernst: "laag", tekst: "niets ernstigs" }],
      aanbevelingen: ["houd de kluis gesloten"],
      patches: [{ bestand: "index.html", wijziging: "voeg meta toe", inhoud: "<meta>" }],
    },
    report,
  };
  const md = G.buildStagedPatch(result);
  ok(md.includes("Security-rapport") && md.includes("4/10"), "staged-patch bevat titel en risicoscore");
  ok(md.includes("niets wordt gepusht") || md.includes("niks wordt gepusht"), "staged-patch vermeldt review-first");
  ok(md.includes("test") && md.includes("houd de kluis gesloten"), "bevindingen + aanbevelingen in rapport");
  ok(md.includes("index.html") && md.includes("<meta>"), "patch-voorstel in rapport");
  ok(!md.includes("sk-or"), "rapport lekt geen keys");
  /* rate limit: run zonder kluis moet netjes fouten */
  try { await G.run({}, "mijn-sterke-wachtzin"); ok(false, "run zonder kluis moet falen"); }
  catch (e) { ok(/rustperiode|kluis/.test(e.message), "run zonder kluis/rustperiode faalt netjes: " + e.message); }

  console.log(`\n${passed} ok, ${failed} fail`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("TESTCRASH:", e); process.exit(1); });
