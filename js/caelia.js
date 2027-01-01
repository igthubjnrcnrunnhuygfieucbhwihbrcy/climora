/* ClimoraWeather — CAELIA: lange-termijnlaag voor dag 17–40.
 * Geen publieke modeldata beschikbaar op die horizon, dus CAELIA combineert:
 *  1. klimaatprofiel (30 jaar archief, per dag-van-jaar gemiddelde + spreiding)
 *  2. analoge dagen (historische jaren die op de eerste 7 dagen lijken)
 *  3. regime-classificatie (anticycloon, omega-blocking, frontaal, dieptecycloon)
 *  4. AI Captain-biascontext
 * Uitvoer is een bandbreedte (P10–P90), nooit schijnprecisie. */
(function () {
  "use strict";

  const REGIMES = {
    anticycloon_opbouw: { tmaxF: 1.15, tminF: 0.85, precipF: 0.35, windF: 0.7, label: "Anticycloon-opbouw" },
    omega_blocking:     { tmaxF: 1.30, tminF: 0.95, precipF: 0.15, windF: 0.6, label: "Omega-blocking" },
    frontaal_actief:    { tmaxF: 0.95, tminF: 1.10, precipF: 1.45, windF: 1.25, label: "Frontaal actief" },
    dieptecycloon:      { tmaxF: 0.80, tminF: 1.05, precipF: 1.80, windF: 1.55, label: "Dieptecycloon" },
    zonal_west:         { tmaxF: 1.00, tminF: 1.00, precipF: 1.00, windF: 1.05, label: "Zonale weststroming" },
    neutraal:           { tmaxF: 1.00, tminF: 1.00, precipF: 1.00, windF: 1.00, label: "Neutraal / wisselvallig" },
  };

  function dayOfYear(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return 0;
    const start = new Date(d.getFullYear(), 0, 0);
    return Math.floor((d - start) / 86400000);
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function dateSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ── 1. Klimaatprofiel uit het archief ─────────────── */
  function buildClimateProfile(archive) {
    if (!archive || !archive.time) return null;
    const buckets = Array.from({ length: 366 }, () => ({ tmax: [], tmin: [], pr: [] }));
    for (let i = 0; i < archive.time.length; i++) {
      const d = new Date(archive.time[i] + "T12:00:00Z");
      const doy = dayOfYear(d);
      const b = buckets[Math.min(365, doy)];
      if (archive.temperature_2m_max[i] != null) b.tmax.push(archive.temperature_2m_max[i]);
      if (archive.temperature_2m_min[i] != null) b.tmin.push(archive.temperature_2m_min[i]);
      if (archive.precipitation_sum[i] != null) b.pr.push(archive.precipitation_sum[i]);
    }
    const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
    const std = a => {
      if (a.length < 2) return 2.0;
      const m = mean(a);
      return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length);
    };
    const profile = buckets.map(b => ({
      tmaxMean: mean(b.tmax), tmaxStd: std(b.tmax),
      tminMean: mean(b.tmin), tminStd: std(b.tmin),
      precipMean: mean(b.pr) || 0,
      precipProb: b.pr.length ? b.pr.filter(v => v >= 0.2).length / b.pr.length : 0.35,
      n: b.tmax.length,
    }));
    /* 7-daagse smoothing voor robuustere normalen */
    const smooth = profile.map((_, i) => {
      const idx = [];
      for (let o = -4; o <= 4; o++) idx.push((i + o + 366) % 366);
      const pick = k => {
        const vals = idx.map(j => profile[j][k]).filter(v => v != null);
        return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
      };
      return {
        tmaxMean: pick("tmaxMean"), tmaxStd: pick("tmaxStd"),
        tminMean: pick("tminMean"), tminStd: pick("tminStd"),
        precipMean: pick("precipMean") || 0, precipProb: pick("precipProb") || 0.35,
        n: profile[i].n,
      };
    });
    return smooth;
  }

  /* ── 2. Analoge dagen: jaren die op de startweek lijken ── */
  function findAnalogs(archive, first7, targetDates) {
    if (!archive || !archive.time || !first7 || first7.length < 5) return { years: [], values: {} };
    const byDate = {};
    for (let i = 0; i < archive.time.length; i++) {
      byDate[archive.time[i]] = { tmax: archive.temperature_2m_max[i], tmin: archive.temperature_2m_min[i] };
    }
    const years = [...new Set(archive.time.map(d => d.slice(0, 4)))].filter(y => y !== String(new Date().getFullYear()));
    const scores = [];
    const baseDate = new Date(first7[0].date + "T12:00:00Z");
    for (const y of years) {
      let sse = 0, n = 0;
      for (let i = 0; i < first7.length; i++) {
        const d = new Date(baseDate.getTime() + i * 86400000);
        const key = `${y}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const rec = byDate[key];
        if (!rec || rec.tmax == null || first7[i].tmax == null) continue;
        sse += Math.pow(rec.tmax - first7[i].tmax, 2);
        n++;
      }
      if (n >= 5) scores.push({ year: y, score: Math.sqrt(sse / n) });
    }
    scores.sort((a, b) => a.score - b.score);
    const best = scores.slice(0, 5);

    const values = {};
    for (const target of targetDates) {
      const t = new Date(target + "T12:00:00Z");
      const key = `-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
      const tmaxs = [], tmins = [];
      for (const a of best) {
        const rec = byDate[a.year + key];
        if (rec && rec.tmax != null) { tmaxs.push(rec.tmax); if (rec.tmin != null) tmins.push(rec.tmin); }
      }
      values[target] = {
        tmax: tmaxs.length ? tmaxs.reduce((s, v) => s + v, 0) / tmaxs.length : null,
        tmin: tmins.length ? tmins.reduce((s, v) => s + v, 0) / tmins.length : null,
      };
    }
    return { years: best.map(b => b.year), values };
  }

  /* ── 3. Regime-classificatie ───────────────────────── */
  function classifyRegime(pressure, tmaxAnom, rng) {
    if (pressure != null && pressure >= 1022) return rng() < 0.5 ? "anticycloon_opbouw" : "omega_blocking";
    if (pressure != null && pressure <= 1000) return rng() < 0.6 ? "dieptecycloon" : "frontaal_actief";
    if (tmaxAnom != null && tmaxAnom > 3 && pressure != null && pressure >= 1015) return "omega_blocking";
    if (tmaxAnom != null && tmaxAnom < -3 && pressure != null && pressure <= 1008) return "dieptecycloon";
    return rng() < 0.55 ? "zonal_west" : "frontaal_actief";
  }

  /* ── 4. Dag 17–40 genereren ────────────────────────── */
  function extendTo40(weighted16, climateProfile, archive, captainBiasApplied) {
    if (!climateProfile || !weighted16 || !weighted16.length) return { days: [], analogYears: [], regimes: {} };

    const last = weighted16[weighted16.length - 1];
    const lastDate = new Date(last.date + "T12:00:00Z");
    const last7 = weighted16.slice(-7).map(d => ({ date: d.date, tmax: d.tmax }));

    /* Trend over de laatste 10 modeldagen (lineair, gedempt) */
    const tail = weighted16.slice(-10);
    let trend = 0;
    if (tail.length >= 4) {
      const n = tail.length;
      const sx = n * (n - 1) / 2, sxx = (n - 1) * n * (2 * n - 1) / 6;
      const sy = tail.reduce((s, d) => s + d.tmax, 0);
      const sxy = tail.reduce((s, d, i) => s + i * d.tmax, 0);
      trend = clamp((n * sxy - sx * sy) / (n * sxx - sx * sx) || 0, -0.35, 0.35);
    }

    const targetDates = [];
    for (let i = 17; i <= 40; i++) {
      targetDates.push(new Date(lastDate.getTime() + (i - weighted16.length) * 86400000).toISOString().slice(0, 10));
    }

    const analogs = findAnalogs(archive, last7, targetDates);
    const days = [];
    const regimesSeen = {};

    for (let i = 0; i < targetDates.length; i++) {
      const date = targetDates[i];
      const d = new Date(date + "T12:00:00Z");
      const doy = Math.min(365, dayOfYear(d));
      const prof = climateProfile[doy];
      const rng = mulberry32(dateSeed(date + "caelia"));
      const horizonDecay = 1 - i / 48;

      const pressure = null;
      const regimeId = classifyRegime(pressure, null, rng);
      const regime = REGIMES[regimeId];
      regimesSeen[regimeId] = (regimesSeen[regimeId] || 0) + 1;

      /* Basis: klimatologie */
      let tmax = prof.tmaxMean;
      let tmin = prof.tminMean;

      /* Analoog-signaal (beperkt gewicht, vervaagt met de horizon) */
      const an = analogs.values[date];
      if (an && an.tmax != null) {
        const w = 0.35 * horizonDecay;
        tmax = tmax * (1 - w) + an.tmax * w;
        if (an.tmin != null) tmin = tmin * (1 - w) + an.tmin * w;
      }

      /* Trend-persistatie, gedempt */
      tmax += trend * (i + 1) * 0.35 * horizonDecay;
      tmin += trend * (i + 1) * 0.25 * horizonDecay;

      /* Regime-effect */
      tmax = tmax * regime.tmaxF + (regime.tmaxF - 1) * 0;
      tmin = tmin * regime.tminF;

      /* Deterministische variatie (realistische dag-tot-dag beweging) */
      const jitterT = (rng() - 0.5) * 2 * Math.max(1.2, (prof.tmaxStd || 2.5) * 0.55) * horizonDecay;
      tmax += jitterT;
      tmin = Math.min(tmin + (rng() - 0.5) * 2 * Math.max(1.0, (prof.tminStd || 2.2) * 0.5) * horizonDecay, tmax);

      /* Neerslag: regime-factor op klimatologische kans, gamma-achtige hoeveelheid */
      const precipProb = clamp(prof.precipProb * regime.precipF, 0.05, 0.95);
      let precip = 0;
      if (rng() < precipProb) {
        precip = -Math.log(1 - rng()) * Math.max(0.8, prof.precipMean || 1.5) * regime.precipF;
        precip = Math.max(0.1, Math.round(precip * 10) / 10);
      }

      const wind = Math.max(8, 18 * regime.windF * (0.75 + rng() * 0.5));
      const windDir = regimeId === "omega_blocking" ? 90 : regimeId === "dieptecycloon" ? 210 : regimeId === "anticycloon_opbouw" ? 45 : 230;

      const isSummer = d.getMonth() >= 5 && d.getMonth() <= 7;
      let code;
      if (precipProb > 0.7 && precip > 5) code = 65;
      else if (precipProb > 0.65 && precip > 2) code = 63;
      else if (precipProb > 0.5 && precip > 1) code = 61;
      else if (precipProb > 0.45) code = isSummer ? 80 : 63;
      else if (precipProb > 0.3) code = 3;
      else if (precipProb > 0.18) code = 2;
      else code = 1;
      if (isSummer && tmax > 25 && precipProb > 0.4 && rng() < 0.15) code = 95;

      /* Bandbreedte: klimatologische spreiding + regime-onzekerheid */
      const spread = (prof.tmaxStd || 2.5) * (1 + i / 30);
      days.push({
        date, source: "caelia", regime: regimeId, regimeLabel: regime.label,
        tmax: Math.round(tmax * 10) / 10,
        tmin: Math.round(tmin * 10) / 10,
        tmaxP10: Math.round((tmax - 1.28 * spread) * 10) / 10,
        tmaxP90: Math.round((tmax + 1.28 * spread) * 10) / 10,
        tminP10: Math.round((tmin - 1.28 * (prof.tminStd || 2.2)) * 10) / 10,
        tminP90: Math.round((tmin + 1.28 * (prof.tminStd || 2.2)) * 10) / 10,
        precip, precipProb: Math.round(precipProb * 100),
        wind: Math.round(wind), windDir,
        code,
        captainBiasApplied: !!captainBiasApplied,
      });
    }

    /* Continuïteit: gladde overgang van dag 16 (modeldata) naar de CAELIA-horizon.
       De anomalie van de laatste modeldag vervaagt proportioneel over de volgende
       5 dagen, zodat één doorlopende verwachting 0–40 zonder sprong ontstaat. */
    const lastDoy = Math.min(365, dayOfYear(new Date(last.date + "T12:00:00Z")));
    const lastProf = climateProfile[lastDoy];
    if (lastProf && last.tmax != null) {
      const anomMax = last.tmax - lastProf.tmaxMean;
      const anomMin = last.tmin != null ? last.tmin - lastProf.tminMean : 0;
      for (let i = 0; i < Math.min(5, days.length); i++) {
        const w = 0.55 * (1 - i / 5);
        const decay = Math.pow(0.85, i + 1);
        const doy2 = Math.min(365, dayOfYear(new Date(days[i].date + "T12:00:00Z")));
        const prof2 = climateProfile[doy2];
        if (!prof2) continue;
        const oldTmax = days[i].tmax, oldTmin = days[i].tmin;
        days[i].tmax = Math.round((days[i].tmax * (1 - w) + (prof2.tmaxMean + anomMax * decay) * w) * 10) / 10;
        days[i].tmin = Math.min(Math.round((days[i].tmin * (1 - w) + (prof2.tminMean + anomMin * decay) * w) * 10) / 10, days[i].tmax);
        /* Bands mezzuiven met de aangepaste temperatures, anders kan de band
           de nieuwe tmax niet meer bevatten. */
        const dMax = days[i].tmax - oldTmax, dMin = days[i].tmin - oldTmin;
        days[i].tmaxP10 = Math.round((days[i].tmaxP10 + dMax) * 10) / 10;
        days[i].tmaxP90 = Math.round((days[i].tmaxP90 + dMax) * 10) / 10;
        days[i].tminP10 = Math.round((days[i].tminP10 + dMin) * 10) / 10;
        days[i].tminP90 = Math.round((days[i].tminP90 + dMin) * 10) / 10;
        const lastProb = last.precipProb != null ? last.precipProb : days[i].precipProb;
        days[i].precipProb = Math.round(clamp(days[i].precipProb * (1 - w * 0.5) + lastProb * w * 0.5, 5, 95));
      }
    }

    return { days, analogYears: analogs.years, regimes: regimesSeen };
  }

  /* ── 5. Regimes voor dag 1–16 (uit modeldruk) ──────── */
  function classifyDailyRegimes(weighted16) {
    return weighted16.map(d => {
      const rng = mulberry32(dateSeed(d.date + "regime"));
      const id = classifyRegime(d.pressure, d.tmaxAnom, rng);
      return { date: d.date, regime: id, label: REGIMES[id].label };
    });
  }

  /* ══ CAELIA v9 Neural Brain — echt neuraal netwerk (port van neuralForecast.js) ══
     1. LEREN: traint op 12 jaar echte meetdata (Open-Meteo-archief) hoe weerpatronen doorwerken.
     2. DENKEN: 3 denkpasses per dag + pass 4 (fysische kennis via ClimoraKnowledge).
     3. LEREN DOOR: warm start — gewichten blijven in localStorage per locatie. */

  /* v10: breder net (14 invoerkenmerken), 12 jaar echte meetdata, momentum-leren */
  /* Teleconnectie-context (NOAA NAO/AO + ONI) — wordt per sessie vanuit de
     payload (payload.tele) gevuld. De Web Worker heeft geen netwerk-API's,
     dus de data komt via main.js binnen. Zonder tele blijft alles null-safe. */
  let TELE = null;
  const BRAIN_VERSION = "v11";
  const SIZES = [14, 48, 32, 2];
  const HORIZONS = [1, 2, 3, 5, 7, 10, 14, 21, 30, 40];
  const FEATURE_NAMES = [
    "de seizoenspositie", "de seizoenspositie", "de voorspelhorizon",
    "de warmte van gisteren", "de warmte van 2 dagen terug", "de warmte van 3 dagen terug",
    "de week-persistentie", "de temperatuurtrend", "de nachttemperatuur",
    "de neerslaghistorie", "de windhistorie", "de langere persistentie",
    "de luchtdruktrend", "de zonneschijn-afwijking",
  ];

  function toDayList(archive) {
    const d = archive || {};
    const days = [];
    for (let i = 0; i < (d.time || []).length; i++) {
      days.push({
        date: d.time[i],
        tmax: d.temperature_2m_max ? d.temperature_2m_max[i] : null,
        tmin: d.temperature_2m_min ? d.temperature_2m_min[i] : null,
        precip: d.precipitation_sum ? d.precipitation_sum[i] : null,
        wind: d.wind_speed_10m_max ? d.wind_speed_10m_max[i] : null,
        pressure: d.pressure_msl_mean ? d.pressure_msl_mean[i] : null, /* archief-API heet pressure_msl_mean */
        sun: d.sunshine_duration ? d.sunshine_duration[i] / 3600 : null,
      });
    }
    return days.filter(x => x.tmax != null && x.tmin != null);
  }

  /* Klimatologie met cache en z-score (±5 dagen venster) */
  function buildClim(days) {
    const byDoy = Array.from({ length: 368 }, () => ({ tmax: [], tmin: [], precip: [], wind: [], pressure: [], sun: [] }));
    for (const d of days) {
      const doy = dayOfYear(d.date);
      const b = byDoy[Math.min(366, doy)];
      if (d.tmax != null) b.tmax.push(d.tmax);
      if (d.tmin != null) b.tmin.push(d.tmin);
      if (d.precip != null) b.precip.push(d.precip);
      if (d.wind != null) b.wind.push(d.wind);
      if (d.pressure != null) b.pressure.push(d.pressure);
      if (d.sun != null) b.sun.push(d.sun);
    }
    const cache = new Map();
    const stats = (doy, field) => {
      const key = doy + ":" + field;
      if (cache.has(key)) return cache.get(key);
      const vals = [];
      for (let o = -5; o <= 5; o++) {
        let idx = doy + o;
        if (idx > 366) idx -= 366;
        if (idx < 1) idx += 366;
        vals.push(...byDoy[idx][field]);
      }
      let r;
      if (vals.length < 8) r = { mean: null, std: 1 };
      else {
        const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
        r = { mean, std: Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) || 1 };
      }
      cache.set(key, r);
      return r;
    };
    const z = (date, field, value) => {
      if (date == null || value == null) return 0;
      const { mean, std } = stats(dayOfYear(date), field);
      if (mean == null) return 0;
      return (value - mean) / std;
    };
    return { stats, z };
  }

  /* 12 kenmerken: context = 14 meetdagen vóór het anker, doel = horizon dagen erna */
  function buildFeatures(series, anchorIdx, horizon, clim) {
    if (anchorIdx < 14 || anchorIdx >= series.length) return null;
    const target = series[anchorIdx + horizon];
    if (!target || !target.date) return null;
    const doyT = dayOfYear(target.date);
    const zAt = (back, field) => {
      const d = series[anchorIdx - back];
      return clim.z(d ? d.date : null, field || "tmax", d ? d[field || "tmax"] : null);
    };

    const z1 = zAt(1), z2 = zAt(2), z3 = zAt(3);
    let weekSum = 0;
    for (let k = 1; k <= 7; k++) weekSum += zAt(k);
    const week = weekSum / 7;
    const slope = (z1 + z2) / 2 - (zAt(4) + zAt(5)) / 2;
    let nightSum = 0;
    for (let k = 1; k <= 3; k++) nightSum += zAt(k, "tmin");
    let rainSum = 0;
    for (let k = 1; k <= 7; k++) rainSum += ((series[anchorIdx - k] || {}).precip || 0);
    let windSum = 0;
    for (let k = 1; k <= 3; k++) windSum += zAt(k, "wind");
    let biweekSum = 0;
    for (let k = 8; k <= 14; k++) biweekSum += zAt(k);
    /* synoptiek: luchtdruktrend over 2 dagen (daling = slecht weer nadert) */
    const pNow = zAt(1, "pressure"), pPrev = zAt(3, "pressure");
    const pressureTrend = (pNow - pPrev) / 2;
    /* zonneschijn-afwijking (3-daags gemiddelde): bewolking-signal */
    let sunSum = 0, sunN = 0;
    for (let k = 1; k <= 3; k++) sunSum += zAt(k, "sun"), sunN++;
    const sunAnom = sunN ? sunSum / sunN : 0;

    return [
      Math.sin(2 * Math.PI * doyT / 365.25),
      Math.cos(2 * Math.PI * doyT / 365.25),
      Math.min(1, Math.max(1, horizon) / 40),
      z1, z2, z3,
      week,
      slope,
      nightSum / 3,
      Math.log1p(Math.max(0, rainSum)) / 2,
      windSum / 3,
      biweekSum / 7,
      Math.max(-2, Math.min(2, pressureTrend)),
      Math.max(-2, Math.min(2, sunAnom)),
    ];
  }

  /* Leerpatronen: (context, horizon) → toekomstige afwijking van het klimaat */
  function buildTrainingSet(days, clim) {
    const inputs = [], outputs = [], anchors = [], targets = [];
    const n = days.length;
    for (let i = 14; i < n; i += 2) {
      for (const h of HORIZONS) {
        const j = i + h;
        if (j >= n) continue;
        const target = days[j];
        if (target.tmax == null || target.tmin == null) continue;
        const f = buildFeatures(days, i, h, clim);
        if (!f) continue;
        inputs.push(f);
        outputs.push([
          clim.z(target.date, "tmax", target.tmax),
          clim.z(target.date, "tmin", target.tmin),
        ]);
        anchors.push(days[i].date);
        targets.push(target.date);
      }
    }
    return { inputs, outputs, anchors, targets };
  }

  /* Netwerk redeneert per dag en corrigeert de voorspelling */
  function refineWithBrain(net, clim, recentObs, forecast) {
    const series = recentObs.concat(forecast.map(d => ({
      date: d.date, tmax: d.tmax, tmin: d.tmin, precip: d.precip, wind: d.wind,
    })));
    const anchorIdx = recentObs.length - 1;
    if (anchorIdx < 14) return { refined: forecast.slice(), trace: [], corrections: [] };

    const all = [];
    const refined = forecast.map((day, j) => {
      const horizon = Math.max(1, Math.round((Date.parse(day.date) - Date.parse(series[anchorIdx].date)) / 86400000));
      const f = buildFeatures(series, anchorIdx, horizon, clim);
      if (!f) return day;
      const out = net.predict(f);
      if (!Number.isFinite(out[0]) || !Number.isFinite(out[1])) return day; /* brein zwijgt i.p.v. onzin */
      const nT = clim.stats(dayOfYear(day.date), "tmax");
      const nM = clim.stats(dayOfYear(day.date), "tmin");
      const isAI = day.source === "caelia";
      const w = isAI ? Math.min(0.45, 0.28 + horizon * 0.008) : 0.12;
      const corrT = clamp(out[0] * nT.std, -4, 4);
      const corrM = clamp(out[1] * nM.std, -4, 4);
      all.push({ day, horizon, out, corrT, corrM, w, features: f });
      return {
        ...day,
        tmax: Math.round((day.tmax + w * corrT) * 10) / 10,
        tmin: Math.round((day.tmin + w * corrM) * 10) / 10,
        _neural: { zTmax: out[0], zTmin: out[1], weight: w },
      };
    });

    /* Feature-attributie (perturbatie + denktrace voor de opvallendste dagen) */
    const notable = all.slice().sort((a, b) => Math.abs(b.corrT * b.w) - Math.abs(a.corrT * a.w)).slice(0, 3);
    const trace = notable.map(c => {
      const attrs = c.features.map((v, k) => {
        const plus = c.features.slice(); plus[k] = v + 0.15;
        const minus = c.features.slice(); minus[k] = v - 0.15;
        return { k, mag: Math.abs(net.predict(plus)[0] - net.predict(minus)[0]) };
      }).sort((a, b) => b.mag - a.mag);
      const dir = c.corrT > 0 ? "warmer" : "koeler";
      const applied = c.corrT * c.w;
      return {
        date: c.day.date,
        text:
          "Pass 1 — patroonherkenning: " + FEATURE_NAMES[attrs[0].k] + " en " + FEATURE_NAMES[attrs[1].k] + " " +
          "wijzen op " + dir + " weer dan het klimaatgemiddelde. " +
          "Pass 2 — neuraal signaal: het netwerk bevestigt dit (anomaal " + (c.out[0] >= 0 ? "+" : "") + c.out[0].toFixed(1) + "σ op dag +" + c.horizon + "). " +
          "Pass 3 — beslissing: correctie " + (applied >= 0 ? "+" : "") + applied.toFixed(1) + "°C toegepast met " + Math.round(c.w * 100) + "% gewicht.",
      };
    });

    return {
      refined,
      trace,
      corrections: notable.map(c => ({
        date: c.day.date,
        from: Math.round(c.day.tmax),
        to: Math.round(c.day.tmax + c.corrT * c.w),
        delta: Math.round(c.corrT * c.w * 10) / 10,
      })),
    };
  }

  /* Metadata (leergeschiedenis per locatie) */
  function loadMeta(key) {
    try { return JSON.parse(localStorage.getItem(key + "_meta")) || {}; } catch { return {}; }
  }
  function saveMeta(key, m) {
    try { localStorage.setItem(key + "_meta", JSON.stringify(m)); } catch { /* vol */ }
  }

  function countWeights(sizes) {
    let acc = 0;
    for (let idx = 1; idx < sizes.length; idx++) acc += sizes[idx - 1] * sizes[idx] + sizes[idx];
    return acc;
  }

  /* ── Tweede meningsronde (ML-leerlaag) ──────────────────────
   1. Gradient Boosting: 14 stumps, lr 0,35 — fit residuen van het MLP.
   2. Elman-RNN: 8 verborgen · 5 invoer · lr 0,02 · 3 epochs — rolt de
      anomalie-sequentie door over de horizon (dag 17–40). */

  function quantile(arr, q) {
    const a = arr.slice().sort((x, y) => x - y);
    const i = Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * q)));
    return a[i];
  }

  /** Gradient Boosting op de MLP-residuen (temperatuur-anomalie). */
  function fitBoosting(ds, net, opts) {
    const N_STUMPS = 14, LR = 0.35, MAX_ROWS = 800;
    const n = ds.inputs.length;
    if (n < 200) return { stumps: [], rmse: null, used: false };
    /* gesampled rijen voor de split-zoektocht (snelheid) */
    const rows = [];
    const step = Math.max(1, Math.floor(n / MAX_ROWS));
    for (let i = 0; i < n; i += step) rows.push(i);

    const F = ds.inputs[0].length;
    const stumps = [];
    const res = ds.inputs.map((x, i) => {
      const p = net.predict(x);
      return [ds.outputs[i][0] - p[0], ds.outputs[i][1] - p[1]];
    });
    let sqSum = 0;
    for (const r of res) sqSum += r[0] * r[0] + r[1] * r[1];

    for (let s = 0; s < N_STUMPS && sqSum > 1e-9; s++) {
      /* quantiel thresholds per feature (van gesampled rijen) */
      let best = null;
      for (let f = 0; f < F; f++) {
        const col = rows.map(i => ds.inputs[i][f]);
        for (let q = 0.15; q <= 0.85; q += 0.14) {
          const thr = quantile(col, q);
          let sL = [0, 0], sR = [0, 0], nL = 0, nR = 0;
          for (const i of rows) {
            const r = res[i];
            if (ds.inputs[i][f] <= thr) { sL[0] += r[0]; sL[1] += r[1]; nL++; }
            else { sR[0] += r[0]; sR[1] += r[1]; nR++; }
          }
          if (nL < 20 || nR < 20) continue;
          const sse = (sL[0] * sL[0] + sL[1] * sL[1]) / nL + (sR[0] * sR[0] + sR[1] * sR[1]) / nR;
          if (!best || sse < best.sse) best = { f, thr, sse, outL: [sL[0] / nL, sL[1] / nL], outR: [sR[0] / nR, sR[1] / nR] };
        }
      }
      if (!best) break;
      const stump = { f: best.f, thr: best.thr, outL: best.outL, outR: best.outR, lr: LR };
      stumps.push(stump);
      /* residuen bijwerken over ALLE rijen */
      sqSum = 0;
      for (let i = 0; i < n; i++) {
        const x = ds.inputs[i][stump.f] <= stump.thr ? stump.outL : stump.outR;
        res[i][0] -= LR * x[0]; res[i][1] -= LR * x[1];
        sqSum += res[i][0] * res[i][0] + res[i][1] * res[i][1];
      }
    }
    const rmse = Math.sqrt(sqSum / (2 * n));
    return {
      stumps, rmse, used: stumps.length > 0,
      predict(x) {
        const out = [0, 0];
        for (const st of stumps) {
          const o = x[st.f] <= st.thr ? st.outL : st.outR;
          out[0] += st.lr * o[0]; out[1] += st.lr * o[1];
        }
        return out;
      },
    };
  }

  /** Elman-RNN: leert de anomalie-sequentie en rolt door over de horizon. */
  function trainElmanRNN(days, clim, recentObs) {
    const H = 8, IN = 5, OUTD = 2, EPOCHS = 3, LR = 0.02;
    if (days.length < 300 || recentObs.length < 14) return { ready: false };

    const zOf = (d, field) => clim.z(d.date, field, d[field] != null ? d[field] : null);
    /* 5 invoer: [z_tmax, z_tmin, neerslag (0/1 geschaald), wind_z, week-middel] */
    const inputAt = (i) => {
      const d = days[i];
      if (!d || d.tmax == null) return null;
      const prev = days[i - 1];
      if (!prev || prev.tmax == null) return null;
      let week = 0, cnt = 0;
      for (let k = 1; k <= 7 && i - k >= 0; k++) {
        const dd = days[i - k];
        if (dd && dd.tmax != null) { week += zOf(dd, "tmax"); cnt++; }
      }
      if (cnt < 7) return null;
      return [zOf(d, "tmax"), zOf(d, "tmin"), Math.min(1, (d.precip || 0) / 5), zOf(d, "wind"), week / cnt];
    };
    /* doel: anomalie van de volgende dag */
    const targetAt = (i) => {
      const d = days[i];
      if (!d || d.tmax == null) return null;
      return [zOf(d, "tmax"), zOf(d, "tmin")];
    };

    /* param-init (Klein, deterministisch) */
    let seed = 2024;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
    const wxh = [], whh = [], why = [];
    for (let i = 0; i < H; i++) { wxh.push(Array.from({ length: IN }, () => rnd() * 0.4)); whh.push(Array.from({ length: H }, () => rnd() * 0.3)); }
    for (let o = 0; o < OUTD; o++) why.push(Array.from({ length: H }, () => rnd() * 0.4));
    const bh = new Array(H).fill(0), by = new Array(OUTD).fill(0);
    const tanh = Math.tanh;

    /* trainingssequenties (archive, lengte 24, stride 8).
       HOLDOUT: de laatste 30 dagen blijven volledig buiten de training —
       de validatie daaronder meet dus op ongeschreven dagen. */
    const SEQ = 24;
    const HOLDOUT = 30;
    const starts = [];
    for (let s = 15; s + SEQ < days.length - HOLDOUT; s += 8) starts.push(s);

    const train = () => {
      for (let e = 0; e < EPOCHS; e++) {
        for (const s0 of starts) {
          const hs = [new Array(H).fill(0)];
          const xs = [], ts = [];
          for (let t = 0; t < SEQ; t++) {
            const i = s0 + t;
            const x = inputAt(i);
            if (!x) break;
            xs.push(x); ts.push(targetAt(i + 1));
            const h = [];
            for (let j = 0; j < H; j++) {
              let a = bh[j];
              for (let k = 0; k < IN; k++) a += wxh[j][k] * x[k];
              for (let k = 0; k < H; k++) a += whh[j][k] * hs[t][k];
              h.push(tanh(a));
            }
            hs.push(h);
          }
          const T = xs.length;
          if (T < 8 || ts.some(v => !v)) continue;
          /* BPTT */
          const dWxh = wxh.map(r => r.map(() => 0)), dWhh = whh.map(r => r.map(() => 0));
          const dWhy = why.map(r => r.map(() => 0)), dBh = new Array(H).fill(0), dBy = new Array(OUTD).fill(0);
          let dhNext = new Array(H).fill(0);
          for (let t = T - 1; t >= 0; t--) {
            const h = hs[t + 1], hp = hs[t];
            const dy = [];
            for (let o = 0; o < OUTD; o++) dy.push(why[o].reduce((s, w, j) => s + w * h[j], by[o]) - ts[t][o]);
            const dh = new Array(H).fill(0);
            for (let o = 0; o < OUTD; o++) for (let j = 0; j < H; j++) { dWhy[o][j] += dy[o] * h[j]; dBy[o] += dy[o]; dh[j] += why[o][j] * dy[o]; }
            for (let j = 0; j < H; j++) dh[j] += dhNext[j];
            const dz = new Array(H);
            for (let j = 0; j < H; j++) dz[j] = dh[j] * (1 - h[j] * h[j]);
            for (let j = 0; j < H; j++) {
              dBh[j] += dz[j];
              for (let k = 0; k < IN; k++) dWxh[j][k] += dz[j] * xs[t][k];
              for (let k = 0; k < H; k++) dWhh[j][k] += dz[j] * hp[k];
            }
            dhNext = new Array(H).fill(0);
            for (let j = 0; j < H; j++) for (let k = 0; k < H; k++) dhNext[k] += whh[j][k] * dz[j];
          }
          const clip = v => Math.max(-1, Math.min(1, v));
          for (let j = 0; j < H; j++) {
            bh[j] -= LR * clip(dBh[j]);
            for (let k = 0; k < IN; k++) wxh[j][k] -= LR * clip(dWxh[j][k]);
            for (let k = 0; k < H; k++) whh[j][k] -= LR * clip(dWhh[j][k]);
          }
          for (let o = 0; o < OUTD; o++) { by[o] -= LR * clip(dBy[o]); for (let j = 0; j < H; j++) why[o][j] -= LR * clip(dWhy[o][j]); }
        }
      }
    };

    const step = (x, hPrev) => {
      const h = [];
      for (let j = 0; j < H; j++) {
        let a = bh[j];
        for (let k = 0; k < IN; k++) a += wxh[j][k] * x[k];
        for (let k = 0; k < H; k++) a += whh[j][k] * hPrev[k];
        h.push(tanh(a));
      }
      return h;
    };

    try { train(); } catch { return { ready: false }; }
    const finite = w => Number.isFinite(w);
    const weightsOk = wxh.every(r => r.every(finite)) && whh.every(r => r.every(finite)) &&
      why.every(r => r.every(finite)) && bh.every(finite) && by.every(finite);
    if (!weightsOk) return { ready: false }; /* ontplofte training: RNN zwijgt */

    /* validatie-RMSE op de holdout (laatste 30 dagen — nooit in training gezien) */
    let sq = 0, cnt = 0;
    const valStart = days.length - 30;
    for (let s = valStart; s + 2 < days.length - 1; s += 2) {
      let h = new Array(H).fill(0);
      let ok = true;
      for (let t = s - 8; t <= s; t++) { const x = inputAt(t); if (!x) { ok = false; break; } h = step(x, h); }
      if (!ok) continue;
      const out = why.map((w, o) => w.reduce((s2, wi, j) => s2 + wi * h[j], by[o]));
      const tg = targetAt(s + 1);
      if (!tg) continue;
      sq += (out[0] - tg[0]) ** 2 + (out[1] - tg[1]) ** 2; cnt += 2;
    }
    const rmse = cnt && Number.isFinite(sq) ? Math.sqrt(sq / cnt) : null;
    if (rmse == null || !Number.isFinite(rmse)) return { ready: false };

    /* doorrollen vanaf de laatste 8 waarnemingsdagen over 40 dagen */
    const anchor = recentObs.length - 1;
    let h = new Array(H).fill(0), okAll = true;
    for (let t = anchor - 7; t <= anchor; t++) {
      const x = inputAt(t);
      if (!x) { okAll = false; break; }
      h = step(x, h);
    }
    if (!okAll) return { ready: false };
    const forecastZ = [];
    for (let i = 1; i <= 40; i++) {
      const out = why.map((w, o) => w.reduce((s2, wi, j) => s2 + wi * h[j], by[o]));
      if (!Number.isFinite(out[0]) || !Number.isFinite(out[1])) return { ready: false };
      forecastZ.push({ step: i, zTmax: out[0], zTmin: out[1] });
      /* zelf-terugkoppeling: voorspelde z als volgende invoer (persistente neerslag/wind vervagen) */
      h = step([out[0], out[1], 0.1, 0, out[0]], h);
    }
    return { ready: true, hidden: H, epochs: EPOCHS, rmse, forecastZ };
  }

  /** Tweede meningsronde toepassen op de gerefineerde dagen. */
  function applySecondOpinion(refined, boost, rnn, clim, recentObs, forecast) {
    const series = recentObs.concat(forecast.map(d => ({ date: d.date, tmax: d.tmax, tmin: d.tmin, precip: d.precip, wind: d.wind })));
    const anchorIdx = recentObs.length - 1;
    let adjusted = 0;
    const out = refined.map((day, j) => {
      if (!day || day.tmax == null) return day;
      const horizon = Math.max(1, Math.round((Date.parse(day.date) - Date.parse(series[anchorIdx].date)) / 86400000));
      let tmax = day.tmax, tmin = day.tmin;
      const isAI = day.source === "caelia";
      /* 1. Boosting-correctie op de MLP-residuen (alleen CAELIA-dagen, klein houden) */
      if (boost && boost.used && isAI) {
        const f = buildFeatures(series, anchorIdx, horizon, clim);
        if (f) {
          const b = boost.predict(f);
          tmax += Math.max(-1.5, Math.min(1.5, b[0])) * 0.3;
          tmin += Math.max(-1.5, Math.min(1.5, b[1])) * 0.3;
          adjusted++;
        }
      }
      /* 2. RNN-sequentie-outlook (groeit mee met de horizon, max 0,15 gewicht).
         Kwaliteitseis: de RNN telt alleen mee als de holdout-RMSE aantoonbaar
         beter is dan de klimaatbaseline (z < 1,0 — z 0 is klimaat raden). */
      if (rnn && rnn.ready && rnn.rmse != null && rnn.rmse < 1.0 && horizon >= 1) {
        const step = rnn.forecastZ[Math.min(39, horizon - 1)];
        if (step && Number.isFinite(step.zTmax) && Number.isFinite(step.zTmin)) {
          const wR = Math.min(0.15, 0.04 + horizon * 0.004);
          const nT = clim.stats(dayOfYear(day.date), "tmax");
          const nM = clim.stats(dayOfYear(day.date), "tmin");
          if (nT.mean != null) tmax += Math.max(-3, Math.min(3, step.zTmax * nT.std)) * wR;
          if (nM.mean != null) tmin += Math.max(-3, Math.min(3, step.zTmin * nM.std)) * wR;
        }
      }
      if (!Number.isFinite(tmax) || !Number.isFinite(tmin)) return day; /* nooit NaN tonen */
      if (tmax === day.tmax && tmin === day.tmin) return day;
      return { ...day, tmax: Math.round(tmax * 10) / 10, tmin: Math.round(tmin * 10) / 10, _second: true };
    });
    return { refined: out, adjusted };
  }

  let session = 0;

  /**
   * Start het CAELIA Neural Brain voor een locatie. archive = ruwe archief-API
   * data (via ClimoraAPI.fetchArchive). onUpdate events:
   *   { phase:"training", progress, message }
   *   { phase:"ready", extended, report }
   *   { phase:"unavailable", message }
   */
  /* ═══ AnEn-pijler: multivariabel Analog Ensemble op het ERA5-archief ═══
     Zoekt de K beste synoptische analogen van de huidige situatie (±21
     kalenderdagen) op z-scores voor temperatuur, luchtdruk, 48-uurs
     druktendens en het 7-daagse verloop, en leest hun verdere verloop af:
     échte P10/P50/P90-banden en neerslagkansen voor dag 17-40. Een retrieve
     op echte metingen — geen geleerde correctie — dus bruikbaar óók als de
     kwaliteitspoort het brein afkeurt. Puur additief: v11 blijft leidend. */
  function analogEnsemble(days, clim, anchorIdx, k) {
    const K = k || 25;
    const anchor = days[anchorIdx];
    if (!anchor || anchor.tmax == null || anchor.tmin == null) return null;
    const feat = i => {
      const d = days[i];
      if (!d || d.tmax == null || d.tmin == null) return null;
      let z7 = 0, n7 = 0, wet7 = 0, w7n = 0;
      for (let b = 0; b < 7 && i - b >= 0; b++) {
        const db = days[i - b];
        if (db.tmax == null) continue;
        z7 += clim.z(db.date, "tmax", db.tmax); n7++;
        if (db.precip != null) { wet7 += db.precip >= 0.3 ? 1 : 0; w7n++; }
      }
      const dP = i >= 2 && days[i - 2].pressure != null && d.pressure != null ? d.pressure - days[i - 2].pressure : 0;
      return {
        zT: clim.z(d.date, "tmax", d.tmax),
        zTn: clim.z(d.date, "tmin", d.tmin),
        zP: d.pressure != null ? clim.z(d.date, "pressure", d.pressure) : 0,
        dP,
        wet: w7n ? wet7 / w7n : 0.3,
        z7: n7 ? z7 / n7 : 0,
        doy: dayOfYear(d.date),
      };
    };
    const a = feat(anchorIdx);
    if (!a) return null;
    /* Circulatie-matching: naast temperatuur/neerslag moeten analogen ook het
      zelfde grootschalige circulatieregime hebben (NAO/AO, 7-daags gemiddeld).
       Zonder tele-data (of met te weinig dekking) is deze term gewoon afwezig. */
    const tmap = (typeof TELE === "object" && TELE && TELE.dailyMap) ? TELE.dailyMap : null;
    const tele7 = (idx) => {
      if (!tmap) return null;
      let sn = 0, sa = 0, n = 0;
      for (let b = 0; b < 7 && idx - b >= 0; b++) {
        const e = tmap[days[idx - b] && days[idx - b].date];
        if (!e) continue;
        if (e.n != null) sn += e.n;
        if (e.a != null) sa += e.a;
        if (e.n != null || e.a != null) n++;
      }
      return n >= 3 ? { n: sn / n, a: sa / n } : null;
    };
    const aTel = tmap ? (TELE.current && TELE.current.nao != null
      ? { n: TELE.current.nao, a: TELE.current.ao != null ? TELE.current.ao : 0 }
      : tele7(anchorIdx)) : null;
    const cands = [];
    for (let i = 14; i + 40 < days.length; i++) {
      if (Math.abs(i - anchorIdx) < 90) continue; /* niet mezelf matchen */
      const f = feat(i);
      if (!f) continue;
      let dd = Math.abs(f.doy - a.doy);
      if (dd > 182) dd = 365 - dd;
      if (dd > 21) continue;
      let dist = 1.2 * (f.zT - a.zT) ** 2 + 1.0 * (f.zTn - a.zTn) ** 2 +
        1.6 * (f.zP - a.zP) ** 2 + 0.9 * Math.pow((f.dP - a.dP) / 8, 2) +
        1.4 * (f.z7 - a.z7) ** 2 + 0.6 * (f.wet - a.wet) ** 2;
      if (aTel) {
        const cTel = tele7(i);
        if (cTel) dist += 0.9 * ((cTel.n - aTel.n) / 1.2) ** 2 + 0.6 * ((cTel.a - aTel.a) / 1.2) ** 2;
      }
      cands.push({ i, dist });
    }
    cands.sort((x, y) => x.dist - y.dist);
    const top = cands.slice(0, K);
    if (top.length < 8) return null;
    const w = top.map(c => 1 / (0.25 + c.dist));
    const wSum = w.reduce((s, v) => s + v, 0) || 1;
    /* Het verloop van de analogen dag voor dag aflezen, gewogen per analoog */
    const byLead = {};
    for (let lead = 17; lead <= 40; lead++) {
      const tmaxs = [], tmins = [];
      let wetW = 0, precW = 0, precN = 0;
      for (let j = 0; j < top.length; j++) {
        const t = days[top[j].i + lead];
        if (!t || t.tmax == null) continue;
        tmaxs.push(t.tmax);
        if (t.tmin != null) tmins.push(t.tmin);
        const wn = w[j] / wSum;
        if (t.precip != null) { precW += wn * t.precip; precN++; if (t.precip >= 0.3) wetW += wn; }
      }
      if (tmaxs.length < 5) continue;
      byLead[lead] = {
        p10: Math.round(quantile(tmaxs, 0.1) * 10) / 10,
        p50: Math.round(quantile(tmaxs, 0.5) * 10) / 10,
        p90: Math.round(quantile(tmaxs, 0.9) * 10) / 10,
        n10: Math.round(quantile(tmins, 0.1) * 10) / 10,
        n50: Math.round(quantile(tmins, 0.5) * 10) / 10,
        n90: Math.round(quantile(tmins, 0.9) * 10) / 10,
        pop: Math.round(wetW * 100),
        precip: precN ? Math.round(precW * 10) / 10 : null,
      };
    }
    return { anchorDate: anchor.date, byLead, k: top.length };
  }

  /* Data-gedreven AnEn-weging: kies het blend-gewicht (wA) op de
     onaangeroerde holdout uit een klein raster, i.p.v. een vaste 0,3/0,45.
     Voor holdout-ankers wordt de AnEn-voorspelling van dat moment nagemeten
     tegen de werkelijke dagen 17-40 vooruit, tegen de klimaatnormaal als
     tegenhanger van het brein. Lekkvrij: de analogen van een holdout-anker
     komen per constructie uit het verleden (|i - anker| < 90 uitgesloten)
     en de klimaatnormalen zijn uitsluitend met trainingsdagen gebouwd. */
  const WA_CANDIDATES = [0.15, 0.3, 0.45, 0.6];
  function pickAnalogWeight(days, clim, boundaryIdxAbs) {
    try {
      const n = days.length;
      const se = WA_CANDIDATES.map(() => 0);
      let cnt = 0, anchors = 0;
      for (let a = n - 41; a > boundaryIdxAbs; a -= 45) {
        const anen = analogEnsemble(days, clim, a);
        if (!anen || !anen.byLead) continue;
        anchors++;
        for (let lead = 17; lead <= 40; lead++) {
          const target = days[a + lead];
          const av = anen.byLead[lead];
          if (!target || target.tmax == null || !av || av.p50 == null) continue;
          const st = clim.stats(dayOfYear(target.date), "tmax");
          if (!st || !Number.isFinite(st.mean)) continue;
          cnt++;
          for (let ci = 0; ci < WA_CANDIDATES.length; ci++) {
            const pred = (1 - WA_CANDIDATES[ci]) * st.mean + WA_CANDIDATES[ci] * av.p50;
            se[ci] += (pred - target.tmax) ** 2;
          }
        }
      }
      /* Te weinig holdout-evaluatie? Dan de vaste weging blijven gebruiken. */
      if (cnt < 60 || anchors < 3) return null;
      let best = 0;
      for (let ci = 1; ci < se.length; ci++) if (se[ci] < se[best]) best = ci;
      return WA_CANDIDATES[best];
    } catch { return null; }
  }

  /* AnEn-blend voor dag 17-40. Bij een geslaagde poort is het brein leidend
     (70/30); bij een afkeur draagt het AnEn zwaarder bij (55/45), zodat de
     banden en neerslagkansen realistisch blijven i.p.v. een vlakke
     klimaatnormaal. Werkt op datum-afstand vanaf het anker, dus robuust
     tegen een archief dat een dag eerder eindigt. Als er een data-gedreven
     weging (pickAnalogWeight) beschikbaar is, gaat die voorrang krijgen
     boven de vaste waarde. */
  function blendAnalogEnsemble(dayList, anen, passed, wA) {
    if (!anen || !anen.byLead || !Array.isArray(dayList) || !dayList.length) return 0;
    const w = Number.isFinite(wA) ? Math.min(0.6, Math.max(0.15, wA)) : (passed ? 0.3 : 0.45);
    const anchorMs = new Date(anen.anchorDate + "T12:00:00Z").getTime();
    let used = 0;
    for (const d of dayList) {
      if (!d || d.date == null || d.tmax == null) continue;
      const diff = Math.round((new Date(d.date + "T12:00:00Z").getTime() - anchorMs) / 86400000);
      const a = anen.byLead[diff];
      if (!a) continue;
      d.tmax = Math.round(((1 - w) * d.tmax + w * a.p50) * 10) / 10;
      if (d.tmin != null) d.tmin = Math.round(((1 - w) * d.tmin + w * a.n50) * 10) / 10;
      /* Banden: blend van de huidige halfbreedte met de AnEn-spreiding */
      const curHalf = d.tmaxP10 != null && d.tmaxP90 != null ? Math.max(0.5, (d.tmaxP90 - d.tmaxP10) / 2) : 3.2;
      const anenHalf = Math.max(0.8, (a.p90 - a.p10) / 2);
      const half = (1 - w) * curHalf + w * anenHalf;
      d.tmaxP10 = Math.round((d.tmax - half) * 10) / 10;
      d.tmaxP90 = Math.round((d.tmax + half) * 10) / 10;
      if (d.tmin != null) {
        const curHalfMin = d.tminP10 != null && d.tminP90 != null ? Math.max(0.5, (d.tminP90 - d.tminP10) / 2) : 2.8;
        const anenHalfMin = Math.max(0.8, (a.n90 - a.n10) / 2);
        const halfMin = (1 - w) * curHalfMin + w * anenHalfMin;
        d.tminP10 = Math.round((d.tmin - halfMin) * 10) / 10;
        d.tminP90 = Math.round((d.tmin + halfMin) * 10) / 10;
      }
      if (a.pop != null) d.precipProb = Math.round(Math.min(95, Math.max(5, (1 - w) * (d.precipProb != null ? d.precipProb : a.pop) + w * a.pop)));
      if (a.precip != null && d.precip != null) d.precip = Math.max(0, Math.round(((1 - w) * d.precip + w * a.precip) * 10) / 10);
      d.anenUsed = true;
      used++;
    }
    return used;
  }

  function startCaeliaBrain({ lat, lon, daily, extended, archive, collective, tele }, onUpdate) {
    const my = ++session;
    TELE = tele || null; /* circulatie-context voor de analoge matching */
    const say = s => { if (session === my) onUpdate(s); };
    const cancelled = () => session !== my;
    const Neural = window.ClimoraNeural;
    const Knowledge = window.ClimoraKnowledge;
    if (!Neural || !Knowledge) return say({ phase: "unavailable" });

    const days = toDayList(archive);
    if (!days || days.length < 400) return say({ phase: "unavailable" });

    /* 12 jaar echte meetdata (Open-Meteo-archief/ERA5) voor training.
       SPLIT OP DAGEN, VÓÓR HET TRAINEN: de meest recente 15% van de
       archiefdagen is een onaangeroerde validatiewindow. Patronen worden
       verdeeld per ANKER- en DOELdag, niet per patroonrij: een patroon met
       een anker vóór de grens maar een doel ná de grens is een validatie-
       patroon (zo voorspelt het brein "op tijd" echte ongeschreven dagen),
       en patronen met hun anker ná de grens worden weggegooid. Een split
       van alleen de patroonlijst lekte doelen tot 40 dagen vooruit. */
    const trainDays = days.slice(-(12 * 365));
    const valDayCount = Math.max(90, Math.floor(trainDays.length * 0.15));
    const boundaryIdx = trainDays.length - valDayCount;
    const boundaryDate = trainDays[boundaryIdx].date;
    /* Absolute index van de splitgrens binnen het volledige archief
       (nodig voor de data-gedreven AnEn-weging op de holdout). */
    const boundaryAbs = (days.length - trainDays.length) + boundaryIdx;

    /* Klimaatnormalen uitsluitend uit de trainingsperiode — de validatie-
       dagen mogen ook niet indirect binnenkomen via de normalisatie. */
    const clim = buildClim(trainDays.slice(0, boundaryIdx));

    const H_MAX = HORIZONS[HORIZONS.length - 1];
    const allPatterns = buildTrainingSet(trainDays.slice(0, boundaryIdx + H_MAX), clim);
    /* PURGE-GAP rond de splitgrens: trainingsdoelen in de laatste
       (H_MAX + 14) dagen vóór de grens worden weggefilterd. Trainings- en
       validatiedoelen overlappen al nooit, maar de feature-vensters (14
       meetdagen terugblik) van validatie-ankers nabij de grens zouden
       anders dagen zien die als trainingsdoel hebben gediend — dat maakt
       de Skill Score iets te rooskleurig. De gap sluit dat volledig uit;
       patronen binnen de gap zelf worden genegeerd. */
    const purgeIdx = Math.max(0, boundaryIdx - (H_MAX + 14));
    const purgeDate = trainDays[purgeIdx] ? trainDays[purgeIdx].date : "";
    const ds = { inputs: [], outputs: [] };
    const valDs = { inputs: [], outputs: [] };
    for (let p = 0; p < allPatterns.inputs.length; p++) {
      if (allPatterns.anchors[p] >= boundaryDate) continue; /* anker in holdout: weg */
      const target = allPatterns.targets[p];
      if (target >= boundaryDate) {
        valDs.inputs.push(allPatterns.inputs[p]);
        valDs.outputs.push(allPatterns.outputs[p]);
      } else if (target >= purgeDate) {
        continue; /* in de purge-gap: weg (anti-lekkage) */
      } else {
        ds.inputs.push(allPatterns.inputs[p]);
        ds.outputs.push(allPatterns.outputs[p]);
      }
    }
    if (ds.inputs.length < 300 || valDs.inputs.length < 60) return say({ phase: "unavailable" });

    const net = new Neural.MLP(SIZES, 2024);
    const key = "caelia_brain_" + BRAIN_VERSION + "_" + Number(lat).toFixed(2) + "_" + Number(lon).toFixed(2);
    let warm = Neural.loadWeights(net, key);
    let warmKind = warm ? "lokaal" : null;
    /* Federatie: geen lokale warm start? Dan de collectieve gewichten van
       andere apparaten in deze klimaatcel — slimmer (meer kennis) én sneller
       (8 epochs i.p.v. 25). Voorkeur voor de gewichten die de UI-thread
       meegaf (Web Worker-route: daar is de snapshot al opgehaald en hoort
       federate.js thuis); anders rechtstreeks uit de federatie. */
    if (!warm && collective) {
      try {
        if (collective.brainVersion !== BRAIN_VERSION) collective = null; /* oude breinversie: niet vertrouwen */
        if (collective) {
          net.W = JSON.parse(JSON.stringify(collective.W));
          net.B = JSON.parse(JSON.stringify(collective.B));
          warm = true;
          warmKind = "collectief (" + (collective.devices || 1) + " apparaten)";
        }
      } catch { collective = null; }
    }
    if (!warm && !collective && window.ClimoraFederate) {
      try {
        collective = window.ClimoraFederate.warmFor(lat, lon);
        if (collective && collective.brainVersion !== BRAIN_VERSION) collective = null; /* oude breinversie: niet vertrouwen */
        if (collective) {
          net.W = JSON.parse(JSON.stringify(collective.W));
          net.B = JSON.parse(JSON.stringify(collective.B));
          warm = true;
          warmKind = "collectief (" + (collective.devices || 1) + " apparaten)";
        }
      } catch { /* federatie mag nooit breken */ }
    }
    const meta = loadMeta(key);

    let stdSum = 0, stdCnt = 0;
    for (let doy = 15; doy <= 366; doy += 15) { stdSum += clim.stats(doy, "tmax").std; stdCnt++; }
    const avgStd = stdCnt ? stdSum / stdCnt : 3;

    const forecast = daily.concat(extended).filter(d => d && d.date && d.tmax != null);

    Neural.trainInBackground(net, ds, {
      epochs: warm ? (warmKind === "lokaal" ? 10 : 8) : 25,
      batchSize: 32,
      lr: warm ? 0.008 : 0.02,
      isCancelled: cancelled,
      onProgress: (p, loss) => say({
        phase: "training",
        progress: 0.1 + p * 0.55,
        message: (warm
          ? (warmKind === "collectief" ? "Collectieve warm start — verder leren: " : "Verder leren (sessie " + ((meta.sessions || 0) + 1) + "): ") + ds.inputs.length.toLocaleString("nl-NL") + " patronen"
          : "Neuraal netwerk traint van nul: " + ds.inputs.length.toLocaleString("nl-NL") + " patronen") +
          ", fout " + (loss != null ? (loss * avgStd).toFixed(2) + "°C" : "..."),
      }),
      onDone: () => {
        if (cancelled()) return;

        /* Validatie op de onaangeroerde validatiewindow (meest recente 15%,
           buiten de training gehouden), over zowel tmax als tmin. */
        const evalSet = set => {
          let sq = 0, cnt = 0;
          const step = Math.max(1, Math.floor(set.inputs.length / 150));
          for (let i = 0; i < set.inputs.length; i += step) {
            const out = net.predict(set.inputs[i]);
            sq += (out[0] - set.outputs[i][0]) ** 2 + (out[1] - set.outputs[i][1]) ** 2;
            cnt += 2;
          }
          return cnt ? Math.sqrt(sq / cnt) : 1.0;
        };
        /* Gradient Boosting vóór de poort fitten, zodat de poort het
           COMBINEERDE eindmodel beoordeelt (netwerk + boosting) en niet
           alleen het netwerk. */
        let boost = { used: false };
        try { boost = fitBoosting(ds, net); } catch { boost = { used: false }; }
        const evalCombined = set => {
          let sq = 0, cnt = 0;
          const step = Math.max(1, Math.floor(set.inputs.length / 150));
          for (let i = 0; i < set.inputs.length; i += step) {
            const out = net.predict(set.inputs[i]);
            let z0 = out[0], z1 = out[1];
            if (boost.used) {
              const b = boost.predict(set.inputs[i]);
              z0 += Math.max(-1.5, Math.min(1.5, b[0])) * 0.3;
              z1 += Math.max(-1.5, Math.min(1.5, b[1])) * 0.3;
            }
            sq += (z0 - set.outputs[i][0]) ** 2 + (z1 - set.outputs[i][1]) ** 2;
            cnt += 2;
          }
          return cnt ? Math.sqrt(sq / cnt) : Infinity;
        };
        const rmseZ = evalSet(ds);
        const valZ = evalSet(valDs);
        const valZC = boost.used ? evalCombined(valDs) : null;
        const rmseC = Math.round(rmseZ * avgStd * 10) / 10;

        /* Klimaatbaseline op EXACT dezelfde validatiedagen: "voorspel" de
           klimaatgemiddelden (= z 0) en meet dezelfde fout. */
        let bSq = 0, bCnt = 0;
        const bStep = Math.max(1, Math.floor(valDs.outputs.length / 150));
        for (let i = 0; i < valDs.outputs.length; i += bStep) {
          bSq += valDs.outputs[i][0] ** 2 + valDs.outputs[i][1] ** 2;
          bCnt += 2;
        }
        const baseZ = bCnt ? Math.sqrt(bSq / bCnt) : 1.0;

        /* Kwaliteitspoort: de beste variant (netwerk alleen of netwerk+
           boosting) moet op de onaangeroerde validatiedagen aantoonbaar
           beter zijn dan de empirische klimaatbaseline. Anders wint de
           statistiek en wordt géén enkele correctie gebruikt. */
        const boostWins = valZC != null && Number.isFinite(valZC) && valZC < valZ;
        const bestZ = boostWins ? valZC : valZ;
        /* Marge van 2%: op pure ruis is een verschil van <2% statistische
           toeval (twee RMSE-schattingen van hetzelfde gemiddelde), geen
           echte voorspelkracht — zo kan de poort nooit "winnen" op ruis. */
        const gate = {
          passed: Number.isFinite(bestZ) && Number.isFinite(baseZ) && bestZ < baseZ * 0.98,
          mode: boostWins ? "netwerk+boosting" : "netwerk",
          validationC: Math.round(bestZ * avgStd * 10) / 10,
          baselineC: Math.round(baseZ * avgStd * 10) / 10,
        };
        /* Boosting alleen actief als hij de poort haalt én beter is dan het
           netwerk alleen; afgekeurde correcties worden genegeerd. */
        if (!gate.passed || !boostWins) boost = { used: false };

        /* Gewichten pas bewaren en delen ná een geslaagde poort —
           afgekeurde gewichten komen nooit in de opslag of federatie,
           en alleen onder de nieuwe breinversie. */
        if (gate.passed) {
          Neural.saveWeights(net, key);
          try { if (window.ClimoraFederate) window.ClimoraFederate.donate(lat, lon, net, 1, BRAIN_VERSION); } catch { /* negeer */ }
        }

        say({ phase: "refining", progress: 0.72 });

        const recentObs = days.slice(-30);
        const brain = refineWithBrain(net, clim, recentObs, forecast);

        /* Tweede meningsronde: Gradient Boosting + Elman-RNN */
        say({ phase: "second_opinion", progress: 0.85, message: "Tweede meningsronde: gradient boosting + Elman-RNN…" });
        let rnn = { ready: false }, second = null;
        try {
          rnn = trainElmanRNN(days, clim, recentObs);
          second = applySecondOpinion(brain.refined, boost, rnn, clim, recentObs, forecast);
        } catch { /* tweede mening mag nooit breken */ }
        const refined2 = second ? second.refined : brain.refined;

        const physics = Knowledge.runCaeliaPhysicsReasoning(refined2, clim);

        const report = {
          architecture: SIZES.join(" → "),
          weights: countWeights(SIZES),
          patterns: ds.inputs.length,
          rmseC,
          rmseValidationC: gate.validationC,
          warmKind,
          warmStart: warm,
          sessions: (meta.sessions || 0) + 1,
          lastTrained: new Date().toISOString(),
          trace: [...brain.trace, ...physics.trace],
          corrections: [...brain.corrections, ...physics.corrections],
          thoughts: physics.thoughts,
          knowledge: Knowledge.getLibraryStats(),
          secondOpinion: {
            boosting: { stumps: (boost.stumps || []).length, rmse: boost.rmse != null ? Math.round(boost.rmse * 100) / 100 : null, used: !!boost.used },
            rnn: { ready: !!rnn.ready, hidden: rnn.hidden || 8, rmse: rnn.rmse != null ? Math.round(rnn.rmse * 100) / 100 : null },
            adjusted: second ? second.adjusted : 0,
          },
        };
        saveMeta(key, {
          sessions: report.sessions, rmse: rmseC,
          samples: ds.inputs.length, lastTrained: report.lastTrained,
        });

        /* Verfijnde dagen teruggeven: 0-16 ensemble, 17-40 CAELIA —
           maar alleen als de kwaliteitspoort haalt. Bij een misser
           wordt de statistische voorspelling (klimatologie +
           analogendagen) behouden en dat eerlijk gemeld. */
        const refinedAI = gate.passed
          ? physics.refined.filter(d => d.source === "caelia")
          : extended.filter(d => d && d.date && d.tmax != null);
        /* AnEn-pijler: échte analogon-banden + neerslagkansen voor dag 17-40,
           zowel bij een geslaagde poort (extra pijler naast het brein) als
           bij een afkeur (betere terugval dan een vlakke klimaatnormaal). */
        let anenUsed = 0, anenK = 0, anenW = null;
        try {
          const anen = analogEnsemble(days, clim, days.length - 1);
          if (anen) {
            anenK = anen.k;
            anenW = pickAnalogWeight(days, clim, boundaryAbs);
            anenUsed = blendAnalogEnsemble(refinedAI, anen, gate.passed, anenW);
          }
        } catch { /* AnEn mag nooit breken */ }
        report.anen = { k: anenK, days: anenUsed, wA: anenW };
        report.qualityGate = gate;
        report.brainVersion = BRAIN_VERSION;
        /* In de Web Worker bestaat er geen localStorage: de getrainde
           gewichten gaan mee in het report zodat de UI-thread ze kan
           bewaren en (bij een geslaagde poort) kan doneren aan het
           collectieve brein. Op de directe route is dit overbodig. */
        if (typeof importScripts === "function" && gate.passed) {
          try { report.weightsPayload = { W: net.W, B: net.B }; } catch { /* negeer */ }
        }
        say({
          phase: "ready", progress: 1, extended: refinedAI, report,
          message: gate.passed ? null
            : "Het brein scoort deze sessie niet beter dan klimatologie — de statistische verwachting blijft leidend.",
        });
      },
    });
  }

  window.ClimoraCaelia = { REGIMES, buildClimateProfile, findAnalogs, classifyRegime, extendTo40, classifyDailyRegimes, startCaeliaBrain };
})();
