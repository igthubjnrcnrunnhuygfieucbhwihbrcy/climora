/* ClimoraWeather — Local SLM v1: browser-native taalmodel.
 * Regelgebaseerde kennisbank + NLG-templates + kwaliteitsscores.
 * Schrijft de meteorologische dagsamenvatting volledig lokaal, zonder API.
 * Kwaliteitsscore per dag: modelspreiding (P10–P90), lead-tijd en
 * neerslagonzekerheid. 3 talen (nl/en/de). */
(function () {
  "use strict";

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* ── Kwaliteitsscore (0–100) ─────────────────────────────────────
   Hoge score = modellen het eens zijn (smalle P10–P90) + korte horizon. */
  function qualityScore(d, idx) {
    if (!d) return 0;
    let s = 100;
    /* modelspreiding op tmax */
    if (d.tmaxP10 != null && d.tmaxP90 != null) {
      const spread = d.tmaxP90 - d.tmaxP10;
      s -= clamp(spread, 0, 8) * 6; /* 8° spreiding = -48 */
    }
    /* lead-tijd */
    s -= Math.min(40, idx * 1.1);
    /* neerslagonzekerheid rond de 50% is het lastigst */
    if (d.precipProb != null) {
      const dist = Math.abs(d.precipProb - 50);
      s -= clamp(50 - dist, 0, 50) * 0.3;
    }
    return clamp(Math.round(s), 5, 99);
  }

  /* ── Regelgebaseerde NLG ────────────────────────────────────────── */
  const T = {
    nl: {
      frost: "Vorst waarschijnlijk",
      warm: "Zomerse dag",
      hot: "Heet",
      mild: "Zacht",
      cool: "Koel",
      rainSure: "Regen haast zeker",
      rainLikely: "Neerslag waarschijnlijk",
      drizzle: "Kans op miezer",
      dry: "Grotendeels droog",
      sun: "Zonnig",
      partlySun: "Perioden met zon",
      cloud: "Veel wolken",
      windy: "Aanmerkelijk wind",
      strongWind: "Harde wind",
      calm: "Weinig wind",
      qualHigh: "hoge betrouwbaarheid",
      qualMed: "redelijke betrouwbaarheid",
      qualLow: "onzeker — brede modelspreiding",
      seasonAbove: "boven het klimaatgemiddelde",
      seasonBelow: "onder het klimaatgemiddelde",
      seasonNear: "rond het klimaatgemiddelde",
    },
    en: {
      frost: "Frost likely", warm: "Summery day", hot: "Hot", mild: "Mild", cool: "Cool",
      rainSure: "Rain almost certain", rainLikely: "Precipitation likely", drizzle: "Chance of drizzle",
      dry: "Mostly dry", sun: "Sunny", partlySun: "Sunny spells", cloud: "Lots of clouds",
      windy: "Considerable wind", strongWind: "Strong wind", calm: "Light winds",
      qualHigh: "high confidence", qualMed: "fair confidence", qualLow: "uncertain — wide model spread",
      seasonAbove: "above the climate average", seasonBelow: "below the climate average", seasonNear: "near the climate average",
    },
    de: {
      frost: "Frost wahrscheinlich", warm: "Sommerlicher Tag", hot: "Heiß", mild: "Mild", cool: "Kühl",
      rainSure: "Regen fast sicher", rainLikely: "Niederschlag wahrscheinlich", drizzle: "Nieselgefahr",
      dry: "Überwiegend trocken", sun: "Sonnig", partlySun: "Sonnige Abschnitte", cloud: "Viele Wolken",
      windy: "Merklicher Wind", strongWind: "Starker Wind", calm: "Schwacher Wind",
      qualHigh: "hohe Zuverlässigkeit", qualMed: "ordentliche Zuverlässigkeit", qualLow: "unsicher — breite Modellstreuung",
      seasonAbove: "über dem Klimamittel", seasonBelow: "unter dem Klimamittel", seasonNear: "rund ums Klimamittel",
    },
  };

  /**
   * Genereert de samenvatting voor één dag.
   * d = { tmax, tmin, precip, precipProb, code, wind }, idx = lead-tijd,
   * climMean = klimaatgemiddelde tmax van deze dag (optioneel).
   * Retourneert { text, quality, tags } of null.
   */
  function summarizeDay(d, idx, climMean, lang) {
    if (!d || d.tmax == null) return null;
    const L = T[lang] || T.nl;
    const tags = [];

    /* temperatuur-regel */
    if (d.tmin != null && d.tmin <= 0) tags.push(L.frost);
    if (d.tmax >= 30) tags.push(L.hot);
    else if (d.tmax >= 25) tags.push(L.warm);
    else if (d.tmax <= 5) tags.push(L.cool);
    else tags.push(L.mild);

    /* neerslag-regel */
    const p = d.precipProb;
    if (p != null) {
      if (p >= 70) tags.push(L.rainSure);
      else if (p >= 45) tags.push(L.rainLikely);
      else if (p >= 20 && (d.precip || 0) > 0 && (d.precip || 0) <= 0.4) tags.push(L.drizzle);
      else if (p < 20) tags.push(L.dry);
    } else if ((d.precip || 0) >= 1) tags.push(L.rainLikely);

    /* bewolking */
    if (d.code === 0 || d.code === 1) tags.push(L.sun);
    else if (d.code === 2) tags.push(L.partlySun);
    else if (d.code >= 3) tags.push(L.cloud);

    /* wind (m/s) */
    const w = d.wind;
    if (w != null) {
      if (w >= 10.8) tags.push(L.strongWind);
      else if (w >= 5.5) tags.push(L.windy);
      else if (w < 3) tags.push(L.calm);
    }

    /* klimaatcontext */
    let seasonNote = "";
    if (climMean != null) {
      const diff = d.tmax - climMean;
      if (diff >= 2) seasonNote = L.seasonAbove;
      else if (diff <= -2) seasonNote = L.seasonBelow;
      else seasonNote = L.seasonNear;
    }

    const quality = qualityScore(d, idx);
    const qualText = quality >= 70 ? L.qualHigh : quality >= 45 ? L.qualMed : L.qualLow;
    const text = tags.join(" · ") + (seasonNote ? ` — ${seasonNote}` : "");

    return { text, quality, qualText, tags };
  }

  window.ClimoraSLM = { summarizeDay, qualityScore };
})();
