/* ClimoraWeather — AI Captain: leerlus in localStorage.
 * Pipeline: (1) voorspellingen per model opslaan, (2) verifiëren tegen
 * waarnemingen, (3) bias per model/variabele/lead-time meten,
 * (4) dynamische gewichten (70% geleerd + 30% standaard, anti-overfitting),
 * (5) inzichten in CaptainMemory. Volledig lokaal, geen server nodig. */
(function () {
  "use strict";

  const KEY_TRACK = "climora_modeltrack";
  const KEY_MEMORY = "climora_captainmemory";
  const MAX_AGE_DAYS = 120;

  const DEFAULT_WEIGHTS = {
    ecmwf_ifs025: 0.20, icon_seamless: 0.16, gfs_seamless: 0.15, metno_seamless: 0.11,
    knmi_seamless: 0.12, meteofrance_seamless: 0.09, ukmo_seamless: 0.06, jma_seamless: 0.05,
    gem_global: 0.06, metno_api: 0.12,
  };
  const MODEL_NAMES = {
    ecmwf_ifs025: "ECMWF IFS", icon_seamless: "DWD ICON", gfs_seamless: "NOAA GFS",
    metno_seamless: "MET Norway", knmi_seamless: "KNMI HARMONIE", meteofrance_seamless: "Météo-France",
    ukmo_seamless: "UK Met Office", jma_seamless: "JMA (Japan)", gem_global: "GEM (Canada)", metno_api: "MET Norway",
    geosphere_ensemble: "GeoSphere Austria",
  };

  function load(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* quota vol: negeer */ }
  }

  function todayStr() { return new Date().toISOString().slice(0, 10); }

  /* ── 1. Voorspellingen vastleggen (ModelTrack) ─────── */
  function recordPredictions(locKey, models) {
    const track = load(KEY_TRACK, {});
    const today = todayStr();
    let stored = 0;
    const byDate = {}; /* consensus-spreiding + neerslagkans per datum (voor banden) */
    for (const m of models) {
      if (!m || !m.daily) continue;
      const d = m.daily;
      for (let i = 0; i < (d.time || []).length; i++) {
        const date = d.time[i];
        if (date < today) continue;
        const lead = Math.round((new Date(date) - new Date(today)) / 86400000);
        const vars = { tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], precip: d.precipitation_sum[i] };
        for (const v of Object.keys(vars)) {
          const val = vars[v];
          if (val == null) continue;
          const id = `${locKey}|${date}|${m.modelId}|${v}`;
          if (!track[id]) { stored++; }
          track[id] = { locKey, date, model: m.modelId, v, value: val, lead, verified: false, ts: Date.now() };
        }
        const g = byDate[date] || (byDate[date] = { tmax: [], tmin: [], pop: [] });
        if (d.temperature_2m_max[i] != null) g.tmax.push(d.temperature_2m_max[i]);
        if (d.temperature_2m_min[i] != null) g.tmin.push(d.temperature_2m_min[i]);
        if (d.precipitation_probability_max && d.precipitation_probability_max[i] != null) g.pop.push(d.precipitation_probability_max[i]);
      }
    }
    pruneTrack(track);
    save(KEY_TRACK, track);
    /* Model-spreiding als voorspelde band vastleggen (conformale kalibratie). */
    try { recordBands(locKey, byDate); } catch { /* banden mogen nooit breken */ }
    return stored;
  }

  /* Voorspelde banden: gemiddelde modelspreiding ± kalibratieschaal.
     Voor elke dag wordt de spreiding over de modellen bewaard, geschaald met
     een per-termijn bijgestelde factor. Bij verificatie wordt bijgehouden hoe
     vaak de werkelijke temperatuur binnen die band viel (doel: ~80%). */
  const KEY_SCALE = "climora_bandscale";

  function recordBands(locKey, byDate) {
    if (!byDate || !Object.keys(byDate).length) return;
    const scale = load(KEY_SCALE, {});
    const store = load(`climora_locbands_${locKey}`, {});
    const today = todayStr();
    for (const date of Object.keys(byDate)) {
      const g = byDate[date];
      const vals = g.tmax.filter(v => v != null);
      if (vals.length < 2) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
      const lead = Math.round((new Date(date) - new Date(today)) / 86400000);
      const bucket = lead <= 3 ? "1-3" : lead <= 7 ? "4-7" : "8-16";
      const s = (scale[bucket] && scale[bucket].s) || 1;
      const half = 1.2816 * Math.max(0.4, sd) * s;
      const pops = g.pop.filter(v => v != null);
      store[date] = {
        lead, bucket,
        tmax: Math.round(mean * 10) / 10,
        lo: Math.round((mean - half) * 10) / 10,
        hi: Math.round((mean + half) * 10) / 10,
        pop: pops.length ? Math.round(pops.reduce((a, b) => a + b, 0) / pops.length) : null,
        ts: Date.now(),
      };
    }
    const cutoff = Date.now() - 30 * 86400000;
    for (const d of Object.keys(store)) if (store[d].ts < cutoff) delete store[d];
    save(`climora_locbands_${locKey}`, store);
  }

  function pruneTrack(track) {
    const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
    for (const id of Object.keys(track)) {
      if (track[id].ts < cutoff) delete track[id];
    }
  }

  /* ═══ 1b. Reinforcement Learning: epsilon-greedy bandit ═════
   Leert per weermodel een Q-waarde (hoe sterk het model mag bijstellen).
   reward = -genormaliseerde fout. alpha = 0,15, epsilon = 0,05. */
  const ALPHA_Q = 0.15, EPSILON = 0.05;

  function qKey(locKey) { return `climora_q_${locKey}`; }

  function updateQ(locKey, model, v, err) {
    const q = load(qKey(locKey), {});
    const k = `${model}|${v}`;
    const e = q[k] || { q: 0, n: 0 };
    const reward = -Math.max(-1, Math.min(1, err / 5));
    e.q += ALPHA_Q * (reward - e.q);
    e.n += 1;
    q[k] = e;
    save(qKey(locKey), q);
  }

  function getQ(locKey) {
    const q = load(qKey(locKey), {});
    const grouped = {};
    for (const k of Object.keys(q)) {
      const [model, v] = k.split("|");
      (grouped[model] = grouped[model] || []).push({ v, q: Math.round(q[k].q * 1000) / 1000, n: q[k].n });
    }
    const out = {};
    for (const m of Object.keys(grouped)) {
      out[m] = {
        entries: grouped[m],
        avg: grouped[m].reduce((s, x) => s + x.q, 0) / grouped[m].length,
        n: grouped[m].reduce((s, x) => s + x.n, 0),
      };
    }
    return out;
  }

  /* ── 2. Verifiëren tegen waarnemingen ──────────────── */
  async function verifyAndLearn(locKey, lat, lon) {
    const track = load(KEY_TRACK, {});
    const pending = {};
    for (const id of Object.keys(track)) {
      const e = track[id];
      if (e.locKey === locKey && !e.verified && e.date < todayStr()) pending[id] = e;
    }
    const dates = [...new Set(Object.values(pending).map(e => e.date))];
    if (!dates.length) return 0;

    let actuals = null;
    try {
      actuals = await window.ClimoraAPI.fetchPastActuals(lat, lon, 16);
    } catch { return 0; }
    if (!actuals || !actuals.time) return 0;

    const actual = {};
    for (let i = 0; i < actuals.time.length; i++) {
      actual[actuals.time[i]] = {
        tmax: actuals.temperature_2m_max[i],
        tmin: actuals.temperature_2m_min[i],
        precip: actuals.precipitation_sum[i],
      };
    }

    const memory = load(KEY_MEMORY, {});
    const bands = load(`climora_locbands_${locKey}`, {});
    const scale = load(KEY_SCALE, {});
    const seenDates = new Set();
    let verified = 0;
    for (const id of Object.keys(pending)) {
      const e = pending[id];
      const a = actual[e.date];
      if (!a || a[e.v] == null) continue;
      const err = e.value - a[e.v];
      e.verified = true;
      verified++;
      try { updateQ(locKey, e.model, e.v, err); } catch { /* bandit mag nooit breken */ }
      try { addDeviceSample(locKey, e.date, e.model, e.v, err, e.lead); } catch { /* device samples nooit breken */ }

      const bucket = e.lead <= 3 ? "1-3" : e.lead <= 7 ? "4-7" : "8-16";
      const memKey = `${e.model}|${e.v}|${bucket}`;
      const m = memory[memKey] || { n: 0, sumErr: 0, sumSq: 0, emaAbs: null, emaErr: null };
      m.n += 1; m.sumErr += err; m.sumSq += err * err;
      m.sumAbs = (m.sumAbs || 0) + Math.abs(err); /* voor echte MAE per termijn */
      /* EMA van |fout| en fout: laat de gewichten sneller reageren op
         recente prestaties dan de totale sommen alleen. */
      const alpha = 0.2;
      m.emaAbs = m.emaAbs == null ? Math.abs(err) : m.emaAbs * (1 - alpha) + Math.abs(err) * alpha;
      m.emaErr = m.emaErr == null ? err : m.emaErr * (1 - alpha) + err * alpha;
      memory[memKey] = m;

      /* Conformale bandkalibratie + Brier: één keer per datum (consensus). */
      if (!seenDates.has(e.date)) {
        seenDates.add(e.date);
        const b = bands[e.date];
        if (b && a.tmax != null) {
          const sk = scale[b.bucket] || { s: 1, n: 0, in: 0 };
          const inside = a.tmax >= b.lo && a.tmax <= b.hi ? 1 : 0;
          sk.s = Math.min(2.2, Math.max(0.75, sk.s + 0.04 * (0.8 - inside)));
          sk.n = (sk.n || 0) + 1;
          sk.in = (sk.in || 0) + inside;
          scale[b.bucket] = sk;
        }
        if (b && b.pop != null && a.precip != null) {
          const bk = memory[`brier|${b.bucket}`] || { n: 0, sumSq: 0 };
          bk.n += 1;
          bk.sumSq += Math.pow((b.pop / 100) - (a.precip >= 0.3 ? 1 : 0), 2);
          memory[`brier|${b.bucket}`] = bk;
        }
      }
        /* Bewijs-meting: bewaar consensus- en AI-gecorrigeerde tmax-
           voorspelling naast de waarneming (voedt getAccuracyCompare). */
        try { recordAccuracyRow(locKey, e.date, e.lead, a.tmax, pending); } catch { /* meting mag nooit breken */ }
    }
    save(KEY_TRACK, track);
    save(KEY_MEMORY, memory);
    save(KEY_SCALE, scale);
    /* Device AI trainen zodra er genoeg geverifieerde samples zijn */
    if (verified > 0) {
      try { setTimeout(() => { try { trainDeviceAI(locKey); } catch { /* negeer */ } }, 500); } catch { /* negeer */ }
    }
    return verified;
  }

  /* ── 3. Bias-correctie per model/variabele/lead-time ─ */
  function seedBias(model, bucket, v) {
    const seed = window.ClimoraCalibrationSeed;
    const e = seed && seed.models && seed.models[model] && seed.models[model][bucket] && seed.models[model][bucket][v];
    if (!e || e.n < 3) return 0;
    return e.bias * (e.n / (e.n + 3));
  }

  function getBias(model, lead, v) {
    const memory = load(KEY_MEMORY, {});
    const bucket = lead <= 3 ? "1-3" : lead <= 7 ? "4-7" : "8-16";
    const m = memory[`${model}|${v}|${bucket}`];
    if (m && m.n >= 3) {
      const meanErr = m.sumErr / m.n;
      const shrink = m.n / (m.n + 3);
      return meanErr * shrink;
    }
    /* Zonder eigen verificaties start de Captain vanuit de geaggregeerde
       startkalibratie in plaats van bij nul. */
    return seedBias(model, bucket, v);
  }

  /* Historisch gemeten ensemble-fout per lead-bucket: ondergrens voor de
    -onzekerheidsband (conformal-achtige dekking). */
  function getEnsembleBand(lead) {
    const seed = window.ClimoraCalibrationSeed;
    const bucket = lead <= 3 ? "1-3" : lead <= 7 ? "4-7" : lead <= 16 ? "8-16" : null;
    const e = bucket && seed && seed.ensemble ? seed.ensemble[bucket] : null;
    if (!e || e.n < 20 || e.p10 == null || e.p90 == null) return null;
    return { p10: e.p10, p90: e.p90, bucket };
  }

  function hasLearning() {
    const memory = load(KEY_MEMORY, {});
    return Object.keys(memory).some(k => memory[k].n >= 3);
  }

  /* ── 4. Dynamische gewichten (70/30-blend) ─────────── */
  /* Met een lead (of null voor alles) kunnen de gewichten per termijn
     (1-3 / 4-7 / 8-16 dagen) verschillen: een model dat op dag 1 sterk is,
     hoeft op dag 10 niet de beste te zijn. De RMSE wordt gemengd met de
     EMA van de absolute fout (65/35) zodat recente prestaties sneller
     meetellen zonder dat één uitschieter alles bepaalt. */
  function computeWeights(locKey, lead) {
    const memory = load(KEY_MEMORY, {});
    const targetBucket = lead != null ? (lead <= 3 ? "1-3" : lead <= 7 ? "4-7" : "8-16") : null;
    const rmse = {};
    for (const model of Object.keys(DEFAULT_WEIGHTS)) {
      let sse = 0, n = 0, emaSum = 0, emaN = 0;
      for (const k of Object.keys(memory)) {
        const [m, , b] = k.split("|");
        if (m !== model) continue;
        if (targetBucket && b !== targetBucket) continue;
        const mem = memory[k];
        const mse = mem.sumSq / mem.n - Math.pow(mem.sumErr / mem.n, 2);
        sse += Math.max(0, mse) * mem.n;
        n += mem.n;
        if (mem.emaAbs != null) { emaSum += mem.emaAbs; emaN++; }
      }
      if (n >= 5) {
        const baseRmse = Math.sqrt(sse / n);
        rmse[model] = emaN ? 0.65 * baseRmse + 0.35 * (emaSum / emaN) : baseRmse;
      }
    }
    const models = Object.keys(rmse);
    if (!models.length) return targetBucket ? computeWeights(locKey) : { weights: Object.assign({}, DEFAULT_WEIGHTS), learned: false };

    const invSum = models.reduce((s, m) => s + 1 / Math.max(0.1, rmse[m]), 0);
    const learned = {};
    for (const m of models) learned[m] = (1 / Math.max(0.1, rmse[m])) / invSum;

    const weights = {};
    const allModels = new Set([...Object.keys(DEFAULT_WEIGHTS), ...models]);
    for (const m of allModels) {
      const def = DEFAULT_WEIGHTS[m] || 0.05;
      const le = learned[m] || 0;
      weights[m] = 0.7 * le + 0.3 * def;
    }
    /* epsilon-greedy Q-nudge: met (1 - eps) de geleerde Q-waarden meenemen,
       met kleine kans eps exploraat (geen nudge). */
    if (locKey && Math.random() > EPSILON) {
      const q = getQ(locKey);
      for (const m of Object.keys(weights)) {
        if (q[m] && q[m].n >= 3) weights[m] *= (1 + 0.15 * Math.max(-1, Math.min(1, q[m].avg)));
      }
    }
    const total = Object.values(weights).reduce((s, w) => s + w, 0) || 1;
    for (const m of Object.keys(weights)) weights[m] = weights[m] / total;
    return { weights, learned: true };
  }

  /* ── 5. Inzichten (CaptainMemory) ──────────────────── */
  function getInsights() {
    const memory = load(KEY_MEMORY, {});
    const out = [];
    for (const k of Object.keys(memory)) {
      const m = memory[k];
      if (m.n < 3) continue;
      const [model, v, bucket] = k.split("|");
      const meanErr = m.sumErr / m.n;
      const rmse = Math.sqrt(Math.max(0, m.sumSq / m.n - meanErr * meanErr));
      if (Math.abs(meanErr) < 0.3) continue;
      out.push({
        type: "model_bias",
        model: MODEL_NAMES[model] || model,
        v, bucket, n: m.n, meanErr, rmse,
        text: `${MODEL_NAMES[model] || model}: ${v === "tmax" ? "max. temp." : v === "tmin" ? "min. temp." : "neerslag"} ${meanErr > 0 ? "+" : ""}${meanErr.toFixed(1)}${v === "precip" ? " mm" : "°"} bij ${bucket} dagen vooruit (n=${m.n})`,
      });
    }
    out.sort((a, b) => b.n - a.n);
    return out.slice(0, 8);
  }

  /* ── 4b. Bewijs-meting: consensus vs. AI-gecorrigeerd per termijn ──
   Bij het verifiëren wordt per datum de gewogen modelconsensus én dezelfde
   consensus ná bias-correctie (wat de app in de praktijk toont) bewaard
   naast de waarneming. getAccuracyCompare rekent dat om naar MAE per
   lead-bucket, inclusief de klimaatbaseline als die wordt meegegeven. */
  function doyOf(dateStr) {
    const d = new Date(dateStr + "T12:00:00");
    return Math.min(365, Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000));
  }

  function recordAccuracyRow(locKey, date, lead, actualTmax, pending) {
    if (actualTmax == null) return;
    const rows = [];
    for (const id of Object.keys(pending)) {
      const q = pending[id];
      if (q.date !== date || q.v !== "tmax" || q.value == null) continue;
      rows.push({ model: q.model, value: q.value });
    }
    if (rows.length < 2) return;
    const w = computeWeights(locKey, lead).weights;
    const wmeanOf = arr => {
      let sum = 0, tw = 0;
      for (const r of arr) { const wi = w[r.model] || 0.05; sum += r.x * wi; tw += wi; }
      return tw ? sum / tw : null;
    };
    const cons = wmeanOf(rows.map(r => ({ model: r.model, x: r.value })));
    const ai = wmeanOf(rows.map(r => ({ model: r.model, x: r.value - getBias(r.model, lead, "tmax") })));
    if (cons == null || ai == null) return;
    const bucket = lead <= 3 ? "1-3" : lead <= 7 ? "4-7" : "8-16";
    const key = `climora_acc_${locKey}`;
    const acc = load(key, {});
    acc[date] = {
      date, lead, bucket,
      a: Math.round(actualTmax * 10) / 10,
      cons: Math.round(cons * 10) / 10,
      ai: Math.round(ai * 10) / 10,
      n: rows.length, ts: Date.now(),
    };
    /* max ~200 dagen bewaren (ruim genoeg voor 3 buckets × 5+) */
    const keys = Object.keys(acc).sort();
    while (keys.length > 200) delete acc[keys.shift()];
    save(key, acc);
  }

  /** MAE per lead-bucket: modelo-consensus vs. AI-gecorrigeerd vs. klimaat.
   *  climTmax(doy) → klimaatnormaal tmax (optioneel, uit het CAELIA-profiel).
   *  Een bucket verschijnt pas vanaf 5 geverifieerde dagen. */
  function getAccuracyCompare(locKey, climTmax) {
    const acc = load(`climora_acc_${locKey}`, {});
    const buckets = ["1-3", "4-7", "8-16"];
    const agg = {};
    for (const b of buckets) agg[b] = { n: 0, sCons: 0, sAi: 0, sClim: 0, nClim: 0 };
    for (const k of Object.keys(acc)) {
      const r = acc[k];
      if (!r || !agg[r.bucket]) continue;
      const o = agg[r.bucket];
      o.n += 1;
      o.sCons += Math.abs(r.cons - r.a);
      o.sAi += Math.abs(r.ai - r.a);
      const cl = climTmax ? climTmax(doyOf(r.date)) : null;
      if (cl != null) { o.sClim += Math.abs(cl - r.a); o.nClim += 1; }
    }
    const res = {};
    for (const b of buckets) {
      const o = agg[b];
      if (o.n < 5) continue;
      res[b] = {
        n: o.n,
        maeCons: Math.round((o.sCons / o.n) * 100) / 100,
        maeAi: Math.round((o.sAi / o.n) * 100) / 100,
        maeClim: o.nClim >= 5 ? Math.round((o.sClim / o.nClim) * 100) / 100 : null,
      };
    }
    return res;
  }

  function getStats() {
    const memory = load(KEY_MEMORY, {});
    let n = 0;
    for (const k of Object.keys(memory)) n += memory[k].n;
    return { samples: n, models: Object.keys(memory).length };
  }

  /* Scoreboard: wat de AI écht meet. Echte MAE per termijn (dag 1-3 / 4-7 /
     8-16), Brier-score voor de neerslagkans, band-dekking (conformaal,
     doel ~80%) en de actuele modelgewichten — alles uit geverifieerde
     waarnemingen, geen aannames. */
  function getScoreboard(locKey) {
    const memory = load(KEY_MEMORY, {});
    const buckets = ["1-3", "4-7", "8-16"];
    const agg = {};
    for (const b of buckets) agg[b] = { n: 0, sumAbs: 0 };
    for (const k of Object.keys(memory)) {
      const parts = k.split("|");
      if (parts.length !== 3) continue;
      const bucket = parts[2];
      const v = parts[1];
      if (!agg[bucket] || (v !== "tmax" && v !== "tmin")) continue;
      const m = memory[k];
      if (!m || !m.n) continue;
      agg[bucket].n += m.n;
      agg[bucket].sumAbs += m.sumAbs != null
        ? m.sumAbs
        : Math.sqrt(Math.max(0, m.sumSq / m.n - Math.pow(m.sumErr / m.n, 2))) * m.n; /* oud profiel: RMSE als benadering */
    }
    const scaleAll = load(KEY_SCALE, {});
    const mae = {}, brier = {}, coverage = {};
    for (const b of buckets) {
      mae[b] = agg[b].n >= 5 ? Math.round((agg[b].sumAbs / agg[b].n) * 100) / 100 : null;
      const br = memory[`brier|${b}`];
      brier[b] = br && br.n >= 5 ? Math.round((br.sumSq / br.n) * 1000) / 1000 : null;
      const sc = scaleAll[b];
      coverage[b] = sc && sc.n >= 5 ? Math.round((sc.in / sc.n) * 100) : null;
    }
    const weights = locKey ? computeWeights(locKey).weights : Object.assign({}, DEFAULT_WEIGHTS);
    return { mae, brier, coverage, weights, samples: getStats().samples };
  }


  /* ═══ 6. Device AI v1: klimaatnet + foutnet ═══════════════
   Klimaatnet (3 → 24 → 24 → 2, 60 epochs, lr 0,03): leert systematische
   fout per lead-tijd/ seizoen uit geverifieerde data (doel: tmax/tmin-fout).
   Foutnet (12 → 12 → 1, 90 epochs, lr 0,04): voorspelt de verwachte
   onzekerheid (|fout|) per model/variabele/lead-tijd. Warm start lokaal. */
  const DEV_MIN_SAMPLES = 40;

  function seasonFeat(date) {
    const d = new Date(date);
    const doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
    return [Math.sin(2 * Math.PI * doy / 365.25), Math.cos(2 * Math.PI * doy / 365.25)];
  }

  function deviceMetaKey(locKey) { return `climora_device_${locKey}_meta`; }

  function trainDeviceAI(locKey) {
    const Neural = window.ClimoraNeural;
    if (!Neural) return null;
    const track = load(KEY_TRACK, {});
    const tmaxRows = [], allRows = [];
    for (const id of Object.keys(track)) {
      const e = track[id];
      if (!e.verified || e.value == null) continue;
      /* fout is niet opgeslagen; uit memory niet per-sample, dus bewaar bij verifiëren */
    }
    /* errors staan in memory als sommen; per-sample fouten bewaren we vanaf nu
       in het device-track: climora_devsamples_<locKey> */
    const dsKey = `climora_devsamples_${locKey}`;
    const samples = load(dsKey, []);
    if (samples.length < DEV_MIN_SAMPLES) return { trained: false, reason: "samples", n: samples.length };

    const SEED_MAX = 90;
    /* Klimaatnet: [lead/16, sin, cos] → [errTmax/5, errTmin/5] */
    const kIn = [], kOut = [];
    const fIn = [], fOut = [];
    const MODELS = Object.keys(DEFAULT_WEIGHTS);
    for (const s of samples) {
      const [sin, cos] = seasonFeat(s.date);
      const lead = Math.min(16, Math.max(1, s.lead)) / 16;
      kIn.push([lead, sin, cos]);
      kOut.push([s.errTmax != null ? s.errTmax / 5 : 0, s.errTmin != null ? s.errTmin / 5 : 0]);
      const f12 = [lead, sin, cos, 0, 0, 0, 0, 0, 0, 0, 0, 1];
      const mi = MODELS.indexOf(s.model);
      if (mi >= 0 && mi < 5) f12[3 + mi] = 1;
      if (s.v === "tmax") f12[8] = 1;
      if (s.v === "tmin") f12[9] = 1;
      if (s.v === "precip") f12[10] = 1;
      fIn.push(f12);
      fOut.push([Math.min(1, Math.abs(s.errTmax != null ? s.errTmax : s.errTmin != null ? s.errTmin : 0) / 5)]);
    }

    const klimaat = new Neural.MLP([3, 24, 24, 2], 2024);
    const kKey = `climora_device_klimaat_${locKey}`;
    Neural.loadWeights(klimaat, kKey);
    let kLoss = 0;
    const kEpochs = Math.min(60, Math.max(20, Math.floor(samples.length / 8)));
    for (let e = 0; e < kEpochs; e++) {
      for (let i = 0; i < kIn.length; i += 16) kLoss = klimaat.trainBatch(kIn.slice(i, i + 16).map((input, k) => ({ input, target: kOut[i + k] })), 0.03);
    }
    Neural.saveWeights(klimaat, kKey);

    const fout = new Neural.MLP([12, 12, 1], 2025);
    const fKey = `climora_device_fout_${locKey}`;
    Neural.loadWeights(fout, fKey);
    let fLoss = 0;
    const fEpochs = Math.min(90, Math.max(30, Math.floor(samples.length / 6)));
    for (let e = 0; e < fEpochs; e++) {
      for (let i = 0; i < fIn.length; i += 16) fLoss = fout.trainBatch(fIn.slice(i, i + 16).map((input, k) => ({ input, target: fOut[i + k] })), 0.04);
    }
    Neural.saveWeights(fout, fKey);

    /* RMSE op trainingsset (shrinked, klein bestand) */
    let sq = 0, c = 0;
    const step = Math.max(1, Math.floor(kIn.length / 80));
    for (let i = 0; i < kIn.length; i += step) {
      const o = klimaat.predict(kIn[i]);
      sq += (o[0] * 5 - kOut[i][0] * 5) ** 2; c++;
    }
    const rmse = c ? Math.round(Math.sqrt(sq / c) * 100) / 100 : null;
    const meta = load(deviceMetaKey(locKey), {});
    const info = {
      trained: true, samples: samples.length, sessions: (meta.sessions || 0) + 1,
      rmse, lastTrained: new Date().toISOString(),
    };
    save(deviceMetaKey(locKey), info);
    return info;
  }

  /** Voeg een geverifieerde sample toe (per datum én model één rij, met
     lead-tijd erbij — dat maakt de foutnet-features (model + lead) bruikbaar). */
  function addDeviceSample(locKey, date, model, v, err, lead) {
    const dsKey = `climora_devsamples_${locKey}`;
    const samples = load(dsKey, []);
    let row = samples.find(s => s.date === date && s.model === model);
    if (!row) {
      const safeLead = (lead != null && Number.isFinite(lead) && lead >= 1) ? lead : 1;
      row = { date, model, lead: safeLead, errTmax: null, errTmin: null, errPrecip: null };
      samples.push(row);
    }
    if (v === "tmax") row.errTmax = err;
    else if (v === "tmin") row.errTmin = err;
    else if (v === "precip") row.errPrecip = err;
    if (samples.length > 400) samples.splice(0, samples.length - 400);
    save(dsKey, samples);
  }

  /** Corrigeer dagvoorspellingen met het geleerde klimaatnet (systeemberichten)
     én schat de onzekerheid per dag met het foutnet (als dat getraind is). */
  function applyDeviceAI(locKey, daily) {
    const Neural = window.ClimoraNeural;
    if (!Neural || !Array.isArray(daily) || !daily.length) return daily;
    const meta = load(deviceMetaKey(locKey), {});
    if (!meta.trained) return daily;
    let net, foutNet = null;
    try {
      net = new Neural.MLP([3, 24, 24, 2], 2024);
      if (!Neural.loadWeights(net, `climora_device_klimaat_${locKey}`)) return daily;
      const fn = new Neural.MLP([12, 12, 1], 2025);
      if (Neural.loadWeights(fn, `climora_device_fout_${locKey}`)) foutNet = fn;
    } catch { return daily; }
    const today = todayStr();
    return daily.map((d, i) => {
      if (!d || !d.date || d.date < today) return d;
      const [sin, cos] = seasonFeat(d.date);
      const leadNorm = Math.min(1, Math.max(1, i + 1) / 16);
      const out = net.predict([leadNorm, sin, cos]);
      const corrT = Math.max(-2, Math.min(2, -out[0] * 5)) * 0.5;
      const corrM = Math.max(-2, Math.min(2, -out[1] * 5)) * 0.5;
      let uncertainty = null;
      if (foutNet) {
        /* foutnet-features: [lead, sin, cos, 5x model-one-hot (ecmwf), tmax, tmin, precip, 1] */
        const fOut = foutNet.predict([leadNorm, sin, cos, 1, 0, 0, 0, 0, 1, 0, 0, 1]);
        uncertainty = Math.round(Math.max(0.2, Math.min(5, fOut[0] * 5)) * 10) / 10;
      }
      return {
        ...d,
        tmax: d.tmax != null ? Math.round((d.tmax + corrT) * 10) / 10 : d.tmax,
        tmin: d.tmin != null ? Math.round((d.tmin + corrM) * 10) / 10 : d.tmin,
        _device: { corrT: Math.round(corrT * 10) / 10, corrM: Math.round(corrM * 10) / 10, uncertainty },
      };
    });
  }

  /** Explainable AI: vat modelconsensus, afwijkingen en geleerde voorkeur
     samen in één object — bedoeld voor uitleg in de UI (mag ook gebruikt
     worden zonder dat er al geleerde gewichten zijn). */
  function explainForecast(locKey, daily, models) {
    const wInfo = computeWeights(locKey);
    const entries = Object.entries(wInfo.weights).sort((a, b) => b[1] - a[1]);
    const topId = entries[0] ? entries[0][0] : "ecmwf_ifs025";
    const topWeightPct = Math.round(((entries[0] && entries[0][1]) || 0.22) * 100);
    let spreadC = null, outlierModel = null, outlierDeltaC = 0;
    if (Array.isArray(models) && models.length >= 2 && Array.isArray(daily) && daily.length) {
      const d0 = daily[0].date;
      const vals = [];
      for (const m of models) {
        if (!m || !m.daily || !m.daily.time) continue;
        const idx = m.daily.time.indexOf(d0);
        if (idx >= 0 && m.daily.temperature_2m_max[idx] != null) {
          vals.push({ id: m.modelId, name: MODEL_NAMES[m.modelId] || m.modelId, v: m.daily.temperature_2m_max[idx] });
        }
      }
      if (vals.length >= 2) {
        const mean = vals.reduce((s, x) => s + x.v, 0) / vals.length;
        spreadC = Math.round((Math.max(...vals.map(x => x.v)) - Math.min(...vals.map(x => x.v))) * 10) / 10;
        let maxAbs = 0;
        for (const x of vals) {
          const d = x.v - mean;
          if (Math.abs(d) > maxAbs) { maxAbs = Math.abs(d); outlierModel = x.name; outlierDeltaC = Math.round(d * 10) / 10; }
        }
      }
    }
    const agreement = spreadC == null ? "unknown" : spreadC < 1.5 ? "high" : spreadC <= 3.0 ? "moderate" : "low";
    return {
      topModel: MODEL_NAMES[topId] || topId,
      topWeightPct,
      learned: wInfo.learned,
      agreement,
      spreadC,
      outlierModel,
      outlierDeltaC,
      deviceTrained: getDeviceInfo(locKey).trained,
    };
  }

  function getDeviceInfo(locKey) {
    const meta = load(deviceMetaKey(locKey), {});
    const n = load(`climora_devsamples_${locKey}`, []).length;
    return { ...meta, pendingSamples: n, minSamples: DEV_MIN_SAMPLES, trained: !!meta.trained && n >= DEV_MIN_SAMPLES };
  }
  window.ClimoraCaptain = {
    recordPredictions, verifyAndLearn, getBias, getEnsembleBand, hasLearning,
    computeWeights, getInsights, getStats, MODEL_NAMES, DEFAULT_WEIGHTS,
    getQ, trainDeviceAI, addDeviceSample, applyDeviceAI, getDeviceInfo,
    getScoreboard, explainForecast, getAccuracyCompare,
  };
})();
