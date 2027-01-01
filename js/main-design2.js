/* ClimoraWeather — orchestratie: pagina's, data, AI-lagen en weergave.
 * Opstartvolgorde: opgeslagen locatie → GPS → IP-fallback; AI Captain-leerpipeline;
 * multi-model data; CAELIA voor dag 17–40; weergave per pagina. */
(function () {
  "use strict";

  const $ = id => document.getElementById(id);
  const I18N = () => window.ClimoraI18N;
  const API = () => window.ClimoraAPI;
  const Captain = () => window.ClimoraCaptain;
  const Caelia = () => window.ClimoraCaelia;
  /* Gedeelde pure helpers (js/climora-utils.js) — zie docs/BEHEER.md §7.2. */
  const { fmtDate, dayName, escapeHtml, pct, wmean, beaufort, uvInfo, aqiInfo, outdoorScore, dayOfYearNum, uiIcon } = window.ClimoraUtils;

  const state = {
    page: "home",
    location: null,
    daily: [],
    extended: [],
    min15: [],
    hourly: [],
    air: null,
    warnings: [],
    hoursExpanded: false,
    units: null,
    caeliaInfo: null,
  };

  /* ── Helpers ───────────────────────────────────────── */
  
  
  function show(id, on) { $(id).classList.toggle("hidden", !on); }
  function themeIsDark() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  
      
  
  
  
  
    /* ── Locatie ───────────────────────────────────────── */
  function saveLocation(loc) {
    state.location = loc;
    try { localStorage.setItem("climora_selected_location", JSON.stringify(loc)); } catch { /* quota */ }
    addFav(loc);
    renderFavs();
    pushRecent(loc);
  }

  /* Recente zoekopdrachten (max 5, dedup op naam) */
  function loadRecents() {
    try {
      const arr = JSON.parse(localStorage.getItem("climora_recent"));
      return Array.isArray(arr) ? arr.filter(f => f && Number.isFinite(f.lat) && Number.isFinite(f.lon) && f.name) : [];
    } catch { return []; }
  }
  function pushRecent(loc) {
    try {
      const rest = loadRecents().filter(r => r.name !== loc.name || r.country !== (loc.country || ""));
      rest.unshift({ name: loc.name, lat: loc.lat, lon: loc.lon, country: loc.country || "", countryCode: loc.countryCode || "" });
      localStorage.setItem("climora_recent", JSON.stringify(rest.slice(0, 5)));
    } catch { /* quota */ }
  }

  /* ── Favorieten ─────────────────────────────────── */
  function loadFavs() {
    try {
      const arr = JSON.parse(localStorage.getItem("climora_favorites"));
      return Array.isArray(arr) ? arr.filter(f => f && Number.isFinite(f.lat) && Number.isFinite(f.lon) && f.name) : [];
    } catch { return []; }
  }

  function addFav(loc) {
    if (!loc || loc.lat == null) return;
    const key = loc.lat.toFixed(2) + "," + loc.lon.toFixed(2);
    let favs = loadFavs().filter(f => (f.lat.toFixed(2) + "," + f.lon.toFixed(2)) !== key);
    favs.push({ lat: loc.lat, lon: loc.lon, name: loc.name, country: loc.country || "", countryCode: loc.countryCode || "", key });
    favs = favs.slice(-6);
    try { localStorage.setItem("climora_favorites", JSON.stringify(favs)); } catch { /* quota */ }
  }

  function renderFavs() {
    const strip = $("fav-strip");
    if (!strip) return;
    const curKey = state.location && state.location.lat != null
      ? state.location.lat.toFixed(2) + "," + state.location.lon.toFixed(2) : null;
    const favs = loadFavs().filter(f => f.key !== curKey);
    if (!favs.length) { show("fav-strip", false); return; }
    strip.innerHTML = `<span class="fav-label">${escapeHtml(I18N().t("favorites"))}</span>` + favs.map(f =>
      `<div class="fav-chip" data-lat="${escapeHtml(f.lat)}" data-lon="${escapeHtml(f.lon)}" data-name="${escapeHtml(f.name)}" data-cc="${escapeHtml(f.countryCode || "")}">` +
      `<button type="button" class="fav-select">${escapeHtml(f.name)}</button>` +
      `<button type="button" class="fav-x" data-favkey="${escapeHtml(f.key)}" aria-label="${escapeHtml(I18N().t("remove_favorite", { loc: f.name }))}">×</button></div>`
    ).join("");
    strip.setAttribute("aria-label", I18N().t("favorites"));
    show("fav-strip", true);
  }

  function updateUnitToggle() {
    const btn = $("unit-toggle");
    if (!btn) return;
    btn.textContent = state.units && state.units.tempUnit === "\u00b0F" ? "\u00b0F" : "\u00b0C";
  }

  async function resolveLocation() {
    try {
      const saved = JSON.parse(localStorage.getItem("climora_selected_location"));
      if (saved && saved.name && Number.isFinite(saved.lat) && Number.isFinite(saved.lon)) return saved;
    } catch { /* corrupte opslag */ }
    try {
      const gps = await API().gpsLocate();
      const rev = await API().reverseGeocode(gps.lat, gps.lon);
      return Object.assign(gps, rev);
    } catch {
      try {
        return await API().ipLocate();
      } catch {
        /* GPS en ip-locatie allebei mislukt (bijv. alles geblokkeerd):
           start gewoon op met een vaste plek i.p.v. een crash in boot. */
        return { lat: 52.2215, lon: 6.8937, name: "Enschede", country: "Nederland", countryCode: "NL" };
      }
    }
  }

  /* ── Laden + combineren ────────────────────────────── */
  function setLoadingStep(key) { $("loading-text").textContent = I18N().t(key); }

  /* Vriendelijke foutmelding met herstel-knop (bijv. internet uit) */
  function showError(title, body) {
    const el = $("error-banner");
    el.innerHTML = `<div class="err-inner"><strong>${escapeHtml(title)}</strong>` +
      `<span>${escapeHtml(body)}</span>` +
      `<button id="err-retry" class="btn-secondary">${escapeHtml(I18N().t("error_retry"))}</button></div>`;
    /* De banner zit in app-root; tijdens een mislukte boot staat dat nog
       verborgen achter het laadscherm — dan zou de melding onzichtbaar zijn
       en de bezoeker voor eeuwig "laden" kijken. */
    show("app-root", true);
    show("loading", false);
    show("error-banner", true);
  }

  /* Eenheden: landstijl, tenzij de gebruiker °C/°F zelf kiest */
  function computeUnits(loc) {
    const base = I18N().unitsForCountry(loc.countryCode);
    let pref = null;
    try { pref = localStorage.getItem("climora_unit"); } catch { /* negeer */ }
    if (pref === "F") {
      return {
        tempUnit: "\u00b0F", windUnit: "mph", precipUnit: "inch",
        temp: c => Math.round(c * 9 / 5 + 32),
        wind: k => Math.round(k * 2.23694),
        windMs: k => Math.round(k * 2.23694),
        precip: m => (m / 25.4).toFixed(2),
        precipRate: mm15 => (mm15 * 4 / 25.4).toFixed(2),
      };
    }
    if (pref === "C") {
      return {
        tempUnit: "\u00b0C", windUnit: "km/u", precipUnit: "mm",
        temp: c => Math.round(c),
        wind: k => Math.round(k * 3.6),
        windMs: k => Math.round(k * 3.6),
        precip: m => (Math.round(m * 10) / 10).toFixed(1),
        precipRate: mm15 => (Math.round(mm15 * 4 * 10) / 10).toFixed(1),
      };
    }
    return base;
  }

  /* Dag 1-16 opbouwen uit alle bronnen, met gewichten + bias-correctie */
  function buildDaily(models, weights) {
    const baseModel = models.find(m => m.daily && m.daily.time && m.daily.sunrise && m.daily.sunrise.length) || models[0];
    const base = baseModel.daily;
    const nDays = Math.min(16, base.time.length);
    const daily = [];
    const atDate = (m, field, date) => {
      const d = m.daily;
      if (!d || !Array.isArray(d.time) || !Array.isArray(d[field])) return null;
      const index = d.time.indexOf(date);
      return index < 0 ? null : d[field][index];
    };
    for (let i = 0; i < nDays; i++) {
      const date = base.time[i];
      const lead = i + 1;
      const perVar = { tmax: [], tmin: [], precip: [], tmaxAll: [], tmaxP10: [], tmaxP90: [], pressure: [] };
      for (const m of models) {
        const d = m.daily;
        if (!d || !Array.isArray(d.time)) continue;
        const di = d.time.indexOf(date);
        if (di < 0) continue;
        const w = weights[m.modelId] || 0.05;
        if (d.temperature_2m_max && d.temperature_2m_max[di] != null) {
          perVar.tmax.push([d.temperature_2m_max[di] - Captain().getBias(m.modelId, lead, "tmax"), w]);
          perVar.tmaxAll.push(d.temperature_2m_max[di]);
          const low = d.temperature_2m_max_p10 && d.temperature_2m_max_p10[di];
          const high = d.temperature_2m_max_p90 && d.temperature_2m_max_p90[di];
          if (low != null) perVar.tmaxP10.push(low - Captain().getBias(m.modelId, lead, "tmax"));
          if (high != null) perVar.tmaxP90.push(high - Captain().getBias(m.modelId, lead, "tmax"));
        }
        if (d.temperature_2m_min && d.temperature_2m_min[di] != null) perVar.tmin.push([d.temperature_2m_min[di] - Captain().getBias(m.modelId, lead, "tmin"), w]);
        if (d.precipitation_sum && d.precipitation_sum[di] != null) perVar.precip.push([Math.max(0, d.precipitation_sum[di] - Captain().getBias(m.modelId, lead, "precip")), w]);
        const pressureArr = d.pressure_msl_mean || d.pressure_msl;
        if (pressureArr && pressureArr[di] != null) perVar.pressure.push(pressureArr[di]);
      }
      const tmax = wmean(perVar.tmax);
      const tminRaw = wmean(perVar.tmin);
      const spreadLo = pct(perVar.tmaxAll, 0.1);
      const spreadHi = pct(perVar.tmaxAll, 0.9);
      const ensembleLo = pct(perVar.tmaxP10, 0.1);
      const ensembleHi = pct(perVar.tmaxP90, 0.9);
      const tmin = tmax != null && tminRaw != null ? Math.min(tminRaw, tmax) : tminRaw;
      let bandLo = ensembleLo != null ? (spreadLo == null ? ensembleLo : Math.min(spreadLo, ensembleLo)) : spreadLo;
      let bandHi = ensembleHi != null ? (spreadHi == null ? ensembleHi : Math.max(spreadHi, ensembleHi)) : spreadHi;
      const cal = tmax != null ? Captain().getEnsembleBand(lead) : null;
      if (cal) {
        bandLo = bandLo == null ? tmax + cal.p10 : Math.min(bandLo, tmax + cal.p10);
        bandHi = bandHi == null ? tmax + cal.p90 : Math.max(bandHi, tmax + cal.p90);
      }
      daily.push({
        date,
        tmax, tmin,
        tmaxP10: tmax != null && bandLo != null ? Math.round(Math.min(tmax, bandLo) * 10) / 10 : null,
        tmaxP90: tmax != null && bandHi != null ? Math.round(Math.max(tmax, bandHi) * 10) / 10 : null,
        precip: wmean(perVar.precip),
        precipProb: pct(models.map(m => atDate(m, "precipitation_probability_max", date)), 0.5),
        wind: wmean(models.map(m => {
          const value = atDate(m, "wind_speed_10m_max", date);
          return value == null ? null : [value, weights[m.modelId] || 0.05];
        }).filter(Boolean)),
        windDir: pct(models.map(m => atDate(m, "wind_direction_10m_dominant", date)), 0.5),
        code: (() => { const c = pct(models.map(m => atDate(m, "weather_code", date)), 0.5); return c == null ? 3 : Math.round(c); })(),
        pressure: wmean(perVar.pressure.map(p => [p, 1])),
        sunrise: base.sunrise ? base.sunrise[i] : null,
        sunset: base.sunset ? base.sunset[i] : null,
        source: "models",
      });
    }
    state.daily = daily;

    /* Bronraad (SoulSwarm-doctrine): elke bron tegen haar eigen normaal én tegen
       de groep. Alleen spreken als een bron ≥ 2°C afwijkt van de groepsmédiaan;
       alles daaronder is bewuste stilte. */
    state.modelDevs = (() => {
      const vals = models.map(m => ({ id: m.modelId, v: m.daily && m.daily.temperature_2m_max ? m.daily.temperature_2m_max[0] : null }))
        .filter(x => x.v != null);
      if (vals.length < 3) return [];
      const sorted = vals.map(x => x.v).sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      return vals
        .map(x => ({ id: x.id, dev: Math.round((x.v - med) * 10) / 10 }))
        .filter(x => Math.abs(x.dev) >= 2)
        .sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev));
    })();
    state.lastLoaded = new Date().toISOString();
  }

  async function loadWeather() {
    const loc = state.location;
    if (!loc) return;
    state.locToken = (state.locToken || 0) + 1;
    const token = state.locToken;
    state.units = computeUnits(loc);
    state.quiet = false;
    document.body.classList.remove("no-anim");
    show("error-banner", false);

    const locKey = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;

    /* Fase 1 — snel: alleen wat de app direct bruikbaar maakt. De bezoeker
       ziet het weer binnen enkele seconden in plaats van na alles. */
    setLoadingStep("load_sources");
    const [modelsRes, metNoRes, min15Res, hourlyRes, geoSphereDailyRes, geoSphereNowcastRes] = await Promise.allSettled([
      Promise.allSettled(API().OM_MODELS.map(m => API().fetchOmModel(loc.lat, loc.lon, m.id))),
      API().fetchMetNo(loc.lat, loc.lon),
      API().fetchMinutely15(loc.lat, loc.lon),
      API().fetchHourly(loc.lat, loc.lon),
      API().fetchGeoSphere(loc.lat, loc.lon),
      API().fetchGeoSphereNowcast(loc.lat, loc.lon),
    ]);
    if (token !== state.locToken) return;

    const models = [];
    const sourcesOk = new Set(), sourcesFail = new Set();
    if (modelsRes.status === "fulfilled") {
      /* Per model apart afhandelen: één uitgevallen model mag de andere
         zeven Open-Meteo-modellen nooit meenemen in de val. */
      API().OM_MODELS.forEach((m, idx) => {
        const r = modelsRes.value[idx];
        const v = r && r.status === "fulfilled" ? r.value : null;
        if (v && v.daily && v.daily.time && v.daily.time.length) {
          models.push({ modelId: m.id, name: m.name, daily: v.daily, utcOffsetSeconds: v.utcOffsetSeconds });
          sourcesOk.add(m.name);
        } else {
          sourcesFail.add(m.name);
        }
      });
    } else {
      for (const m of API().OM_MODELS) sourcesFail.add(m.name);
    }
    if (metNoRes.status === "fulfilled" && metNoRes.value) {
      models.push({ modelId: "metno_api", name: "MET Norway", daily: metNoRes.value.daily });
      sourcesOk.add("MET Norway API");
    } else sourcesFail.add("MET Norway API");
    if (geoSphereDailyRes.status === "fulfilled" && geoSphereDailyRes.value) {
      const geo = geoSphereDailyRes.value;
      models.push({ modelId: geo.modelId, name: geo.name, daily: geo.daily, utcOffsetSeconds: geo.utcOffsetSeconds });
      sourcesOk.add(geo.name);
    } else if (API().geoSphereDailySupported(loc.lat, loc.lon)) sourcesFail.add("GeoSphere Austria");
    state.sourcesOk = [...sourcesOk];
    state.sourcesFail = [...sourcesFail];

    if (!models.length) {
      showError(I18N().t("error_title"), I18N().t("error_body"));
      return;
    }

    const weights = Captain().computeWeights(locKey).weights;
    state.rawModels = models;
    state.utcOffsetSeconds = (models.find(m => m.utcOffsetSeconds != null) || {}).utcOffsetSeconds || 0;
    buildDaily(models, weights);
    const openMeteoMin15 = min15Res.status === "fulfilled" && Array.isArray(min15Res.value) ? min15Res.value : [];
    const geoSphereMin15 = geoSphereNowcastRes.status === "fulfilled" && Array.isArray(geoSphereNowcastRes.value) ? geoSphereNowcastRes.value : [];
    state.min15 = openMeteoMin15.length ? openMeteoMin15 : geoSphereMin15;
    state.hourly = hourlyRes.status === "fulfilled" ? hourlyRes.value : [];
    state.air = null;
    state.warnings = [];
    state.circulation = null;
    state.seasonal = null;
    state.extended = [];
    state.caeliaProfile = null;
    state.caeliaInfo = null;

    /* Device AI v1: geleerde systeembericht-correctie op dag 1-16 */
    try { state.daily = Captain().applyDeviceAI(locKey, state.daily); } catch { /* mag nooit breken */ }

    /* Meteen tonen: de app is nu bruikbaar */
    renderAll(false);
    saveSnapshot();

    /* Fase 2 — verfijningen op de achtergrond: luchtkwaliteit, waarschuwingen,
       lange termijn en het lerende brein. */
    enrichWeather(loc, locKey, token);
  }

  async function enrichWeather(loc, locKey, token) {
    let weights = Captain().computeWeights(locKey).weights;
    try { await Captain().verifyAndLearn(locKey, loc.lat, loc.lon); weights = Captain().computeWeights(locKey).weights; } catch { /* leren mag nooit breken */ }
    try { Captain().recordPredictions(locKey, state.rawModels || []); } catch { /* negeer */ }

    const [airRes, warningsRes, circRes, teleRes, seasonRes, archiveRes] = await Promise.allSettled([
      API().fetchAirQuality(loc.lat, loc.lon),
      API().fetchWarnings(loc.countryCode),
      API().fetchCirculation(),
      API().fetchTeleconnection(),
      API().fetchSeasonal(loc.lat, loc.lon),
      API().fetchArchive(loc.lat, loc.lon),
    ]);
    if (token !== state.locToken) return;
    state.air = airRes.status === "fulfilled" ? airRes.value : null;
    state.warnings = warningsRes.status === "fulfilled" ? warningsRes.value : [];
    try { showWarningNotifications(); } catch { /* melding mag nooit breken */ }
    state.circulation = circRes.status === "fulfilled" ? circRes.value : null;
    /* Echte NOAA-teleconnectie-indexen (NAO/AO/ONI) — verrijkt het
       circulatiepaneel en geeft CAELIA circulatie-matching voor analogen */
    state.tele = teleRes.status === "fulfilled" ? teleRes.value : null;
    state.seasonal = seasonRes.status === "fulfilled" ? seasonRes.value : null;

    let brainArchive = null;
    try {
      if (archiveRes.status !== "fulfilled") throw new Error("archief onbeschikbaar");
      const archive = archiveRes.value;
      if (token !== state.locToken) return;
      brainArchive = archive;
      const profile = Caelia().buildClimateProfile(archive);
      state.caeliaProfile = profile;
      const ext = Caelia().extendTo40(state.daily, profile, archive, Captain().hasLearning());
      state.extended = ext.days;
      state.caeliaInfo = { analogYears: ext.analogYears, regimes: ext.regimes, hasProfile: !!profile };
    } catch {
      state.extended = [];
      state.caeliaInfo = null;
    }

    /* Hercombineer dag 1-16 met de verse, geleerde gewichten */
    if (state.rawModels && state.rawModels.length) {
      buildDaily(state.rawModels, weights);
      try { state.daily = Captain().applyDeviceAI(locKey, state.daily); } catch { /* negeer */ }
    }

    if (token !== state.locToken) return;
    renderAll(false);

    /* CAELIA v9 Neural Brain traint onzichtbaar op de achtergrond */
    if (brainArchive && state.extended.length) startCaeliaBrain(brainArchive);
  }

  function caeliaReady(ev) {
    /* het brein verbetert de lange termijn onzichtbaar op de achtergrond */
    if (Array.isArray(ev.extended) && ev.extended.length) state.extended = ev.extended;
    state.caeliaBrain = ev.report || null;
    try { renderScoreboard(); } catch { /* scoreboard mag nooit breken */ }
    if (state.page === "days40") { state.quiet = true; document.body.classList.add("no-anim"); renderDays40(); }
  }

  function directCaeliaBrain(payload) {
    /* Nette terugval (Node/vm-tests, oude browsers, worker-fout): de
       directe aanroep — exact het gedrag vóór de Web Worker. */
    try {
      Caelia().startCaeliaBrain(payload, ev => { if (ev.phase === "ready") caeliaReady(ev); });
    } catch { /* brein nooit blokkeren */ }
  }

  async function startCaeliaBrain(archive) {
    const loc = state.location;
    try {
      /* collectieve snapshot ophalen vóór training (collectieve warm start);
         in de worker draait federate.js niet mee, dus de gewichten gaan mee in de payload */
      let collective = null;
      if (window.ClimoraFederate) {
        try { await window.ClimoraFederate.fetchSnapshot(); } catch { /* offline ok */ }
        try { collective = window.ClimoraFederate.warmFor(loc.lat, loc.lon); } catch { collective = null; }
      }
      /* Teleconnectie-context meesturen: alleen de archiefdatums + laatste 10
         dagen, zodat de postMessage-clone klein blijft (worker heeft geen
         netwerk-API's). */
      let tele = null;
      try {
        const t = state.tele;
        if (t && t.current) {
          let dailyMap = null;
          if (t.dailyMap) {
            dailyMap = {};
            const dates = [];
            if (archive && Array.isArray(archive.time)) dates.push(...archive.time);
            for (let i = 0; i < 10; i++) {
              dates.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
            }
            for (const k of dates) if (t.dailyMap[k]) dailyMap[k] = t.dailyMap[k];
          }
          tele = { current: t.current, dailyMap };
        }
      } catch { tele = null; }
      const payload = {
        lat: loc.lat, lon: loc.lon,
        daily: state.daily, extended: state.extended, archive, collective, tele,
      };
      /* Web Worker: de zware training (neuraal + boosting + RNN + AnEn) draait
         off-thread zodat scrollen soepel blijft. Zonder Worker-ondersteuning
         of bij een fout/timeout: nette terugval naar directCaeliaBrain. */
      let w = null;
      try {
        if (typeof Worker === "undefined") { directCaeliaBrain(payload); return; }
        w = new Worker("js/caelia-worker.js?v=20261216ui25");
        w.onerror = () => { try { w.terminate(); } catch { /* negeer */ } directCaeliaBrain(payload); };
        w.onmessage = (msg) => {
          const d = msg.data || {};
          if (d.type === "done" && d.ev) {
            try { w.terminate(); } catch { /* negeer */ }
            /* warm start/metadata/gedachten uit de worker-shim terug naar localStorage */
            try {
              const st = d.storage || {};
              for (const k of Object.keys(st)) localStorage.setItem(k, st[k]);
            } catch { /* vol of privémodus: negeer */ }
            /* donatie aan het collectieve brein na een geslaagde poort */
            try {
              const rep = d.ev.report;
              if (window.ClimoraFederate && rep && rep.qualityGate && rep.qualityGate.passed && rep.weightsPayload) {
                window.ClimoraFederate.donate(loc.lat, loc.lon, rep.weightsPayload, 1, rep.brainVersion || "v11");
              }
            } catch { /* federatie mag nooit breken */ }
            caeliaReady(d.ev);
          } else if (d.type === "error") {
            try { w.terminate(); } catch { /* negeer */ }
            directCaeliaBrain(payload);
          }
        };
        /* bestaande brein-gewichten/metadata als seed meegeven aan de shim */
        const seed = {};
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && (k.indexOf("caelia_brain_") === 0 || k === "caelia_thoughts_v1")) seed[k] = localStorage.getItem(k);
          }
        } catch { /* negeer */ }
        w.postMessage({ type: "train", payload, storage: seed });
      } catch {
        try { if (w) w.terminate(); } catch { /* negeer */ }
        directCaeliaBrain(payload);
      }
    } catch { /* brein nooit blokkeren */ }
  }

  /* ── Render: alles ─────────────────────────────────── */
  function renderAll(learned) {
    const loc = state.location;
    $("location-name").textContent = loc.name + (loc.countryCode ? " " + loc.countryCode.toUpperCase() : "");
    document.title = `ClimoraWeather — ${loc.name}`;

    /* Achtergrond-verfijningen (leren, 40-daagse) mogen de pagina niet
       laten flikkeren: entree-animaties spelen alleen bij een verse load. */
    if (learned) state.quiet = true;
    document.body.classList.toggle("no-anim", !!state.quiet);

    /* Eerst zichtbaar maken, DAN tekenen — anders meten canvasen 0px breedte */
    show("app-root", true);
    show("loading", false);

    renderWarnings();
    renderFavs();
    updateUnitToggle();
    updateNotifyToggle();
    renderHome();
    renderDays40();
    renderAir();
    renderScoreboard();
    renderStaticTexts();
    if (state.page === "radar") {
      window.ClimoraRadar.init(loc.lat, loc.lon, "radar-map", 7);
      renderNowcast();
    }
  }

  /* ── Meldingen bij weerwaarschuwingen (bel in de topbar) ── */
  function notifySupported() { return typeof window !== "undefined" && "Notification" in window; }
  function notifyEnabled() {
    try { return localStorage.getItem("climora_notify") === "1"; } catch { return false; }
  }
  function updateNotifyToggle() {
    const btn = $("notify-toggle");
    if (!btn) return;
    if (!notifySupported()) { show("notify-toggle", false); return; }
    show("notify-toggle", true);
    const on = notifyEnabled() && Notification.permission === "granted";
    btn.classList.toggle("notify-on", on);
    btn.title = I18N().t(on ? "notify_on" : "notify_off");
    btn.setAttribute("aria-label", btn.title);
  }
  async function showWarningNotifications() {
    if (!notifySupported() || Notification.permission !== "granted" || !notifyEnabled()) return;
    if (!state.warnings || !state.warnings.length) return;
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem("climora_notified") || "{}"); } catch { seen = {}; }
    /* vergeten meldingen ouder dan 30 dagen opruimen */
    const now = Date.now(), cutoff = now - 30 * 86400000;
    for (const k of Object.keys(seen)) if (typeof seen[k] !== "number" || seen[k] < cutoff) delete seen[k];
    const fresh = state.warnings.filter(x => {
      const key = `${x.level}|${x.title}|${x.area}`;
      if (seen[key]) return false;
      seen[key] = now;
      return true;
    });
    try { localStorage.setItem("climora_notified", JSON.stringify(seen)); } catch { /* quota */ }
    if (!fresh.length) return;
    const worst = fresh.some(x => x.level === "rood") ? "rood" : fresh.some(x => x.level === "oranje") ? "oranje" : "geel";
    const label = worst === "rood" ? I18N().t("warn_red") : worst === "oranje" ? I18N().t("warn_orange") : I18N().t("warn_yellow");
    const locName = state.location && state.location.name ? state.location.name : "";
    const body = fresh.slice(0, 3).map(x => x.title).join(" · ") + (locName ? ` — ${locName}` : "");
    const opts = { body, tag: "climora-warn", icon: "assets/icon-192.png", badge: "assets/icon-192.png" };
    try {
      if (navigator.serviceWorker) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) { await reg.showNotification(label, opts); return; }
      }
      new Notification(label, opts);
    } catch { /* melding mag nooit breken */ }
  }

  function renderWarnings() {
    const el = $("warnings-banner");
    const w = state.warnings;
    if (!w || !w.length) { show("warnings-banner", false); return; }
    const worst = w.some(x => x.level === "rood") ? "code-rood" : w.some(x => x.level === "oranje") ? "code-oranje" : "";
    el.classList.toggle("code-rood", worst === "code-rood");
    el.classList.toggle("code-oranje", worst === "code-oranje");
    const label = lvl => lvl === "rood" ? I18N().t("warn_red") : lvl === "oranje" ? I18N().t("warn_orange") : I18N().t("warn_yellow");
    el.innerHTML = w.slice(0, 3).map(x =>
      `<div class="warn-item"><span class="warn-level">${escapeHtml(label(x.level))}</span><strong>${escapeHtml(x.title)}</strong>` +
      (x.area ? ` — ${escapeHtml(x.area)}` : "") + `</div>`
    ).join("") + (w.length > 3 ? `<div class="warn-item muted small">${escapeHtml(I18N().t("more_warnings", { n: w.length - 3 }))}</div>` : "");
    show("warnings-banner", true);
  }

  /* ── Pagina: Home ──────────────────────────────────── */
  function renderHome() {
    const u = state.units;
    const loc = state.location;
    const d0 = state.daily[0];
    if (!d0) return;

    /* Huidige temp: voorkeur 15-min-nowcast, anders uurdata */
    const current = state.min15[0] && state.min15[0].temp != null ? state.min15[0] : state.hourly[0] || null;

    /* Hero-oordeel */
    const score = outdoorScore(d0);
    const verdictKey = score >= 7 ? "hero_good" : score >= 4 ? "hero_moderate" : "hero_bad";
    const verdict = $("hero-verdict");
    verdict.textContent = I18N().t(verdictKey, { loc: loc.name });
    verdict.className = "hero-verdict" + (score < 7 ? (score >= 4 ? " moderate" : " bad") : "");

    const heroCode = current && current.code != null ? current.code : d0.code;
    const dayNow = isDayNow(d0);
    const hasCurrent = current && current.temp != null;
    $("hero-temp").textContent = hasCurrent ? `${u.temp(current.temp)}${u.tempUnit}` : d0.tmax != null ? `${u.temp(d0.tmax)}${u.tempUnit}` : "—";
    $("hero-eyebrow").textContent = I18N().t(hasCurrent ? "hero_eyebrow" : "hero_daily_eyebrow");
    $("hero-live").textContent = I18N().t(hasCurrent ? "current_label" : "today");
    const feelsNow = current && current.feelsLike != null ? current.feelsLike : null;
    $("hero-feels").textContent = feelsNow != null ? I18N().t("feels_temp", { v: `${u.temp(feelsNow)}${u.tempUnit}` }) : "";
    $("hero-desc").textContent = I18N().weatherLabel(heroCode);

    /* Zeldzaamheidspoort: spreek alleen als de wiskunde het eist.
     Z-score van vandaag t.o.v. het 40-jarig klimaatgemiddelde (eigen archief). */
    const rar = $("hero-rarity");
    if (rar) {
      const prof = state.caeliaProfile;
      const doy = prof && d0 ? dayOfYearNum(d0.date) : null;
      const p = prof && doy != null ? prof[doy] : null;
      const z = p && p.tmaxStd > 0 && d0.tmax != null ? (d0.tmax - p.tmaxMean) / p.tmaxStd : null;
      if (z != null && Math.abs(z) >= 1.5) {
        /* consumententaal: geen sigma's, gewoon "ongewoon" */
        rar.textContent = I18N().t(z > 0 ? "rarity_warm" : "rarity_cold");
        rar.className = "hero-rarity " + (z > 0 ? "warm" : "cold");
      } else {
        /* stilte: niets zeggen is ook een beslissing */
        rar.textContent = "";
        rar.className = "hero-rarity hidden";
      }
    }

    /* Bronraad: alleen bronnen die afwijken worden genoemd (stilte-first) */
    const md = $("model-devs");
    if (md) {
      const devs = state.modelDevs || [];
      if (devs.length) {
        md.textContent = I18N().t("model_devs", {
          list: devs.map(d => `${(Captain().MODEL_NAMES[d.id] || d.id)} ${d.dev > 0 ? "+" : "−"}${Math.abs(d.dev).toString().replace(".", ",")}°`).join(" · "),
        });
        md.classList.remove("hidden");
      } else {
        md.classList.add("hidden");
      }
    }

    /* Weericoon + dynamische hemel-achtergrond + scène-landschap */
    $("hero-icon").innerHTML = window.ClimoraIcons.svg(heroCode, dayNow);
    $("hero-card").className = "hero-card " + skyClass(heroCode, dayNow);
    const scene = $("hero-scene");
    if (scene) {
      scene.style.backgroundImage = `url("../assets/scenes/${sceneFor(heroCode)}.jpg")`;
      scene.classList.toggle("scene-night", !dayNow);
    }

    /* Snelle chips: max/min, vochtigheid, wind */
    const chips = [];
    if (d0.tmax != null) chips.push({ icon: "arrow-up", text: `${u.temp(d0.tmax)}${u.tempUnit}` });
    if (d0.tmin != null) chips.push({ icon: "arrow-down", text: `${u.temp(d0.tmin)}${u.tempUnit}` });
    if (current && current.humidity != null) chips.push({ icon: "droplet", text: `${Math.round(current.humidity)}%` });
    if (current && current.wind != null) chips.push({ icon: "wind", text: `${u.wind(current.wind)} ${u.windUnit}` });
    $("hero-chips").innerHTML = chips.map(c => `<span class="chip">${uiIcon(c.icon)}<span>${escapeHtml(c.text)}</span></span>`).join("");

    /* Droog-tot-berekening uit 15-min-nowcast */
    const dryInfo = computeDryUntil();
    const details = [];
    if (d0.tmax != null) details.push(`<li><strong>${escapeHtml(I18N().t("max_today", { v: `${u.temp(d0.tmax)}${u.tempUnit}` }))}</strong></li>`);
    if (d0.tmin != null) details.push(`<li><strong>${escapeHtml(I18N().t("min_tonight", { v: `${u.temp(d0.tmin)}${u.tempUnit}` }))}</strong></li>`);
    if (d0.pressure != null) details.push(`<li>${escapeHtml(I18N().t("pressure_label", { v: Math.round(d0.pressure) }))}</li>`);
    if (dryInfo) details.push(`<li>${escapeHtml(dryInfo)}</li>`);
    $("hero-details").innerHTML = details.join("");

    /* Mini-radar + samenvatting */
    $("radar-mini-title").textContent = I18N().t("nav_radar");
    const next3 = state.min15.slice(0, 12);
    $("radar-summary").textContent = rainSentence(next3);
    const rainingNow = next3.length && (next3[0].precip || 0) > 0.05;
    $("radar-next").textContent = !rainingNow && d0.precipProb != null
      ? I18N().t("rain_chance_today", { pct: Math.round(d0.precipProb) })
      : "";

    /* Mini-radar in de hero-kaart */
    queueRadarMini(loc);

    /* Snel overzicht */
    renderOverview(d0, current);

    /* 24 uur + zon + weekstrip */
    renderHours24();
    renderWeek();

    /* Time-travel preview actief? Dan blijft die staan na een her-render. */
    if (heroPreview) paintHeroPreview(heroPreview);
    preloadScenes();

    /* Direct zichtbare 60-min neerslagbalkjes (0 ms, vóór Leaflet) */
    renderMiniNowcast();
  }

  function isDayNow(d0) {
    const parse = iso => iso ? parseInt(iso.slice(11, 13), 10) * 60 + parseInt(iso.slice(14, 16), 10) : null;
    const now = new Date(Date.now() + (state.utcOffsetSeconds || 0) * 1000);
    const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
    const rise = parse(d0.sunrise), set = parse(d0.sunset);
    if (rise == null || set == null) return nowMin >= 7 * 60 && nowMin < 20 * 60;
    return nowMin >= rise && nowMin < set;
  }

  /* Weertype -> scène-landschap achter de hero */
  function sceneFor(code) {
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
    if (code >= 95) return "storm";
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
    if (code >= 51 && code <= 57) return "drizzle";
    if (code === 45 || code === 48) return "fog";
    if (code === 3) return "cloudy";
    if (code === 1 || code === 2) return "partly";
    return "clear";
  }

  /* ── Time-travel hero: tik op een uur of dag en de hero toont dat moment.
     Nog een keer tikken (of op #hero-live) keert terug naar het actuele weer. ── */
  let heroPreview = null; /* { type: "hour" | "day", idx } */

  function paintHeroPreview(p) {
    const u = state.units;
    let slot = null;
    if (p.type === "hour") {
      const source = state.hourly.length >= 2 ? state.hourly : state.min15.filter((_, i) => i % 4 === 0);
      slot = source[p.idx] || null;
    } else {
      const d = state.daily[p.idx];
      if (d) slot = { temp: d.tmax, feelsLike: null, code: d.code, isDay: true, timeLabel: dayName(d.date, p.idx), humidity: null, wind: d.wind, precipProb: d.precipProb };
    }
    if (!slot) { resetHeroPreview(); return; }
    const code = slot.code != null ? slot.code : 3;
    const isDay = slot.isDay != null ? slot.isDay : true;
    $("hero-temp").textContent = slot.temp != null ? `${u.temp(slot.temp)}${u.tempUnit}` : "—";
    $("hero-feels").textContent = slot.feelsLike != null ? I18N().t("feels_temp", { v: `${u.temp(slot.feelsLike)}${u.tempUnit}` }) : "";
    $("hero-desc").textContent = I18N().weatherLabel(code);
    $("hero-icon").innerHTML = window.ClimoraIcons.svg(code, isDay);
    $("hero-card").className = "hero-card " + skyClass(code, isDay);
    const scene = $("hero-scene");
    if (scene) {
      scene.style.backgroundImage = `url("../assets/scenes/${sceneFor(code)}.jpg")`;
      scene.classList.toggle("scene-night", !isDay);
    }
    const chips = [];
    if (slot.precipProb != null) chips.push({ icon: "droplet", text: `${Math.round(slot.precipProb)}%` });
    if (slot.wind != null) chips.push({ icon: "wind", text: `${u.wind(slot.wind)} ${u.windUnit}` });
    if (slot.humidity != null) chips.push({ icon: "droplet", text: `${Math.round(slot.humidity)}%` });
    $("hero-chips").innerHTML = chips.map(c => `<span class="chip">${uiIcon(c.icon)}<span>${escapeHtml(c.text)}</span></span>`).join("");
    const rar = $("hero-rarity");
    if (rar) rar.className = "hero-rarity hidden";
    const live = $("hero-live");
    if (live) {
      live.textContent = (slot.timeLabel || "") + " · ↺";
      live.classList.add("back-live");
      live.title = I18N().t("back_live_title");
    }
  }

  function resetHeroPreview() {
    const wasActive = !!heroPreview;
    heroPreview = null;
    const live = $("hero-live");
    if (live) { live.classList.remove("back-live"); live.title = ""; }
    if (wasActive) renderHome();
  }

  /* Polder-scènes van de komende uren/dagen van tevoren binnenhalen,
     zodat de hero-preview zonder laadmoment wisselt. */
  const preloadedScenes = new Set();
  function preloadScenes() {
    try {
      if (typeof Image === "undefined") return; /* testomgeving: preload overslaan */
      const codes = state.hourly.slice(0, 24).map(s => s.code)
        .concat(state.daily.slice(0, 7).map(d => d.code))
        .filter(c => c != null);
      const scenes = [...new Set(codes.map(sceneFor))].filter(s => !preloadedScenes.has(s));
      if (!scenes.length) return;
      scenes.forEach(s => preloadedScenes.add(s));
      const load = () => { try { scenes.forEach(s => { const img = new Image(); img.src = `../assets/scenes/${s}.jpg`; }); } catch { /* negeer */ } };
      if (window.requestIdleCallback) { window.requestIdleCallback(load, { timeout: 2500 }); return; }
      setTimeout(load, 1200);
    } catch { /* preload mag nooit breken */ }
  }

  /* Huidige weer delen als afbeelding: Web Share (bestand) -> klembord -> download. */
  async function shareWeather() {
    const heroTemp = ($("hero-temp").textContent || "").trim();
    const heroDesc = ($("hero-desc").textContent || "").trim();
    const place = state.location && state.location.name ? state.location.name : "";
    if (!heroTemp || !place) return;
    const night = $("hero-scene").classList.contains("scene-night");
    const m = ($("hero-card").className || "").match(/sky-([a-z]+)/);
    const sky = night ? "night" : (m ? m[1] : "cloudy");
    const pals = {
      clear: ["#2563eb", "#3b82f6"],
      cloudy: ["#475569", "#64748b"],
      rain: ["#1e3a8a", "#1d4ed8"],
      storm: ["#312e81", "#4c1d95"],
      night: ["#0b1120", "#1e293b"]
    };
    const pal = pals[sky] || pals.cloudy;
    const W = 1000, H = 520;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, pal[0]); bg.addColorStop(1, pal[1]);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * .8, H * .25, 10, W * .8, H * .25, 280);
    glow.addColorStop(0, sky === "clear" && !night ? "rgba(251,191,36,.5)" : "rgba(255,255,255,.16)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.font = '600 30px "Plus Jakarta Sans", "Nunito", system-ui';
    ctx.fillText(place.toUpperCase(), 64, 96);
    ctx.fillStyle = "#ffffff";
    ctx.font = '800 150px "Plus Jakarta Sans", "Nunito", system-ui';
    ctx.fillText(heroTemp, 58, 268);
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.font = '600 34px "Plus Jakarta Sans", "Nunito", system-ui';
    ctx.fillText(heroDesc, 64, 340);
    const now = new Date();
    const loc = I18N().lang === "en" ? "en-GB" : I18N().lang === "de" ? "de-DE" : "nl-NL";
    const dateLine = now.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" });
    ctx.fillStyle = "rgba(255,255,255,.72)";
    ctx.font = '500 24px "Plus Jakarta Sans", "Nunito", system-ui';
    ctx.fillText(dateLine.charAt(0).toUpperCase() + dateLine.slice(1), 64, 398);
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.font = '700 26px "Plus Jakarta Sans", "Nunito", system-ui';
    ctx.fillText("Climora", W - 168, H - 48);
    const svg = document.querySelector("#hero-icon svg");
    if (svg) {
      try {
        const xml = new XMLSerializer().serializeToString(svg);
        const img = new Image();
        await new Promise(res => { img.onload = res; img.onerror = res; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml); });
        ctx.drawImage(img, W - 320, 84, 226, 226);
      } catch { /* icoon is optioneel */ }
    }
    const blob = await new Promise(res => cv.toBlob(res, "image/png"));
    if (!blob) return;
    const file = new File([blob], "climora-weer.png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Climora", text: heroDesc }); return; } catch { /* afgebroken -> klembord/download */ }
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    } catch {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "climora-weer.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  }

  /* Instant boot: laatste bekende weergave direct uit localStorage tonen
     en daarna stilletjes verversen. Cache is een extra — valt hij weg,
     dan start de app gewoon zoals altijd. */
  function snapshotKey() {
    if (!state.location) return null;
    return "climora_snap_" + Math.round(state.location.lat * 100) + "_" + Math.round(state.location.lon * 100);
  }
  function saveSnapshot() {
    const k = snapshotKey();
    if (!k) return;
    try {
      localStorage.setItem(k, JSON.stringify({
        t: Date.now(),
        daily: state.daily,
        hourly: state.hourly.slice(0, 48),
        min15: state.min15.slice(0, 12),
        extended: state.extended,
      }));
    } catch { /* quota: nooit kritiek */ }
  }
  function trySnapshotBoot() {
    const k = snapshotKey();
    if (!k) return false;
    let snap = null;
    try { snap = JSON.parse(localStorage.getItem(k)); } catch { return false; }
    if (!snap || !Array.isArray(snap.daily) || !snap.daily.length) return false;
    if (Date.now() - (snap.t || 0) > 6 * 3600 * 1000) return false;
    state.daily = snap.daily;
    state.hourly = Array.isArray(snap.hourly) ? snap.hourly : [];
    state.min15 = Array.isArray(snap.min15) ? snap.min15 : [];
    state.extended = Array.isArray(snap.extended) ? snap.extended : [];
    try { renderAll(false); } catch { return false; }
    return true;
  }

  /* Mini-radar pas initialiseren zodra de kaart in beeld komt (of direct als
     de browser geen IntersectionObserver kent). Scheelt Leaflet-parse werk. */
  let miniRadarStarted = false;
  function queueRadarMini(loc) {
    const el = $("radar-mini");
    if (!el) return;
    if (miniRadarStarted || !("IntersectionObserver" in window)) {
      miniRadarStarted = true;
      window.ClimoraRadar.init(loc.lat, loc.lon, "radar-mini", 7);
      return;
    }
    miniRadarStarted = true;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        io.disconnect();
        const l = state.location;
        if (l) window.ClimoraRadar.init(l.lat, l.lon, "radar-mini", 7);
      }
    }, { rootMargin: "250px" });
    io.observe(el);
  }

  function skyClass(code, day) {
    if (!day) return "sky-night";
    if (code === 0 || code === 1) return "sky-clear";
    if (code <= 48) return "sky-cloudy";
    if (code <= 67 || (code >= 80 && code < 95)) return "sky-rain";
    if (code >= 95) return "sky-storm";
    return "sky-cloudy";
  }

  function computeDryUntil() {
    const slots = state.min15.length ? state.min15 : state.hourly;
    if (!slots.length || slots.some(s => s.precip == null)) return null;
    for (const s of slots) {
      if ((s.precip || 0) > 0.1) return I18N().t("rain_from", { time: s.timeLabel });
    }
    const last = slots[Math.min(slots.length - 1, 11)];
    return I18N().t("dry_until", { time: last.timeLabel });
  }

  function renderOverview(d0, current) {
    const u = state.units;
    const aq = state.air;
    const cards = [];

    /* 1. Neerslagkans */
    const prob = current && current.precipProb != null ? current.precipProb : d0.precipProb;
    const mm = d0.precip != null ? u.precip(d0.precip) : null;
    cards.push({
      icon: "cloud-rain", label: I18N().t("ov_precip"),
      value: prob != null ? `${Math.round(prob)}%` : "—",
      cls: prob == null ? "" : prob > 60 ? "bad" : prob > 30 ? "warn" : "good",
      subs: [computeDryUntil() || "", mm != null ? I18N().t("ov_precip_mm", { mm }) : ""].filter(Boolean),
    });

    /* 2. Wind & Windkracht */
    const windMs = current && current.wind != null ? current.wind : d0.wind;
    const bft = beaufort(windMs);
    const dirIdx = d0.windDir != null ? Math.round(d0.windDir / 45) % 8 : null;
    const compass = I18N().COMPASS[I18N().lang] || I18N().COMPASS.nl;
    const gust = current && current.gusts != null ? current.gusts : null;
    cards.push({
      icon: "wind", label: I18N().t("ov_wind"),
      value: bft != null ? `${bft} Bft` : "—",
      cls: bft >= 8 ? "bad" : bft >= 6 ? "warn" : "",
      subs: [
        bft != null ? I18N().t(`bft_${bft}`) : "",
        windMs != null ? `${u.wind(windMs)} ${u.windUnit}${dirIdx != null ? " " + compass[dirIdx] : ""}` : "",
        gust != null ? I18N().t("gusts", { v: `${u.wind(gust)} ${u.windUnit}` }) : "",
      ].filter(Boolean),
    });

    /* 3. UV-index */
    const uv = aq && aq.uv_index != null ? uvInfo(aq.uv_index) : null;
    cards.push({
      icon: "sun", label: I18N().t("ov_uv"),
      value: uv ? I18N().t("uv_index_label", { v: Math.round(aq.uv_index) }) : "—",
      cls: uv ? uv.cls : "",
      subs: uv ? [uv.label, uv.advice] : [],
    });

    /* 4. Luchtkwaliteit */
    const aqi = aq && aq.european_aqi != null ? aqiInfo(aq.european_aqi) : null;
    const pollenValues = aq ? [aq.alder_pollen, aq.birch_pollen, aq.grass_pollen].filter(v => v != null) : [];
    const pollen = pollenValues.length ? Math.max(...pollenValues) : null;
    cards.push({
      icon: "leaf", label: I18N().t("ov_air"),
      value: aq && aq.european_aqi != null ? I18N().t("aqi_label", { v: Math.round(aq.european_aqi) }) : "—",
      cls: aqi ? aqi.cls : "",
      subs: [aqi ? aqi.label : "", pollen != null ? (pollen > 20 ? I18N().t("pollen_high") : I18N().t("pollen_low")) : ""].filter(Boolean),
    });

    $("overview-grid").innerHTML = cards.map(c => `
      <div class="card ov-card">
        <div class="ov-label"><span class="ov-icon">${uiIcon(c.icon)}</span>${escapeHtml(c.label)}</div>
        <div class="ov-value ${c.cls}">${escapeHtml(c.value)}</div>
        ${c.subs.map(s => `<div class="ov-sub">${escapeHtml(s)}</div>`).join("")}
      </div>`).join("");
  }

  function renderHours24() {
    const u = state.units;
    const loc = state.location;
    /* De kop noemt 24 uur: gebruik ook werkelijk 24 uurstappen. De korte
       15-minutenreeks is alleen een terugval als uurdata ontbreekt. */
    const source = state.hourly.length >= 2 ? state.hourly : state.min15.filter((_, i) => i % 4 === 0);
    const slots = source.slice(0, state.hoursExpanded ? 48 : 24);
    /* Vangnet: als de 15-minuten-slots geen temperatuur bevatten, vul ze aan
       vanuit de uurdata (zelfde datum + zelfde uur). De grafiek staat dan
       nooit leeg terwijl de balkjes wél data tonen. */
    if (slots.length && slots.every(s => s.temp == null) && state.hourly.length) {
      for (const s of slots) {
        const hr = Math.floor((s.minutes || 0) / 60);
        const hit = state.hourly.find(h =>
          h.temp != null && h.time && h.time.slice(0, 10) === s.date &&
          Math.floor((h.minutes || 0) / 60) === hr);
        if (hit) s.temp = hit.temp;
      }
    }

    if (slots.length < 2) {
      $("hour-strip").innerHTML = "";
      $("hours-sub").textContent = I18N().t("hourly_unavailable");
      $("chart-caption").textContent = "";
      $("chart-local").textContent = "";
      show("hourly-chart", false);
      show("hours-more", false);
      return;
    }
    show("hourly-chart", true);
    $("h-hours").textContent = slots.length < (state.hoursExpanded ? 48 : 24)
      ? I18N().t("hours_short_title", { n: slots.length })
      : I18N().t(state.hoursExpanded ? "hours_title_long" : "hours_title", { loc: loc.name });
    $("hours-sub").textContent = I18N().t("hours_sub");
    const more = $("hours-more");
    if (more) {
      const has48 = source.length > 24;
      show("hours-more", has48);
      more.textContent = I18N().t(state.hoursExpanded ? "hours_less" : "hours_more");
    }

    /* Uurblokken: Nu + temp + neerslagkans */
    $("hour-strip").innerHTML = slots.map((s, i) => `
      <button type="button" class="hour-cell${i === 0 ? " now" : ""}" aria-pressed="false">
        <span class="h-time">${i === 0 ? escapeHtml(I18N().t("now_label")) : escapeHtml(s.timeLabel)}</span>
        <span class="h-icon">${window.ClimoraIcons.svg(s.code != null ? s.code : 3, s.isDay != null ? s.isDay : s.minutes >= 420 && s.minutes < 1200)}</span>
        <span class="h-temp">${s.temp != null ? u.temp(s.temp) + u.tempUnit : "—"}</span>
        <span class="h-precip">${s.precipProb != null ? Math.round(s.precipProb) + "%" : "—"}</span>
      </button>`).join("");

    /* Grafiek: blauwe lijn + neerslagstaven, piek-onderschrift */
    const points = slots.map(s => ({ tmax: s.temp == null ? null : u.temp(s.temp), tmin: null, p10: null, p90: null, precip: s.precip, label: s.timeLabel }));
    const hourlyCv = $("hourly-chart");
    hourlyCv._lastHourPoints = points;
    /* Geselecteerd uur behouden na her-render (taalwissel, fase 2, thema). */
    const prevSel = hourlyCv._tchart && hourlyCv._tchart.sel;
    window.ClimoraChart.drawTempChart(hourlyCv, points, { light: !themeIsDark(), sel: prevSel >= 0 ? prevSel : -1, font: "Plus Jakarta Sans" });
    if (prevSel != null && prevSel >= 0 && prevSel < slots.length) {
      const cells = $("hour-strip").querySelectorAll(".hour-cell");
      if (cells[prevSel]) { cells[prevSel].classList.add("sel"); cells[prevSel].setAttribute("aria-pressed", "true"); }
    }

    let peakI = 0;
    points.forEach((p, i) => { if (p.tmax != null && (points[peakI].tmax == null || p.tmax > points[peakI].tmax)) peakI = i; });
    const peak = points[peakI];
    $("chart-caption").textContent = peak.tmax != null
      ? I18N().t("chart_caption", { loc: loc.name, peak: peak.tmax, time: peak.label })
      : "";
    $("chart-local").textContent = I18N().t("chart_local", { loc: loc.name });
  }

  /* ── 7-daagse strip ─────────────────────────── */
  function renderWeek() {
    const u = state.units;
    const week = state.daily.slice(0, 7);
    if (!week.length) return;
    $("h-week").textContent = I18N().t("week_title");
    $("week-strip").innerHTML = week.map((d, i) => `
      <button type="button" class="week-cell${i === 0 ? " today" : ""}" data-idx="${i}" data-date="${escapeHtml(d.date)}" aria-label="${escapeHtml(dayName(d.date, i) + ": " + I18N().weatherLabel(d.code) + ", " + (d.tmax != null ? u.temp(d.tmax) + u.tempUnit : "—"))}">
        <span class="w-day">${escapeHtml(dayName(d.date, i))}</span>
        <span class="w-icon">${window.ClimoraIcons.svg(d.code, true)}</span>
        <span class="w-precip">${d.precipProb != null ? Math.round(d.precipProb) + "%" : "—"}</span>
        <span class="w-temp"><strong>${d.tmax != null ? u.temp(d.tmax) : "—"}°</strong><span>${d.tmin != null ? u.temp(d.tmin) : "—"}°</span></span>
      </button>`).join("");
  }

  /* ── Nowcast-strip op de radarpagina ───────── */
  /* Concrete regentaal (AccuWeather-patroon): wanneer droogt het op,
     wanneer begint het — altijd afgeleid uit de 15-minutenreeks. */
  function rainSentence(slots) {
    const wet = s => s && (s.precip || 0) > 0.05;
    if (!slots || !slots.length || slots.some(s => s.precip == null)) return I18N().t("nowcast_sub");
    const rainingNow = wet(slots[0]);
    if (rainingNow) {
      for (let i = 1; i < slots.length; i++) {
        if (!wet(slots[i])) {
          const restDry = slots.slice(i).every(s => !wet(s));
          return I18N().t(restDry ? "dries_at" : "rain_eases", { time: slots[i].timeLabel });
        }
      }
      return I18N().t("rain_last_hours", { h: 3 });
    }
    const idx = slots.findIndex(wet);
    if (idx > 0) return I18N().t("dry_until", { time: slots[idx].timeLabel });
    if (idx === 0) return I18N().t("rain_soon");
    return I18N().t("dry_foreseeable", { h: 3 });
  }

  function renderNowcast() {
    const u = state.units;
    const slots = (state.min15.length ? state.min15 : []).slice(0, 32);
    $("nowcast-title").textContent = I18N().t("nowcast_title");
    if (!slots.length) {
      $("nowcast-strip").innerHTML = "";
      $("nowcast-sub").textContent = I18N().t("nowcast_sub");
      return;
    }
    $("nowcast-sub").textContent = rainSentence(state.min15.slice(0, 12));
    $("nowcast-strip").innerHTML = slots.map((s, i) => {
      const mm = s.precip || 0;
      const drizzle = mm > 0 && mm <= 0.4;
      const lvl = mm <= 0.4 ? "nc-1" : mm <= 1.5 ? "nc-2" : mm <= 4 ? "nc-3" : "nc-4";
      return `<div class="nc-cell${i === 0 ? " now" : ""}${mm > 0 ? "" : " dry"}">
        <div class="h-time">${i === 0 ? escapeHtml(I18N().t("now_label")) : escapeHtml(s.timeLabel)}</div>
        <div class="nc-bar ${lvl}"></div>
        <div class="nc-mm">${mm > 0 ? u.precip(mm) + " " + u.precipUnit : "—"}</div>
        <div class="nc-kind">${mm > 0 ? escapeHtml(drizzle ? I18N().t("drizzle_label") : I18N().t("rain_light")) : ""}</div>
      </div>`;
    }).join("");
  }

  /* ── Pagina: 40 dagen ──────────────────────────────── */
  function renderDays40() {
    const u = state.units;
    const all = state.daily.concat(state.extended);
    if (!all.length) return;

    $("h-daylist").textContent = I18N().t("nav_40");
    const gMin = Math.min(...all.map(d => d.tmin).filter(v => v != null));
    const gMax = Math.max(...all.map(d => (d.tmaxP90 != null ? d.tmaxP90 : d.tmax)).filter(v => v != null));
    const span = Math.max(1, gMax - gMin);

    const rowHtml = (d, i) => {
      const lo = d.tmin != null ? ((d.tmin - gMin) / span) * 100 : 0;
      const hi = d.tmax != null ? ((d.tmax - gMin) / span) * 100 : 0;
      return `<div class="day-row" data-date="${d.date}" role="button" tabindex="0" aria-label="${escapeHtml(dayName(d.date, i) + ": " + I18N().weatherLabel(d.code))}">
        <div class="d-name">${escapeHtml(dayName(d.date, i))}</div>
        <div class="d-icon">${window.ClimoraIcons.svg(d.code, true)}</div>
        <div>
          <div class="d-label">${escapeHtml(I18N().weatherLabel(d.code))}</div>
          <div class="temp-bar"><span style="left:${lo}%;width:${Math.max(4, hi - lo)}%"></span></div>
        </div>
        <div class="d-precip">${d.precipProb != null ? Math.round(d.precipProb) + "%" : ""}<div class="muted small" style="font-size:0.72rem">${d.precip != null ? u.precip(d.precip) + " " + u.precipUnit : ""}</div></div>
        <div class="d-range"><strong>${d.tmax != null ? u.temp(d.tmax) : "—"}°</strong> <span class="d-tmin">${d.tmin != null ? u.temp(d.tmin) : "—"}°</span></div>
      </div>`;
    };

    /* Één doorlopende lijst: dag 0–39, zelfde stijl, geen tussenkopjes of badges */
    $("daily-rows").innerHTML = all.map((d, i) => rowHtml(d, i)).join("");

    /* Grafiek: maxima/minima over 40 dagen; P10–P90 alleen waar het modelspreiding is (dag 1–16). */
    /* Grafiek: maxima/minima over 40 dagen; P10–P90 over de hele periode —
       dag 1–16 uit de modelspreiding, dag 17–40 uit de AnEn-pijler. */
    const chartCopy = {
      nl: { title: "Temperatuurtrend", sub: "Dagelijkse maxima en minima voor de komende 40 dagen", max: "Maximum", min: "Minimum", spread: "Onzekerheid P10–P90 (dag 1–40)", foot: "De band toont de onzekerheid (P10–P90) voor dag 1–40: smal in week 1, breder richting dag 40. Vanaf dag 17 uit 12 jaar analoge dagen.", clim: "Normaal deze tijd van jaar", split: "Dag 17 · lange termijn" },
      en: { title: "Temperature trend", sub: "Daily highs and lows for the next 40 days", max: "High", min: "Low", spread: "Uncertainty P10–P90 (days 1–40)", foot: "The band shows uncertainty (P10–P90) for days 1–40: narrow in week 1, wider toward day 40. From day 17 based on 12 years of analogue days.", clim: "Normal for this time of year", split: "Day 17 · long range" },
      de: { title: "Temperaturtrend", sub: "Tägliche Höchst- und Tiefstwerte für die nächsten 40 Tage", max: "Maximum", min: "Minimum", spread: "Unsicherheit P10–P90 (Tag 1–40)", foot: "Das Band zeigt die Unsicherheit (P10–P90) für Tag 1–40: schmal in Woche 1, breiter Richtung Tag 40. Ab Tag 17 aus 12 Jahren Analogtagen.", clim: "Üblich diese Jahreszeit", split: "Tag 17 · langfristig" }
    };
    const chartText = chartCopy[I18N().lang] || chartCopy.nl;
    $("forecast-chart-title").textContent = chartText.title;
    $("forecast-legend-max").textContent = chartText.max;
    $("forecast-legend-min").textContent = chartText.min;
    $("forecast-legend-spread").textContent = chartText.spread;
    const climChipTxt = document.getElementById("forecast-legend-clim-text");
    if (climChipTxt) climChipTxt.textContent = chartText.clim;
    const chartTicks = new Set([0, 6, 13, 20, 27, 34, all.length - 1]);
    const chartPoints = all.map((d, i) => ({
      tmax: d.tmax == null ? null : u.temp(d.tmax),
      tmin: d.tmin == null ? null : u.temp(d.tmin),
      p10: d.tmaxP10 != null ? u.temp(d.tmaxP10) : (d.tmax != null ? u.temp(d.tmax) : null),
      p90: d.tmaxP90 != null ? u.temp(d.tmaxP90) : (d.tmax != null ? u.temp(d.tmax) : null),
      precip: d.precipProb != null ? Math.max(0, Math.min(1, d.precipProb / 100)) : null,
      regime: d.regime || null,
      date: d.date,
      label: chartTicks.has(i) ? d.date.slice(5).replace("-", "/") : ""
    }));
    /* Klimaatnormaal uit het eigen 40-jarig archief: gemiddelde van de
       tmax/tmin-normalen van elke kalenderdag (schakelbaar via de legenda). */
    const prof = state.caeliaProfile;
    const clim = prof ? all.map(d => {
      const p = prof[dayOfYearNum(d.date)];
      return p && p.tmaxMean != null && p.tminMean != null ? u.temp((p.tmaxMean + p.tminMean) / 2) : null;
    }) : null;
    const regLang = I18N().lang;
    const regimeName = key => {
      const meta = I18N().REGIME_META[key];
      return meta ? (meta[regLang] || meta.nl).name : key;
    };
    window.ClimoraChart.drawForecastChart($("forecast-chart"), chartPoints, {
      light: !themeIsDark(), splitIndex: 16, splitLabel: chartText.split,
      font: "Plus Jakarta Sans",
      clim,
      showClim: !document.getElementById("forecast-legend-clim").classList.contains("legend-off"),
      regimeName,
      onSelect: i => {
        const row = document.querySelectorAll("#daily-rows .day-row")[i];
        if (!row) return;
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.remove("flash");
        void row.offsetWidth;
        row.classList.add("flash");
      }
    });

    /* Regime-outlook onder de volledige lijst (inhoudelijk, geen dag-grens) */
    const ext = state.extended;

    /* Regime-outlook (dag 17–40) onder de volledige lijst */
    const hasExt = ext.length > 0;
    show("regime-block", hasExt);
    if (!hasExt) return;

    $("regime-note").textContent = I18N().t("regime_sub");

    /* Groepeer per regime, zoals RegimeOutlook */
    const groups = {};
    for (const d of ext) {
      const key = d.regime && I18N().REGIME_META[d.regime] ? d.regime : "neutraal";
      (groups[key] = groups[key] || []).push(d);
    }
    const rows = Object.entries(groups)
      .map(([key, list]) => ({
        key, count: list.length,
        pct: Math.round((list.length / ext.length) * 100),
        tmax: list.reduce((s, d) => s + (d.tmax || 0), 0) / list.length,
        rain: Math.round(list.reduce((s, d) => s + (d.precipProb || 0), 0) / list.length),
        from: list[0].date, to: list[list.length - 1].date,
      }))
      .sort((a, b) => b.count - a.count);

    $("regime-rows").innerHTML = rows.map(r => {
      const meta = I18N().REGIME_META[r.key];
      const lang = I18N().lang;
      const info = meta[lang] || meta.nl;
      return `<div class="regime-row">
        <span class="r-icon">${meta.icon}</span>
        <div class="r-body">
          <div class="r-head">
            <span class="r-name">${escapeHtml(info.name)}</span>
            <span class="r-days">${escapeHtml(I18N().t("regime_days", { n: r.count }))}</span>
            <span class="r-pct">${r.pct}%</span>
          </div>
          <div class="r-bar"><span style="width:${r.pct}%"></span></div>
          <div class="r-desc">${escapeHtml(info.desc)}</div>
          <div class="r-meta">
            <span>${escapeHtml(I18N().t("regime_avg", { v: `${u.temp(r.tmax)}${u.tempUnit}` }))}</span>
            <span>🌧️ ${r.rain}%</span>
            <span style="margin-left:auto">${fmtDate(r.from, { day: "numeric", month: "short" })} – ${fmtDate(r.to, { day: "numeric", month: "short" })}</span>
          </div>
        </div>
      </div>`;
    }).join("");

    /* Circulatie-index (NAO-proxy) */
    renderCirculation();

    /* Seizoenscontext (ECMWF SEAS5 ensemble-middel) */
    const seasonNote = $("season-note");
    if (seasonNote) {
      const ctx = seasonalContext();
      seasonNote.textContent = ctx ? I18N().t("season_context", { a: ctx.anom, w: ctx.weeks }) : "";
    }
  }

    function seasonalContext() {
    const s = state.seasonal, prof = state.caeliaProfile;
    if (!s || !s.time || !s.tmean || !prof) return null;
    /* weken 5-8 (dag 29-56): vergelijk SEAS5 tmean met klimaatgemiddelde tmean */
    let sum = 0, n = 0;
    for (let i = 28; i < Math.min(56, s.time.length); i++) {
      const doy = dayOfYearNum(s.time[i]);
      const p = prof[doy];
      if (!p || p.tmaxMean == null || p.tminMean == null) continue;
      sum += s.tmean[i] - (p.tmaxMean + p.tminMean) / 2;
      n++;
    }
    if (!n) return null;
    return { anom: Math.round(sum / n * 10) / 10, weeks: "5–8" };
  }

  function renderCirculation() {
    const c = state.circulation;
    const wrap = $("circulation");
    if (!wrap) return;
    if (!c || !c.nao || !c.nao.some(v => v != null)) { show("circulation", false); return; }
    $("h-circulation").textContent = I18N().t("h_circulation");
    const bars = c.nao.map((v, i) => {
      if (v == null) return "";
      const h = Math.min(100, Math.abs(v) * 4);
      const up = v >= 0;
      return `<div class="circ-col" title="${escapeHtml(fmtDate(c.dates[i], { weekday: "short", day: "numeric", month: "short" }))}: ${v} hPa">
        <div class="circ-bar ${up ? "circ-pos" : "circ-neg"}" style="height:${Math.max(4, h)}%"></div>
      </div>`;
    }).join("");
    const stateKey = c.state === "positief" ? "circ_state_pos" : c.state === "negatief" ? "circ_state_neg" : "circ_state_neu";
    const hintKey = c.state === "positief" ? "circ_hint_pos" : c.state === "negatief" ? "circ_hint_neg" : "circ_hint_neu";
    /* Echte NOAA-teleconnectie-indexen (NAO/AO 7-daags gemiddeld + ENSO-fase),
       indien beschikbaar, boven de MSLP-proxybalken (VERBETERPLAN §tele) */
    let teleHtml = "";
    try {
      const tc = state.tele && state.tele.current ? state.tele.current : null;
      if (tc && tc.nao != null) {
        const sign = v => (v > 0 ? "+" : "") + v;
        const ensoKey = tc.ensoPhase === "nina" ? "enso_nina" : tc.ensoPhase === "nino" ? "enso_nino" : "enso_neu";
        const oniTxt = tc.oni != null ? ` \u00b7 ${I18N().t(ensoKey)} (ONI ${sign(tc.oni)})` : "";
        teleHtml = `<p class="muted small" style="margin:0 0 6px">${escapeHtml(I18N().t("circ_tele_note", { nao: sign(tc.nao), ao: tc.ao != null ? sign(tc.ao) : "\u2014" }))}${escapeHtml(oniTxt)}</p>`;
      }
    } catch { teleHtml = ""; }
    $("circulation-body").innerHTML = `
      <p class="circ-avg">${escapeHtml(I18N().t("circ_state", { s: I18N().t(stateKey), v: c.avg }))}</p>
      ${teleHtml}
      <div class="circ-bars">${bars}</div>
      <p class="muted small">${escapeHtml(I18N().t(hintKey))}</p>`;
    show("circulation", true);
  }

  /* ── Luchtkwaliteit (home) ─────────────────────────────── */
  function renderAir() {
    const el = $("air-content");
    if (!el) return;
    $("h-air").textContent = I18N().t("ov_air");
    $("air-sub").textContent = I18N().t("air_sub");
    const aq = state.air;
    if (!aq) { el.innerHTML = `<p class="muted small">—</p>`; return; }
    const ai = aqiInfo(aq.european_aqi);
    const badge = ai ? `<span class="q-badge ${ai.cls === "good" ? "q-high" : ai.cls === "warn" ? "q-med" : "q-low"}">${escapeHtml(ai.label)}</span>` : "";
    const items = [
      { label: "PM2.5", value: aq.pm2_5 != null ? Math.round(aq.pm2_5) + " µg/m³" : "—" },
      { label: "PM10", value: aq.pm10 != null ? Math.round(aq.pm10) + " µg/m³" : "—" },
      { label: I18N().t("stat_ozone"), value: aq.ozone != null ? Math.round(aq.ozone) + " µg/m³" : "—" },
      { label: "NO₂", value: aq.nitrogen_dioxide != null ? Math.round(aq.nitrogen_dioxide) + " µg/m³" : "—" },
      { label: "UV", value: aq.uv_index != null ? String(Math.round(aq.uv_index * 10) / 10) : "—" },
    ];
    el.innerHTML = `<p style="margin:0 0 8px">${badge}</p><div class="air-grid">${items.map(i => `<div class="air-item"><div class="label">${escapeHtml(i.label)}</div><div class="value">${escapeHtml(i.value)}</div></div>`).join("")}</div>`;
  }



  /* ── AI-vertrouwen & nauwkeurigheid: wat de AI écht meet (VERBETERPLAN §3) ── */
  function renderScoreboard() {
    const card = $("ai-scoreboard-card");
    const body = $("ai-scoreboard-body");
    if (!card || !body) return;
    $("h-scoreboard").textContent = I18N().t("sb_title");
    $("scoreboard-sub").textContent = I18N().t("sb_sub");
    let sb = null;
    try {
      const loc = state.location;
      sb = Captain().getScoreboard(loc ? `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}` : null);
    } catch { sb = null; }
    const gate = state.caeliaBrain && state.caeliaBrain.qualityGate ? state.caeliaBrain.qualityGate : null;

    /* Kwaliteitspoort-badge (dag 17-40) met Skill Score t.o.v. klimatologie */
    let badge = "";
    if (gate && gate.passed) {
      const skill = gate.baselineC > 0 ? Math.max(0, Math.round((1 - Math.pow(gate.validationC / gate.baselineC, 2)) * 100)) : null;
      badge = `<span class="sb-badge sb-good">${escapeHtml(I18N().t("sb_gate_on"))}${skill != null ? " · +" + skill + "%" : ""}</span>`;
    } else if (gate) {
      badge = `<span class="sb-badge sb-neutral">${escapeHtml(I18N().t("sb_gate_off"))}</span>`;
    }

    /* Echte MAE per termijn uit geverifieerde waarnemingen */
    const rows = [];
    let hasData = false;
    const terms = [["1-3", "sb_term_1_3"], ["4-7", "sb_term_4_7"], ["8-16", "sb_term_8_16"]];
    for (const [b, key] of terms) {
      if (sb && sb.mae[b] != null) {
        hasData = true;
        rows.push(`<div class="sb-row"><span>${escapeHtml(I18N().t(key))}</span><strong>± ${escapeHtml(sb.mae[b].toString().replace(".", ","))}°C</strong></div>`);
      }
    }
    /* Brier-score voor de neerslagkans (gemiddeld over de termijnen) */
    const brs = sb ? terms.map(([b]) => sb.brier[b]).filter(v => v != null) : [];
    if (brs.length) {
      hasData = true;
      const avg = brs.reduce((a, v) => a + v, 0) / brs.length;
      rows.push(`<div class="sb-row"><span>${escapeHtml(I18N().t("sb_brier"))}</span><strong>${escapeHtml(avg.toFixed(3).replace(".", ","))}</strong></div>`);
    }

    /* Bewijs-stap (VERBETERPLAN): MAE van modelo-consensus vs. AI-gecorrigeerd
       vs. klimaatnormaal per lead-bucket — pas zichtbaar vanaf 5 geverifieerde
       dagen per bucket. De AI moet dit cijfer aan zichzelf laten zien. */
    let accHtml = "";
    try {
      if (Captain().getAccuracyCompare && state.location) {
        const lkAcc = `${state.location.lat.toFixed(2)},${state.location.lon.toFixed(2)}`;
        const prof = state.caeliaProfile;
        const climFn = prof ? doy => { const p = prof[doy]; return p && p.tmaxMean != null ? p.tmaxMean : null; } : null;
        const acc = Captain().getAccuracyCompare(lkAcc, climFn);
        const fmt = v => v.toFixed(2).replace(".", ",");
        const accRows = Object.entries(acc).map(([b, r]) => {
          const vals = r.maeClim != null
            ? I18N().t("sb_acc_vals", { cons: fmt(r.maeCons), ai: fmt(r.maeAi), clim: fmt(r.maeClim) })
            : I18N().t("sb_acc_vals_noclim", { cons: fmt(r.maeCons), ai: fmt(r.maeAi) });
          return `<div class="sb-row"><span>${escapeHtml(I18N().t("sb_acc_term", { b, n: r.n }))}</span><strong>${escapeHtml(vals)}</strong></div>`;
        }).join("");
        if (accRows) accHtml = `<p class="muted small" style="margin:8px 0 2px">${escapeHtml(I18N().t("sb_acc_title"))}</p><div class="sb-rows">${accRows}</div>`;
      }
    } catch { /* bewijs-meting mag nooit de scoreboard breken */ }

    /* Explainable AI: modelconsensus & topmodel samenvatting — leg uit
       waarom de consensus is wat die is (topmodel, spreiding, uitschieter,
       device AI), i.p.v. alleen cijfers tonen. */
    let explainHtml = "";
    try {
      if (Captain().explainForecast && state.location) {
        const lk = `${state.location.lat.toFixed(2)},${state.location.lon.toFixed(2)}`;
        const ex = Captain().explainForecast(lk, state.daily, state.rawModels || []);
        const agreeKey = ex.agreement === "high" ? "ex_agree_high" : ex.agreement === "moderate" ? "ex_agree_moderate" : ex.agreement === "low" ? "ex_agree_low" : null;
        const parts = [I18N().t("ex_topmodel", { model: escapeHtml(ex.topModel), pct: ex.topWeightPct })];
        if (agreeKey && ex.spreadC != null) {
          const spreadTxt = ex.spreadC.toFixed(1).replace(".", ",");
          const spreadLabel = escapeHtml(I18N().t("ex_spread", { v: spreadTxt }));
          parts.push(`${escapeHtml(I18N().t(agreeKey))} (${spreadLabel})`);
        }
        if (ex.outlierModel && Math.abs(ex.outlierDeltaC) >= 1.5) {
          parts.push(`${escapeHtml(ex.outlierModel)} ${ex.outlierDeltaC > 0 ? "+" : ""}${ex.outlierDeltaC.toFixed(1).replace(".", ",")}°C`);
        }
        if (ex.deviceTrained) parts.push(escapeHtml(I18N().t("ex_device")));
        explainHtml = `<p class="muted small" style="margin:6px 0 8px">${parts.join(" · ")}</p>`;
      }
    } catch { /* uitleg mag nooit de scoreboard breken */ }

    /* Modelgewichten: wie telt nu het zwaarst mee in de consensus */
    let weightsHtml = "";
    if (sb) {
      const top = Object.entries(sb.weights).sort((a, b) => b[1] - a[1]).slice(0, 5);
      weightsHtml = `<div class="sb-weights">` + top.map(([id, w]) =>
        `<div class="sb-wrow"><span class="sb-wname">${escapeHtml((Captain().MODEL_NAMES || {})[id] || id)}</span>` +
        `<span class="sb-wbar"><i style="width:${Math.round(w * 100)}%"></i></span>` +
        `<span class="sb-wval">${Math.round(w * 100)}%</span></div>`).join("") + `</div>`;
    }

    /* Collectief brein: celstatus uit de federatie */
    let collective = "";
    try {
      if (window.ClimoraFederate) {
        const st = window.ClimoraFederate.stats();
        collective = `<p class="muted small sb-collective">${escapeHtml(I18N().t("sb_collective", { n: st.cells, d: st.donations }))}</p>`;
      }
    } catch { /* federatie mag nooit breken */ }

    /* AnEn-pijler (dag 17-40): analogen, verrijkte dagen en de data-gedreven
       weging — direct zichtbaar zodra het brein klaar is, dus ook bij een
       eerste bezoek zonder eigen Captain-verificaties. */
    const anen = state.caeliaBrain && state.caeliaBrain.anen ? state.caeliaBrain.anen : null;
    let anenRow = "";
    if (anen && anen.k) {
      const wTxt = anen.wA != null ? anen.wA.toString().replace(".", ",") : "\u2013";
      anenRow = `<div class="sb-row"><span>${escapeHtml(I18N().t("sb_anen", { k: anen.k, d: anen.days != null ? anen.days : 0, w: wTxt }))}</span></div>`;
    }

    if (!hasData && !gate) {
      body.innerHTML = `<p class="muted small">${escapeHtml(I18N().t("sb_wait"))}</p>` + weightsHtml + collective;
      return;
    }
    const gateInfo = gate
      ? `<p class="muted small sb-gate-info">${escapeHtml(I18N().t("sb_gate_info", { ai: gate.validationC, base: gate.baselineC }))}</p>`
      : "";
    body.innerHTML = badge + explainHtml + anenRow
      + (rows.length ? `<div class="sb-rows">${rows.join("")}</div>` : "")
      + accHtml + gateInfo + weightsHtml + collective;
  }

  /* Mini-nowcast: 12 balkjes uit de 15-minutenreeks — direct zichtbaar
     zodra de pagina staat, ook vóórdat de radar-tegels geladen zijn. */
  function renderMiniNowcast() {
    const el = $("mini-nowcast");
    if (!el) return;
    const slots = state.min15.slice(0, 12).filter(s => s && s.precip != null);
    if (slots.length < 4) { el.innerHTML = ""; el.classList.add("hidden"); return; }
    const max = Math.max(0.6, ...slots.map(s => s.precip));
    el.classList.remove("hidden");
    el.innerHTML = slots.map((s, i) => {
      const h = Math.max(6, Math.round((s.precip / max) * 100));
      const wet = s.precip > 0.05;
      return `<span class="mn-col${wet ? " wet" : ""}${i === 0 ? " now" : ""}" title="${escapeHtml(s.timeLabel)} · ${escapeHtml(s.precip.toFixed(1).replace(".", ","))} mm"><i style="height:${h}%"></i></span>`;
    }).join("");
  }

  /* ── Statische teksten ─────────────────────────────── */
  function renderStaticTexts() {
    const loc = state.location || { name: I18N().t("dashboard_placeholder") };
    const t = I18N().t;
    [["tab-home", "nav_home"], ["tab-days40", "nav_40"], ["tab-radar", "nav_radar"]].forEach(([id, key]) => {
      $(id).querySelector("span").textContent = t(key);
      if ($(id).dataset.page === state.page) $(id).setAttribute("aria-current", "page");
      else $(id).removeAttribute("aria-current");
    });
    $("dashboard-kicker").textContent = t("dashboard_kicker");
    $("dashboard-location").textContent = loc.name;
    const date = state.daily[0] && state.daily[0].date;
    $("dashboard-date").textContent = date ? fmtDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
    $("location-button-label").textContent = t("location_short");
    $("use-location").setAttribute("aria-label", t("location_short"));
    $("hero-details-label").textContent = t("hero_details_label");
    $("hours-hint").textContent = t("hours_hint");
    $("week-more").textContent = t("week_more");
    $("footer-tagline").textContent = t("dashboard_kicker");
    $("footer-details-label").textContent = t("footer_details_label");
    $("skip-link").textContent = t("skip_link");
    $("nav-tabs").setAttribute("aria-label", t("nav_label"));
    $("brand-loc").setAttribute("aria-label", "Climora — " + t("nav_home"));
    $("search-label").textContent = t("search_label");
    $("search-btn").setAttribute("aria-label", t("search_label"));
    $("search-btn").title = t("search_label");
    $("search-input-label").textContent = t("search_label");
    $("radar-mini").setAttribute("aria-label", t("nav_radar"));
    $("hourly-chart").setAttribute("aria-label", t("hour_chart_label"));
    $("unit-toggle").setAttribute("aria-label", t("unit_label"));
    $("unit-toggle").title = t("unit_label");
    const shareBtn = $("share-btn");
    if (shareBtn) { shareBtn.title = t("share"); shareBtn.setAttribute("aria-label", t("share")); }
    $("lang-select").setAttribute("aria-label", t("language_label"));
    $("btn-open-radar").textContent = t("nav_radar") + " →";
    $("h-overview").textContent = t("overview_title");
    $("h-week").textContent = t("week_title");
    $("radar-legend-label").textContent = t("radar_legend_label");
    $("h-radar").textContent = t("radar_title", { loc: loc.name });
    $("search-input").placeholder = t("search_placeholder");
    $("cookie-text").textContent = t("cookie_text");
    $("cookie-ok").textContent = t("cookie_ok");
    $("cookie-decline").textContent = t("cookie_decline");
    $("install-text").textContent = t("install_text");
    $("install-btn").textContent = t("install_btn");
    $("install-close").textContent = t("install_close");
    $("link-privacy").textContent = t("privacy_link");
    $("link-terms").textContent = t("terms_link");
    $("footer-days").textContent = t("footer_days", {
      first: "Open-Meteo · MET Norway",
      second: "CAELIA v11",
      loc: loc.name,
    }); /* één doorlopende 40-daagse lijst — geen scheiding dag 7 of 16/17 meer */
    $("footer-sources").textContent = t("footer_bronnen");
    const fresh = $("footer-fresh");
    if (fresh) {
      const when = state.lastLoaded ? new Date(state.lastLoaded) : null;
      fresh.textContent = when ? t("footer_fresh", {
        time: when.toLocaleTimeString(window.ClimoraI18N.locale(), { hour: "2-digit", minute: "2-digit" }),
      }) : "";
    }
    $("footer-disclaimer").textContent = t("footer_ai_disclaimer");
    $("lang-select").value = I18N().lang;
    document.documentElement.lang = I18N().lang;
    /* De glijdende nav-pil opnieuw meten: tabbreedtes veranderen na een
       taalwissel of font-load, en bij de eerste render bestaat de pil nog
       niet. rAF zorgt dat de layout klaar is voor het meten. */
    requestAnimationFrame(moveNavPill);
  }

  function moveNavPill() {
    const pill = $("nav-pill");
    const nav = $("nav-tabs");
    if (!pill || !nav) return;
    const active = nav.querySelector(".nav-tab.active");
    if (!active) { pill.style.opacity = "0"; return; }
    pill.style.opacity = "1";
    pill.style.left = active.offsetLeft + "px";
    pill.style.width = active.offsetWidth + "px";
    pill.style.height = active.offsetHeight + "px";
  }

  /* ── Navigatie ─────────────────────────────────────── */
  function switchPage(page) {
    state.page = page;
    document.querySelectorAll(".page").forEach(el => el.classList.add("hidden"));
    show("page-" + page, true);
    if (page === "days40") {
      const fcv = $("forecast-chart");
      if (fcv && fcv._fchart && fcv._fchart.points) window.ClimoraChart.redrawForecast(fcv);
    }
    document.querySelectorAll(".nav-tab").forEach(b => {
      const active = b.dataset.page === page;
      b.classList.toggle("active", active);
      if (active) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    if (page === "days40" && state.daily.length) renderDays40();
    moveNavPill();
    if (page === "radar" && state.location) {
      window.ClimoraRadar.init(state.location.lat, state.location.lon, "radar-map", 7);
      renderNowcast();
    }
    if (page === "home" && state.location) {
      queueRadarMini(state.location);
    }
  }

  /* ── Events ────────────────────────────────────────── */
  function wireEvents() {
    $("nav-tabs").addEventListener("click", e => {
      const btn = e.target.closest(".nav-tab");
      if (btn) switchPage(btn.dataset.page);
    });
    $("brand-loc").addEventListener("click", () => switchPage("home"));
    $("btn-open-radar").addEventListener("click", () => switchPage("radar"));
    /* Tik op de mini-radar opent de volledige radar (Buienradar-patroon). */
    $("radar-mini").addEventListener("click", () => switchPage("radar"));
    /* Time-travel-hero: klik op #hero-live keert terug naar het actuele weer. */
    const heroLive = $("hero-live");
    if (heroLive) heroLive.addEventListener("click", resetHeroPreview);
    /* Uurverwachting uitschuiven naar 48 uur */
    $("hours-more").addEventListener("click", () => {
      state.hoursExpanded = !state.hoursExpanded;
      renderHours24();
    });
    $("week-strip").addEventListener("click", e => {
      const cell = e.target.closest(".week-cell");
      if (!cell) return;
      const idx = parseInt(cell.dataset.idx, 10);
      const already = heroPreview && heroPreview.type === "day" && heroPreview.idx === idx;
      if (already) {
        /* Nog een keer tikken op dezelfde dag: naar de 40-daagse detailpagina. */
        resetHeroPreview();
        switchPage("days40");
        const row = [...$("daily-rows").children].find(r => r.dataset.date === cell.dataset.date);
        if (row) { row.focus({ preventScroll: true }); row.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); row.click(); }
        return;
      }
      /* Time-travel: de hero toont nu deze dag. */
      heroPreview = { type: "day", idx };
      paintHeroPreview(heroPreview);
      $("week-strip").querySelectorAll(".week-cell.selected").forEach(c => c.classList.remove("selected"));
      cell.classList.add("selected");
    });

    $("week-more").addEventListener("click", () => switchPage("days40"));
    $("use-location").addEventListener("click", async () => {
      const btn = $("use-location");
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      $("location-button-label").textContent = I18N().t("location_loading");
      try {
        const gps = await API().gpsLocate();
        let place;
        try { place = await API().reverseGeocode(gps.lat, gps.lon); }
        catch { place = { name: I18N().t("location_short") }; }
        saveLocation(Object.assign({}, gps, place));
        await loadWeather();
      } catch {
        showError(I18N().t("location_error_title"), I18N().t("location_error_body"));
      } finally {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        $("location-button-label").textContent = I18N().t("location_short");
      }
    });

    let searchTimer = null;
    let searchVersion = 0;
    function closeSearch() {
      clearTimeout(searchTimer);
      searchVersion++;
      show("search-results", false);
      show("search-panel", false);
      $("search-btn").setAttribute("aria-expanded", "false");
    }
    $("search-btn").addEventListener("click", () => {
      const wasHidden = $("search-panel").classList.contains("hidden");
      if (!wasHidden) { closeSearch(); return; }
      show("search-panel", true);
      $("search-btn").setAttribute("aria-expanded", "true");
      renderRecents();
      $("search-input").focus();
    });

    function renderRecents() {
      if ($("search-input").value.trim()) return;
      const recents = loadRecents();
      if (!recents.length) return;
      const box = $("search-results");
      box.innerHTML = `<p class="search-results-head">${escapeHtml(I18N().t("recent_searches"))}</p>` + recents.map(r =>
        `<button type="button" class="search-result" data-lat="${escapeHtml(r.lat)}" data-lon="${escapeHtml(r.lon)}" data-name="${escapeHtml(r.name)}" data-country="${escapeHtml(r.country || "")}" data-cc="${escapeHtml(r.countryCode || "")}"><span><strong>${escapeHtml(r.name)}</strong></span><span class="muted small">${escapeHtml([r.country].filter(Boolean).join(", "))}</span></button>`
      ).join("");
      show("search-results", true);
    }

    $("search-input").addEventListener("input", e => {
      clearTimeout(searchTimer);
      const version = ++searchVersion;
      const q = e.target.value.trim();
      show("search-results", false);
      if (q.length < 2) return;
      searchTimer = setTimeout(async () => {
        try {
          const results = await API().geocodeSearch(q);
          if (version !== searchVersion) return;
          const box = $("search-results");
          if (!results.length) { box.innerHTML = `<p class="search-result muted">${escapeHtml(I18N().t("search_no_results"))}</p>`; show("search-results", true); return; }
          box.innerHTML = results.map(r =>
            `<button type="button" class="search-result" data-lat="${escapeHtml(r.lat)}" data-lon="${escapeHtml(r.lon)}" data-name="${escapeHtml(r.name)}" data-country="${escapeHtml(r.country || "")}" data-cc="${escapeHtml(r.countryCode || "")}"><span><strong>${escapeHtml(r.name)}</strong></span><span class="muted small">${escapeHtml([r.admin1, r.country].filter(Boolean).join(", "))}</span></button>`
          ).join("");
          show("search-results", true);
        } catch {
          if (version !== searchVersion) return;
          $("search-results").innerHTML = `<p class="search-result muted">${escapeHtml(I18N().t("search_unavailable"))}</p>`;
          show("search-results", true);
        }
      }, 300);
    });

    $("search-results").addEventListener("click", e => {
      const item = e.target.closest("button.search-result");
      if (!item || item.dataset.lat == null) return;
      const lat = parseFloat(item.dataset.lat);
      const lon = parseFloat(item.dataset.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      closeSearch();
      $("search-input").value = "";
      saveLocation({ lat, lon, name: item.dataset.name, country: item.dataset.country, countryCode: item.dataset.cc });
      loadWeather().catch(() => showError(I18N().t("error_title"), I18N().t("error_body")));
      $("search-btn").focus();
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && !$("search-panel").classList.contains("hidden")) {
        closeSearch(); $("search-btn").focus(); return;
      }
      const results = [...$("search-results").querySelectorAll("button.search-result")];
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (e.target === $("search-input") || results.includes(e.target)) && !$("search-results").classList.contains("hidden") && results.length) {
        e.preventDefault();
        const index = results.indexOf(e.target);
        const next = e.key === "ArrowDown" ? (index + 1) % results.length : index <= 0 ? results.length - 1 : index - 1;
        results[next].focus();
      }
      const customButton = e.target.closest(".day-row, #forecast-legend-clim, #radar-mini");
      if (customButton && e.target === customButton && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault(); customButton.click();
      }
    });
    document.addEventListener("click", e => {
      if (!e.target.closest(".search-panel") && !e.target.closest("#search-btn")) closeSearch();
    });

    $("fav-strip").addEventListener("click", e => {
      const x = e.target.closest(".fav-x");
      if (x && x.dataset.favkey) {
        try {
          localStorage.setItem("climora_favorites", JSON.stringify(loadFavs().filter(f => f.key !== x.dataset.favkey)));
        } catch { /* quota */ }
        renderFavs();
        return;
      }
      const chip = e.target.closest(".fav-chip");
      if (!chip || chip.dataset.lat == null) return;
      const lat = parseFloat(chip.dataset.lat);
      const lon = parseFloat(chip.dataset.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      saveLocation({ lat, lon, name: chip.dataset.name, countryCode: chip.dataset.cc });
      loadWeather();
    });

    $("share-btn").addEventListener("click", () => { shareWeather(); });

    $("unit-toggle").addEventListener("click", () => {
      const nowF = state.units && state.units.tempUnit === "\u00b0F";
      try { localStorage.setItem("climora_unit", nowF ? "C" : "F"); } catch { /* quota */ }
      if (state.location) state.units = computeUnits(state.location);
      updateUnitToggle();
      renderAll(false);
    });

    $("notify-toggle").addEventListener("click", async () => {
      if (!notifySupported()) return;
      if (Notification.permission === "granted" && notifyEnabled()) {
        try { localStorage.setItem("climora_notify", "0"); } catch { /* quota */ }
        updateNotifyToggle();
        return;
      }
      let perm = Notification.permission;
      if (perm === "default") {
        try { perm = await Notification.requestPermission(); } catch { perm = "denied"; }
      }
      if (perm === "granted") {
        try { localStorage.setItem("climora_notify", "1"); } catch { /* quota */ }
        try { await showWarningNotifications(); } catch { /* negeer */ }
      } else {
        try { localStorage.setItem("climora_notify", "0"); } catch { /* quota */ }
      }
      updateNotifyToggle();
    });

    $("lang-select").addEventListener("change", e => {
      I18N().setLang(e.target.value);
      renderStaticTexts();
      renderFavs();
      /* Alle teksten komen uit i18n en alle cijfers uit de cache — de
         bronnen hoeven bij een taalwissel niet opnieuw opgehaald te worden. */
      if (state.location) renderAll(false);
    });

    /* Klimaatnormaal in de 40-daagse grafiek aan/uit. */
    const climChip = document.getElementById("forecast-legend-clim");
    if (climChip) climChip.addEventListener("click", () => {
      climChip.classList.toggle("legend-off");
      climChip.setAttribute("aria-pressed", climChip.classList.contains("legend-off") ? "false" : "true");
      if (state.daily.length || state.extended.length) renderDays40();
    });

    /* Tik op een uurblok: markeer dat uur in de 24-uurs grafiek én toon dat
       moment in de hero (nog een keer tikken haalt alles weer weg). */
    const hourStrip = $("hour-strip");
    if (hourStrip) hourStrip.addEventListener("click", e => {
      const cell = e.target.closest(".hour-cell");
      if (!cell || !window.ClimoraChart) return;
      const cv = $("hourly-chart");
      if (!cv || !cv._lastHourPoints) return;
      const idx = [...hourStrip.children].indexOf(cell);
      const already = cv._tchart && cv._tchart.sel === idx;
      hourStrip.querySelectorAll(".hour-cell.sel").forEach(c => { c.classList.remove("sel"); c.setAttribute("aria-pressed", "false"); });
      if (already) {
        window.ClimoraChart.drawTempChart(cv, cv._lastHourPoints, { light: !themeIsDark(), sel: -1, font: "Plus Jakarta Sans" });
        resetHeroPreview();
        return;
      }
      cell.classList.add("sel");
      cell.setAttribute("aria-pressed", "true");
      window.ClimoraChart.drawTempChart(cv, cv._lastHourPoints, { light: !themeIsDark(), sel: idx, font: "Plus Jakarta Sans" });
      /* Time-travel: de hero toont nu dit uur. */
      heroPreview = { type: "hour", idx };
      paintHeroPreview(heroPreview);
    });

    /* Tik op een dag in de 40-daagse lijst: markeer die dag in de meteogram. */
    const dayRows = $("daily-rows");
    if (dayRows) dayRows.addEventListener("click", e => {
      const row = e.target.closest(".day-row");
      if (!row) return;
      const cv = $("forecast-chart");
      if (!cv || !cv._fchart || !cv._fchart.points) return;
      const idx = [...dayRows.children].indexOf(row);
      cv._fchart.hover = idx >= 0 && idx < cv._fchart.points.length ? idx : -1;
      if (window.ClimoraChart.redrawForecast) window.ClimoraChart.redrawForecast(cv);
    });

    /* Glijdende glaspil onder de actieve nav-tab. */
    window.addEventListener("resize", moveNavPill);
    window.addEventListener("resize", () => {
      const fcv = $("forecast-chart");
      if (fcv && fcv._fchart && fcv._fchart.points) window.ClimoraChart.redrawForecast(fcv);
    });
    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveNavPill()); } catch { /* oudere browsers */ }

    $("error-banner").addEventListener("click", e => {
      if (e.target.closest("#err-retry")) {
        show("error-banner", false);
        loadWeather();
      }
    });

    $("cookie-ok").addEventListener("click", () => setCookieChoice("1"));
    $("cookie-decline").addEventListener("click", () => setCookieChoice("0"));

    /* Installeren als echte app (PWA) */
    $("install-btn").addEventListener("click", async () => {
      if (!deferredInstall) return;
      try { deferredInstall.prompt(); await deferredInstall.userChoice; } catch { /* negeer */ }
      deferredInstall = null;
      show("install-banner", false);
    });
    $("install-close").addEventListener("click", () => show("install-banner", false));
  }



  /* ── Cookie-keuze (AVG): bewaar antwoord, ook "nee" ── */
  function setCookieChoice(v) {
    try { localStorage.setItem("climora_cookie_accepted", v); } catch { /* negeer */ }
    show("cookie-notice", false);
  }

  /* ── Installeren als echte app (PWA) ── */
  let deferredInstall = null;
  function setupInstall() {
    const standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
    if (standalone) return; /* draait al als app */
    window.addEventListener("beforeinstallprompt", e => {
      e.preventDefault();
      deferredInstall = e;
      show("install-banner", true);
    });
    window.addEventListener("appinstalled", () => {
      deferredInstall = null;
      show("install-banner", false);
    });
  }

  /* ── Boot ──────────────────────────────────────────── */
  async function boot() {
    setLoadingStep("load_weather");
    wireEvents();
    /* PWA: service worker (network-first, offline-terugval). Alleen op https. */
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      try {
        navigator.serviceWorker.register("../sw.js").catch(() => {});
        /* Nieuwe app-versie beschikbaar? Zodra die actief wordt: één keer
           herladen, zodat de geïnstalleerde app nooit oude code blijft tonen. */
        if (navigator.serviceWorker.controller) {
          let swReloading = false;
          navigator.serviceWorker.addEventListener("controllerchange", () => {
            if (swReloading) return;
            swReloading = true;
            location.reload();
          });
        }
      } catch { /* negeer */ }
    }
    /* Terugkeer uit de achtergrond: bij langdurig sluiten data verversen,
       zodat de app nooit uren oude temperaturen blijft tonen. */
    /* Meldingen: bij lang openstaande app de waarschuwingen
       tussendoor ook opnieuw checken (om de 20 minuten). */
    setInterval(() => {
      if (document.hidden || !notifyEnabled() || !state.location || !notifySupported()) return;
      const token = state.locToken;
      API().fetchWarnings(state.location.countryCode).then(w => {
        if (token !== state.locToken || !w || !w.length) return;
        state.warnings = w;
        renderWarnings();
        showWarningNotifications();
      }).catch(() => { /* negeer */ });
    }, 20 * 60 * 1000);

    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 600000 && state.location) {
        hiddenAt = 0;
        loadWeather();
      }
    });
    if (window.matchMedia) {
      try {
        window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
          if (state.daily.length) renderHours24();
          if (state.daily.length && state.extended.length) renderDays40();
        });
      } catch { /* oudere browsers */ }
    }
    setupInstall();
    try {
      const answered = localStorage.getItem("climora_cookie_accepted");
      if (answered !== "0" && answered !== "1") show("cookie-notice", true);
    } catch { /* negeer */ }
    /* Internetverbinding: waarschuw bij verlies, herprobeer automatisch bij terugkeer */
    window.addEventListener("offline", () => {
      if (!state.daily.length) showError(I18N().t("error_title"), I18N().t("error_body"));
    });
    window.addEventListener("online", () => {
      show("error-banner", false);
      if (state.location && !state.daily.length) loadWeather();
    });
    setLoadingStep("load_locate");
    renderStaticTexts();
    state.location = await resolveLocation();
    renderStaticTexts();
    /* Eerst de laatste bekende weergave tonen (0 ms), daarna verversen. */
    trySnapshotBoot();
    await loadWeather();
  }

  boot().catch(() => {
    /* Onafgevangen fout tijdens het opstarten: melding tonen i.p.v. een
       eindeloos laadscherm. */
    try { showError(I18N().t("error_title"), I18N().t("error_body")); }
    catch { /* zelfs het tonen mag nooit crashen */ }
  });
})();
