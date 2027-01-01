/* ClimoraWeather — API-laag: alle bronnen zijn sleutelloos (gratis).
 * Bronnen: Open-Meteo (forecast/ensemble/archief/air-quality/geocoding),
 * MET Norway, NWS (Verenigde Staten), GeoSphere Austria, BigDataCloud, geojs.io, RainViewer, MeteoAlarm (via CORS-proxy). */
(function () {
  "use strict";

  const TIMEOUT = 12000;
  const CACHE_PREFIX = "climora:cache:";
  const CACHE_MAX = 40;
  const inflight = new Map(); /* dubbele gelijktijdige requests delen één netwerkcall */
  let fromCache = false;      /* laaste response kwam uit de offline-cache */

  function cacheGet(url, maxAgeMs) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + url);
      if (!raw) return null;
      const hit = JSON.parse(raw);
      if (!hit || Date.now() - hit.t > maxAgeMs) return null;
      return hit.data;
    } catch { return null; }
  }

  function cacheSet(url, data) {
    try {
      localStorage.setItem(CACHE_PREFIX + url, JSON.stringify({ t: Date.now(), data }));
      /* Houd de cache compact: gooien de oudste helft weg bij overschrijding */
      const keys = Object.keys(localStorage).filter(k => k.startsWith(CACHE_PREFIX));
      if (keys.length > CACHE_MAX) {
        const items = keys.map(k => {
          try { return { k, t: JSON.parse(localStorage.getItem(k)).t }; } catch { return { k, t: 0 }; }
        }).sort((a, b) => a.t - b.t);
        for (let i = 0; i < Math.ceil(items.length / 2); i++) localStorage.removeItem(items[i].k);
      }
    } catch { /* quota vol of geblokkeerd: negeer */ }
  }

  async function jfetch(url, opts) {
    const cacheable = !opts; /* alleen kale GET's cachen */
    if (cacheable && inflight.has(url)) return inflight.get(url);
    const p = (async () => {
      try {
        const res = await fetch(url, Object.assign({ signal: AbortSignal.timeout(TIMEOUT) }, opts || {}));
        if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
        const data = await res.json();
        fromCache = false;
        if (cacheable) cacheSet(url, data);
        return data;
      } catch (err) {
        /* Netwerkstoring: val terug op de laatste bekende goede data (max 24 uur oud).
           Les uit de HFT-praktijk: beschikbaarheid gaat vóór perfectie. */
        if (cacheable) {
          const stale = cacheGet(url, 24 * 3600 * 1000);
          if (stale != null) { fromCache = true; return stale; }
        }
        throw err;
      } finally {
        if (cacheable) inflight.delete(url);
      }
    })();
    if (cacheable) inflight.set(url, p);
    return p;
  }

  function wasFromCache() { return fromCache; }

  /* ── Geografie ─────────────────────────────────────── */
  async function geocodeSearch(query, count) {
    /* Bron 1: Open-Meteo geocoding; bron 2 (fallback): OpenStreetMap Nominatim */
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=${count || 6}&language=nl&format=json`;
    let results = [];
    try {
      const data = await jfetch(url);
      results = (data.results || []).map(r => ({
        name: r.name,
        country: r.country,
        countryCode: r.country_code,
        admin1: r.admin1 || "",
        lat: r.latitude,
        lon: r.longitude,
      }));
    } catch { results = []; }
    if (results.length) return results;
    try {
      const n = await jfetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=${count || 6}&accept-language=nl&q=${encodeURIComponent(query)}`);
      return (n || []).map(r => {
        const parts = String(r.display_name || "").split(",");
        return {
          name: r.name || parts[0] || query,
          country: (parts[parts.length - 1] || "").trim(),
          countryCode: "",
          admin1: (parts[parts.length - 2] || "").trim(),
          lat: parseFloat(r.lat),
          lon: parseFloat(r.lon),
        };
      });
    } catch { return []; }
  }

  async function reverseGeocode(lat, lon) {
    try {
      const d = await jfetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=nl`);
      return { name: d.city || d.locality || d.principalSubdivision || "Onbekend", country: d.countryName || "", countryCode: d.countryCode || "" };
    } catch {
      return { name: `${lat.toFixed(2)}, ${lon.toFixed(2)}`, country: "", countryCode: "" };
    }
  }

  async function ipLocate() {
    try {
      const d = await jfetch("https://get.geojs.io/v1/ip/geo.json");
      return { lat: parseFloat(d.latitude), lon: parseFloat(d.longitude), name: d.city || d.region || "IP-locatie", country: d.country || "", countryCode: d.country_code || "" };
    } catch {
      const d = await jfetch("https://ipapi.co/json/");
      return { lat: d.latitude, lon: d.longitude, name: d.city || "IP-locatie", country: d.country_name || "", countryCode: d.country_code || "" };
    }
  }

  function gpsLocate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("geolocation unavailable"));
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
        err => reject(err),
        { timeout: 8000, maximumAge: 600000 }
      );
    });
  }

  /* ── Open-Meteo multi-model forecast (dag 1–16) ────── */
  /* 9 nationale/globale modellen via Open-Meteo + MET Norway API = 10 bronnen */
  const OM_MODELS = [
    { id: "ecmwf_ifs025", name: "ECMWF IFS", weight: 0.20 },
    { id: "icon_seamless", name: "DWD ICON", weight: 0.16 },
    { id: "gfs_seamless", name: "NOAA GFS", weight: 0.15 },
    { id: "metno_seamless", name: "MET Norway", weight: 0.11 },
    { id: "knmi_seamless", name: "KNMI HARMONIE", weight: 0.12 },
    { id: "meteofrance_seamless", name: "Météo-France", weight: 0.09 },
    { id: "ukmo_seamless", name: "UK Met Office", weight: 0.06 },
    { id: "jma_seamless", name: "JMA (Japan)", weight: 0.05 },
    { id: "gem_global", name: "GEM (Canada)", weight: 0.06 },
  ];

  const DAILY_VARS = "weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant,pressure_msl_mean,sunrise,sunset";

  async function fetchOmModel(lat, lon, modelId) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&daily=${DAILY_VARS}&timezone=auto&wind_speed_unit=ms&forecast_days=16&models=${modelId}`;
    const data = await jfetch(url);
    return data.daily ? { modelId, daily: data.daily, utcOffsetSeconds: data.utc_offset_seconds || 0 } : null;
  }

  /* ── MET Norway (onafhankelijke tweede bron) ───────── */
  async function fetchMetNo(lat, lon) {
    /* MET levert UTC-tijden; vraag de lokale verschuiving op zodat dagen
       kloppen zoals de Open-Meteo-bronnen (die timezone=auto gebruiken). */
    let off = 0;
    try {
      const tzd = await jfetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto&forecast_days=1&daily=temperature_2m_max`);
      if (tzd && tzd.utc_offset_seconds != null) off = tzd.utc_offset_seconds;
    } catch { /* zonder verschuiving: oude UTC-groepering */ }
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
    const data = await jfetch(url, { headers: { Accept: "application/json" } });
    const ts = data && data.properties && data.properties.timeseries;
    if (!ts) return null;

    const toLocal = t => new Date(new Date(t).getTime() + off * 1000);
    const dayMap = {};
    for (const e of ts) {
      const date = toLocal(e.time).toISOString().slice(0, 10);
      (dayMap[date] = dayMap[date] || []).push(e);
    }
    const dates = Object.keys(dayMap).sort().slice(0, 16);
    const daily = { time: dates, temperature_2m_max: [], temperature_2m_min: [], apparent_temperature_max: [], precipitation_sum: [], precipitation_probability_max: [], wind_speed_10m_max: [], wind_direction_10m_dominant: [], weather_code: [], pressure_msl: [] };

    for (const date of dates) {
      let tmax = -Infinity, tmin = Infinity, feelsMax = -Infinity, precip = 0, windMax = 0, pSum = 0, pN = 0, dirX = 0, dirY = 0, dirN = 0, code = 3, noonDist = 99;
      let precipN = 0, windN = 0;
      for (const e of dayMap[date]) {
        const det = (e.data && e.data.instant && e.data.instant.details) || {};
        const h = toLocal(e.time).getUTCHours();
        if (det.air_temperature != null) {
          tmax = Math.max(tmax, det.air_temperature);
          tmin = Math.min(tmin, det.air_temperature);
        }
        if (det.air_temperature_max != null) tmax = Math.max(tmax, det.air_temperature_max);
        if (Number.isFinite(det.wind_speed)) { windMax = Math.max(windMax, det.wind_speed); windN++; }
        if (det.air_pressure_at_sea_level != null) { pSum += det.air_pressure_at_sea_level; pN++; }
        if (det.wind_from_direction != null) {
          const rad = det.wind_from_direction * Math.PI / 180;
          dirX += Math.cos(rad); dirY += Math.sin(rad); dirN++;
        }
        const n1h = e.data && e.data.next_1_hours;
        if (n1h) {
          if (n1h.details && Number.isFinite(n1h.details.precipitation_amount)) { precip += n1h.details.precipitation_amount; precipN++; }
          if (n1h.summary && n1h.summary.symbol_code) {
            const sc = n1h.summary.symbol_code;
            const dist = Math.abs(h - 13);
            if (dist < noonDist) {
              noonDist = dist;
              code = /thunder/.test(sc) ? 95 : /sleet/.test(sc) ? 66 : /snow/.test(sc) ? (/(heavy|showers)/.test(sc) ? 85 : 71) :
                /rain/.test(sc) ? (/(heavy)/.test(sc) ? 65 : /(light|drizzle)/.test(sc) ? 61 : 63) :
                /fog/.test(sc) ? 45 : /partly|day|night/.test(sc) ? 2 : 1;
            }
          }
        }
      }
      daily.temperature_2m_max.push(Number.isFinite(tmax) ? Math.round(tmax * 10) / 10 : null);
      daily.temperature_2m_min.push(Number.isFinite(tmin) ? Math.round(tmin * 10) / 10 : null);
      daily.apparent_temperature_max.push(null); /* MET geeft geen gevoelstemperatuur per dag */
      daily.precipitation_sum.push(precipN ? Math.round(precip * 10) / 10 : null);
      daily.precipitation_probability_max.push(null);
      daily.wind_speed_10m_max.push(windN ? Math.round(windMax * 10) / 10 : null);
      daily.wind_direction_10m_dominant.push(dirN ? Math.round(((Math.atan2(dirY, dirX) * 180 / Math.PI) + 360) % 360) : null);
      daily.weather_code.push(code);
      daily.pressure_msl.push(pN ? Math.round(pSum / pN) : null);
    }
    return { modelId: "metno_api", name: "MET Norway", daily };
  }

  const GEOSPHERE_FORECAST_API = "https://dataset.api.hub.geosphere.at/v1/timeseries/forecast/";
  const GEOSPHERE_DAILY_BBOX = [43.002, 5.0317, 51.498, 22.5682];
  const GEOSPHERE_NOWCAST_BBOX = [45.5028835, 8.0981337, 49.4781757, 17.7422704];
  const GEOSPHERE_DAILY_PARAMETERS = [
    "2t_p50", "2t_p10", "2t_p90", "tp_p50", "tp_p10", "tp_p90", "sf_p50",
    "10u_p50", "10v_p50", "10fg_p50", "msl_p50", "tcc_p50", "2r_p50", "sund_p50", "cape_p50",
  ].join(",");

  function geoSphereInBBox(lat, lon, bbox) {
    return Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= bbox[0] && lat <= bbox[2] && lon >= bbox[1] && lon <= bbox[3];
  }

  function geoSphereDailySupported(lat, lon) {
    return geoSphereInBBox(lat, lon, GEOSPHERE_DAILY_BBOX);
  }

  function geoSphereNowcastSupported(lat, lon) {
    return geoSphereInBBox(lat, lon, GEOSPHERE_NOWCAST_BBOX);
  }

  async function geoSphereOffset(lat, lon, supplied) {
    if (Number.isFinite(supplied)) return supplied;
    try {
      const d = await jfetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto&forecast_days=1&daily=temperature_2m_max`);
      return d && Number.isFinite(d.utc_offset_seconds) ? d.utc_offset_seconds : 0;
    } catch { return 0; }
  }

  function geoSphereParameters(data) {
    const feature = data && data.features && data.features[0];
    const parameters = feature && feature.properties && feature.properties.parameters;
    return parameters && typeof parameters === "object" ? parameters : {};
  }

  function geoSphereValues(parameters, name) {
    const parameter = parameters[name];
    return parameter && Array.isArray(parameter.data) ? parameter.data : [];
  }

  function geoSphereFinite(values) {
    return values.filter(v => Number.isFinite(v));
  }

  function geoSphereMax(values) {
    const valid = geoSphereFinite(values);
    return valid.length ? Math.max(...valid) : null;
  }

  function geoSphereMin(values) {
    const valid = geoSphereFinite(values);
    return valid.length ? Math.min(...valid) : null;
  }

  function geoSphereMean(values) {
    const valid = geoSphereFinite(values);
    return valid.length ? valid.reduce((sum, v) => sum + v, 0) / valid.length : null;
  }

  function geoSphereSum(values) {
    const valid = geoSphereFinite(values);
    return valid.length ? valid.reduce((sum, v) => sum + v, 0) : null;
  }

  function geoSphereRound(value, digits) {
    if (!Number.isFinite(value)) return null;
    const factor = Math.pow(10, digits == null ? 1 : digits);
    return Math.round(value * factor) / factor;
  }

  function geoSphereWeatherCode(precip, snow, cloud, cape, tmax) {
    const rain = Number.isFinite(precip) ? precip : 0;
    const snowfall = Number.isFinite(snow) ? snow : 0;
    if (snowfall > 0 || (rain > 0 && Number.isFinite(tmax) && tmax <= 1)) return rain >= 5 ? 75 : 71;
    if (rain > 0) {
      if (Number.isFinite(cape) && cape >= 1000) return rain >= 10 ? 96 : 95;
      if (rain >= 10) return 82;
      if (rain >= 2) return 81;
      return 80;
    }
    if (!Number.isFinite(cloud)) return 3;
    if (cloud >= 80) return 3;
    if (cloud >= 40) return 2;
    return cloud < 20 ? 0 : 1;
  }

  function parseGeoSphereDaily(data, offset) {
    offset = Number.isFinite(offset) ? offset : 0;
    const timestamps = data && data.timestamps;
    const parameters = geoSphereParameters(data);
    if (!Array.isArray(timestamps) || !timestamps.length || !geoSphereValues(parameters, "2t_p50").length) return null;
    const groups = new Map();
    for (let i = 0; i < timestamps.length; i++) {
      const epoch = Date.parse(timestamps[i]);
      if (!Number.isFinite(epoch)) continue;
      const local = new Date(epoch + offset * 1000);
      const date = local.toISOString().slice(0, 10);
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(i);
    }
    const dates = [...groups.keys()].sort().slice(0, 16);
    const daily = {
      time: dates,
      temperature_2m_max: [], temperature_2m_min: [],
      apparent_temperature_max: [], apparent_temperature_min: [],
      temperature_2m_max_p10: [], temperature_2m_max_p90: [],
      temperature_2m_min_p10: [], temperature_2m_min_p90: [],
      precipitation_sum: [], precipitation_sum_p10: [], precipitation_sum_p90: [],
      precipitation_probability_max: [], wind_speed_10m_max: [], wind_gusts_10m_max: [],
      wind_direction_10m_dominant: [], weather_code: [], pressure_msl_mean: [],
      relative_humidity_2m_mean: [], cloud_cover_mean: [], sunshine_duration: [],
    };
    const valuesAt = (name, indexes) => indexes.map(i => {
      const values = geoSphereValues(parameters, name);
      return values[i];
    });
    for (const date of dates) {
      const indexes = groups.get(date);
      const t50 = valuesAt("2t_p50", indexes);
      const t10 = valuesAt("2t_p10", indexes);
      const t90 = valuesAt("2t_p90", indexes);
      const tp50 = valuesAt("tp_p50", indexes);
      const tp10 = valuesAt("tp_p10", indexes);
      const tp90 = valuesAt("tp_p90", indexes);
      const snow = valuesAt("sf_p50", indexes);
      const u = valuesAt("10u_p50", indexes);
      const v = valuesAt("10v_p50", indexes);
      const gust = valuesAt("10fg_p50", indexes);
      const pressure = valuesAt("msl_p50", indexes);
      const cloud = valuesAt("tcc_p50", indexes);
      const humidity = valuesAt("2r_p50", indexes);
      const sunshine = valuesAt("sund_p50", indexes);
      const cape = valuesAt("cape_p50", indexes);
      const speeds = indexes.map((_, i) => Number.isFinite(u[i]) && Number.isFinite(v[i]) ? Math.sqrt(u[i] * u[i] + v[i] * v[i]) : null);
      let east = 0, north = 0, directionCount = 0;
      for (let i = 0; i < indexes.length; i++) {
        if (!Number.isFinite(u[i]) || !Number.isFinite(v[i])) continue;
        east -= u[i];
        north -= v[i];
        directionCount++;
      }
      const tmax = geoSphereMax(t50);
      const precip = geoSphereSum(tp50);
      const snowfall = geoSphereSum(snow);
      const cloudMean = geoSphereMean(cloud);
      const pressureMean = geoSphereMean(pressure);
      const capeMax = geoSphereMax(cape);
      daily.temperature_2m_max.push(geoSphereRound(tmax));
      daily.temperature_2m_min.push(geoSphereRound(geoSphereMin(t50)));
      daily.apparent_temperature_max.push(null);
      daily.apparent_temperature_min.push(null);
      daily.temperature_2m_max_p10.push(geoSphereRound(geoSphereMax(t10)));
      daily.temperature_2m_max_p90.push(geoSphereRound(geoSphereMax(t90)));
      daily.temperature_2m_min_p10.push(geoSphereRound(geoSphereMin(t10)));
      daily.temperature_2m_min_p90.push(geoSphereRound(geoSphereMin(t90)));
      daily.precipitation_sum.push(geoSphereRound(precip));
      daily.precipitation_sum_p10.push(geoSphereRound(geoSphereSum(tp10)));
      daily.precipitation_sum_p90.push(geoSphereRound(geoSphereSum(tp90)));
      daily.precipitation_probability_max.push(null);
      daily.wind_speed_10m_max.push(geoSphereRound(geoSphereMax(speeds)));
      daily.wind_gusts_10m_max.push(geoSphereRound(geoSphereMax(gust)));
      daily.wind_direction_10m_dominant.push(directionCount ? geoSphereRound((Math.atan2(east, north) * 180 / Math.PI + 360) % 360) : null);
      daily.weather_code.push(geoSphereWeatherCode(precip, snowfall, cloudMean, capeMax, tmax));
      daily.pressure_msl_mean.push(geoSphereRound(pressureMean == null ? null : pressureMean / 100));
      daily.relative_humidity_2m_mean.push(geoSphereRound(geoSphereMean(humidity)));
      daily.cloud_cover_mean.push(geoSphereRound(cloudMean));
      daily.sunshine_duration.push(geoSphereRound(geoSphereSum(sunshine)));
    }
    return { modelId: "geosphere_ensemble", name: "GeoSphere Austria", daily, utcOffsetSeconds: offset, referenceTime: data.reference_time || null };
  }

  async function fetchGeoSphere(lat, lon, utcOffsetSeconds) {
    if (!geoSphereDailySupported(lat, lon)) return null;
    try {
      const offset = await geoSphereOffset(lat, lon, utcOffsetSeconds);
      const url = `${GEOSPHERE_FORECAST_API}ensemble-v2-1h-1km?lat_lon=${lat.toFixed(4)},${lon.toFixed(4)}&parameters=${GEOSPHERE_DAILY_PARAMETERS}&output_format=geojson`;
      const data = await jfetch(url);
      return parseGeoSphereDaily(data, offset);
    } catch { return null; }
  }

  function parseGeoSphereNowcast(data, offset) {
    offset = Number.isFinite(offset) ? offset : 0;
    const timestamps = data && data.timestamps;
    const parameters = geoSphereParameters(data);
    if (!Array.isArray(timestamps) || !timestamps.length) return [];
    const valuesAt = (name, i) => geoSphereValues(parameters, name)[i];
    const out = [];
    const now = Date.now();
    for (let i = 0; i < timestamps.length; i++) {
      const epoch = Date.parse(timestamps[i]);
      if (!Number.isFinite(epoch) || epoch < now - 900000) continue;
      const local = new Date(epoch + offset * 1000);
      const iso = local.toISOString();
      const temp = valuesAt("t2m", i);
      const precip = valuesAt("rr", i);
      out.push({
        time: timestamps[i], date: iso.slice(0, 10), timeLabel: iso.slice(11, 16),
        minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
        temp: Number.isFinite(temp) ? temp : null,
        feelsLike: null,
        code: Number.isFinite(precip) && precip > 0 ? (Number.isFinite(temp) && temp <= 1 ? 71 : 63) : 3,
        precip: Number.isFinite(precip) ? precip : null,
        precipProb: null,
        wind: Number.isFinite(valuesAt("ff", i)) ? valuesAt("ff", i) : null,
        gusts: Number.isFinite(valuesAt("fx", i)) ? valuesAt("fx", i) : null,
        humidity: Number.isFinite(valuesAt("rh2m", i)) ? valuesAt("rh2m", i) : null,
        cloud: null,
        windDir: Number.isFinite(valuesAt("dd", i)) ? valuesAt("dd", i) : null,
        visibility: null,
        pressure: null,
        isDay: null,
      });
      if (out.length >= 48) break;
    }
    return out;
  }

  async function fetchGeoSphereNowcast(lat, lon, utcOffsetSeconds) {
    if (!geoSphereNowcastSupported(lat, lon)) return [];
    try {
      const offset = await geoSphereOffset(lat, lon, utcOffsetSeconds);
      const url = `${GEOSPHERE_FORECAST_API}nowcast-v1-15min-1km?lat_lon=${lat.toFixed(4)},${lon.toFixed(4)}&parameters=dd,ff,fx,rh2m,rr,t2m&output_format=geojson`;
      const data = await jfetch(url);
      return parseGeoSphereNowcast(data, offset);
    } catch { return []; }
  }

  /* ── 15-minuten-nowcast (voor RainNowcast) ─────────── */
  async function fetchMinutely15(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&minutely_15=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,precipitation,wind_speed_10m,wind_gusts_10m` +
      `&timezone=auto&wind_speed_unit=ms&forecast_days=3`;
    const data = await jfetch(url);
    const m = data.minutely_15 || {};
    const out = [];
    const now = new Date();
    for (let i = 0; i < (m.time || []).length; i++) {
      /* API-tijden zijn lokale tijden van de gekozen plaats, niet die van
         het toestel. Gebruik de meegeleverde verschuiving bij selectie. */
      const ts = Date.parse(m.time[i] + "Z") - (data.utc_offset_seconds || 0) * 1000;
      if (ts < now.getTime() - 900000) continue;
      const [h, min] = m.time[i].slice(11, 16).split(":").map(Number);
      out.push({
        time: m.time[i],
        date: m.time[i].slice(0, 10),
        timeLabel: m.time[i].slice(11, 16),
        minutes: h * 60 + min,
        temp: m.temperature_2m ? m.temperature_2m[i] : null,
        feelsLike: m.apparent_temperature ? m.apparent_temperature[i] : null,
        code: m.weather_code ? m.weather_code[i] : 3,
        precip: m.precipitation ? m.precipitation[i] : null,
        precipProb: null, /* kans wordt door Open-Meteo op uur-/dagniveau geleverd */
        wind: m.wind_speed_10m ? m.wind_speed_10m[i] : null,
        gusts: m.wind_gusts_10m ? m.wind_gusts_10m[i] : null,
        humidity: m.relative_humidity_2m ? m.relative_humidity_2m[i] : null,
        cloud: m.cloud_cover ? m.cloud_cover[i] : null,
        windDir: null,
        visibility: null,
        pressure: null,
      });
      if (out.length >= 48) break;
    }
    return out;
  }

  /* ── Uurdata (48 uur) ──────────────────────────────── */
  async function fetchHourly(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,precipitation,weather_code,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure,is_day` +
      `&timezone=auto&wind_speed_unit=ms&forecast_days=3&models=best_match`;
    const data = await jfetch(url);
    const h = data.hourly || {};
    const now = Date.now();
    const out = [];
    for (let i = 0; i < (h.time || []).length; i++) {
      const ts = Date.parse(h.time[i] + "Z") - (data.utc_offset_seconds || 0) * 1000;
      if (ts < now - 3600000) continue;
      const [hh, mm] = h.time[i].slice(11, 16).split(":").map(Number);
      out.push({
        time: h.time[i],
        timeLabel: h.time[i].slice(11, 16),
        minutes: hh * 60 + mm,
        temp: h.temperature_2m[i],
        feelsLike: h.apparent_temperature ? h.apparent_temperature[i] : null,
        precipProb: h.precipitation_probability ? h.precipitation_probability[i] : null,
        precip: h.precipitation[i],
        code: h.weather_code[i],
        isDay: h.is_day && h.is_day[i] != null ? h.is_day[i] === 1 : null,
        wind: h.wind_speed_10m[i],
        windDir: h.wind_direction_10m ? h.wind_direction_10m[i] : null,
        gusts: h.wind_gusts_10m ? h.wind_gusts_10m[i] : null,
        humidity: h.relative_humidity_2m ? h.relative_humidity_2m[i] : null,
        cloud: h.cloud_cover ? h.cloud_cover[i] : null,
        visibility: h.visibility ? h.visibility[i] : null,
        pressure: h.surface_pressure ? h.surface_pressure[i] : null,
      });
      if (out.length >= 48) break;
    }
    return out;
  }

  /* ── Luchtkwaliteit ────────────────────────────────── */
  async function fetchAirQuality(lat, lon) {
    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
      `&current=european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,uv_index,alder_pollen,birch_pollen,grass_pollen&timezone=auto`;
    const data = await jfetch(url);
    return data.current || null;
  }

  /* ── Archief (30 jaar) voor het klimaatprofiel ─────── */
  async function fetchArchive(lat, lon) {
    const end = new Date(Date.now() - 7 * 86400000);
    const start = new Date(end.getTime() - 30 * 365.25 * 86400000);
    const fmt = d => d.toISOString().slice(0, 10);
    const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
      `&start_date=${fmt(start)}&end_date=${fmt(end)}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,pressure_msl_mean,sunshine_duration&timezone=auto`;
    const data = await jfetch(url);
    return data.daily || null;
  }

  /* ── Actuele waarnemingen (verificatie AI Captain) ─── */
  async function fetchPastActuals(lat, lon, pastDays) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&past_days=${pastDays || 16}&forecast_days=1`;
    const data = await jfetch(url);
    return data.daily || null;
  }

  /* ── Waarschuwingen (MeteoAlarm via CORS-proxy) ────── */
  const METEOALARM_COUNTRIES = { NL: "netherlands", DE: "germany", BE: "belgium", FR: "france", GB: "united-kingdom", DK: "denmark", AT: "austria", CH: "switzerland", ES: "spain", IT: "italy", PT: "portugal", PL: "poland", LU: "luxembourg", IE: "ireland", NO: "norway", SE: "sweden", FI: "finland", EE: "estonia", LV: "latvia", LT: "lithuania", CZ: "czechia", SK: "slovakia", HU: "hungary", SI: "slovenia", HR: "croatia", RO: "romania", BG: "bulgaria", GR: "greece" };

  /* Eigen MeteoAlarm-proxy op Cloudflare Workers (CORS + 5 min cache).
     Eerste keus; allorigins blijft als terugval als de proxy onbereikbaar is. */
  const WORKER_URL = "https://climora-api.boertjesgijs.workers.dev";

  function parseMeteoAlarm(xmlText) {
    const xml = new DOMParser().parseFromString(xmlText, "text/xml");
    const entries = Array.from(xml.getElementsByTagName("entry")).slice(0, 8);
    const out = [];
    for (const e of entries) {
      const get = tag => {
        const el = e.getElementsByTagName(tag)[0];
        return el ? el.textContent.trim() : "";
      };
      const raw = (get("cap:severity") || get("severity") || "moderate").toLowerCase();
      const level = raw.includes("extreme") ? "rood" : raw.includes("severe") ? "oranje" : "geel";
      out.push({
        level,
        title: get("cap:event") || get("event") || get("title") || "Waarschuwing",
        area: get("cap:areaDesc") || get("areaDesc") || "",
        summary: get("cap:description") || get("description") || "",
        source: "MeteoAlarm",
      });
    }
    return out;
  }

  async function fetchWarnings(countryCode) {
    const slug = METEOALARM_COUNTRIES[countryCode];
    if (!slug) return [];
    const feedUrl = `https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-${slug}`;
    /* 1) Eigen worker-proxy; 2) allorigins als terugval. */
    const attempts = [
      `${WORKER_URL}/warn?feed=${slug}`,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(feedUrl)}`,
    ];
    for (const url of attempts) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
        if (!res.ok) continue;
        const warnings = parseMeteoAlarm(await res.text());
        if (warnings.length) return warnings;
        /* Een lege feed is geldig (geen waarschuwingen) — alleen doorgaan
           bij een XML-fout, niet bij een leeg antwoord. */
        return warnings;
      } catch { /* volgende poging */ }
    }
    return [];
  }

  /* ── RainViewer (radar) ────────────────────────────── */
  /* De tile-host komt uit externe JSON. Alleen HTTPS-hosts binnen
   * rainviewer.com accepteren, zodat een gemanipuleerd antwoord de radar
   * niet naar een willekeurige derde partij kan laten wijzen. */
  function safeRadarHost(raw) {
    try {
      const u = new URL(String(raw || ""));
      if (u.protocol === "https:" && /(^|\.)rainviewer\.com$/i.test(u.hostname)) return u.origin;
    } catch { /* val terug op de standaardhost */ }
    return "https://tilecache.rainviewer.com";
  }

  async function fetchRadarFrames() {
    const d = await jfetch("https://api.rainviewer.com/public/weather-maps.json");
    const past = ((d.radar && d.radar.past) || []).map(f => ({ ...f, kind: "past" }));
    const nowcast = ((d.radar && d.radar.nowcast) || []).slice(0, 2).map(f => ({ ...f, kind: "nowcast" }));
    const frames = past.concat(nowcast).filter(f => typeof f.path === "string" && /^\/v2\/radar\/[A-Za-z0-9_-]+$/.test(f.path));
    return { host: safeRadarHost(d.host), frames };
  }


  /* == Klimaatindexen en circulatie (NAO-proxy via twee-punts MSLP) == */
  async function fetchCirculation() {
    /* Azoren-hoog vs. IJsland-laag: de klassieke NAO-definitie */
    const az = await jfetch(`https://api.open-meteo.com/v1/forecast?latitude=37.8&longitude=-25.5&daily=pressure_msl_mean&timezone=auto&forecast_days=7`);
    const ic = await jfetch(`https://api.open-meteo.com/v1/forecast?latitude=64.1&longitude=-21.9&daily=pressure_msl_mean&timezone=auto&forecast_days=7`);
    if (!az.daily || !ic.daily) return null;
    const nao = [];
    for (let i = 0; i < az.daily.time.length; i++) {
      const a = az.daily.pressure_msl_mean[i], b = ic.daily.pressure_msl_mean[i];
      if (a == null || b == null) { nao.push(null); continue; }
      nao.push(Math.round((a - b) * 10) / 10);
    }
    const valid = nao.filter(v => v != null);
    if (!valid.length) return null;
    const avg = Math.round(valid.reduce((s, v) => s + v, 0) / valid.length * 10) / 10;
    const state = avg >= 8 ? "positief" : avg <= 0 ? "negatief" : "neutraal";
    return { dates: az.daily.time, nao, avg, state };
  }

  /* == Teleconnectie-indexen (NOAA CPC dagelijks + NOAA PSL ONI) == */
  /* Echte circulatie-indexen in plaats van alleen de MSLP-proxy:
     genormaliseerde NAO/AO (sinds 1950) en de Oceanic Niño Index.
     De indexen hebben geen CORS — ze lopen via de eigen worker
     (/tele?set=...) met allorigins als terugval. */
  function parseTeleDaily(text) {
    if (!text) return null;
    const map = {};
    for (const line of text.trim().split("\n")) {
      const p = line.trim().split(/\s+/);
      if (p.length < 4) continue;
      const v = parseFloat(p[3]);
      if (!Number.isFinite(v)) continue;
      map[`${p[0]}-${p[1].padStart(2, "0")}-${p[2].padStart(2, "0")}`] = v;
    }
    return Object.keys(map).length ? map : null;
  }

  function parseOni(text) {
    if (!text) return null;
    const rows = [];
    for (const line of text.trim().split("\n")) {
      const p = line.trim().split(/\s+/);
      if (!p.length) continue;
      const year = parseInt(p[0], 10);
      if (!Number.isFinite(year)) continue;
      for (let m = 0; m < 12; m++) {
        const v = parseFloat(p[m + 1]);
        if (Number.isFinite(v) && v > -90) rows.push({ date: `${year}-${String(m + 1).padStart(2, "0")}-15`, oni: v });
      }
    }
    return rows.length ? rows : null;
  }

  function ensoPhaseOf(oni) {
    if (oni == null) return null;
    if (oni <= -0.5) return "nina";
    if (oni >= 0.5) return "nino";
    return "neu";
  }

  function recentAvg(map, dates, n) {
    if (!map || !dates) return null;
    const idx = dates.filter(d => map[d] != null).slice(-n);
    if (!idx.length) return null;
    return Math.round(idx.reduce((s, d) => s + map[d], 0) / idx.length * 100) / 100;
  }

  async function fetchTeleText(set) {
    const attempts = [`${WORKER_URL}/tele?set=${set}`];
    const upstream = set === "oni"
      ? "https://psl.noaa.gov/data/correlation/oni.data"
      : `https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.${set}.index.b500101.current.ascii`;
    attempts.push(`https://api.allorigins.win/raw?url=${encodeURIComponent(upstream)}`);
    for (const url of attempts) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
        if (res.ok) return await res.text();
      } catch { /* volgende poging */ }
    }
    return null;
  }

  async function fetchTeleconnection() {
    try {
      const [naoTxt, aoTxt, oniTxt] = await Promise.all([
        fetchTeleText("nao"), fetchTeleText("ao"), fetchTeleText("oni"),
      ]);
      const nao = parseTeleDaily(naoTxt);
      const ao = parseTeleDaily(aoTxt);
      const oni = parseOni(oniTxt);
      if (!nao && !ao && !oni) return null;

      const allDates = [...new Set([...Object.keys(nao || {}), ...Object.keys(ao || {})])].sort();
      const lastDate = allDates.length ? allDates[allDates.length - 1] : null;
      const current = {
        nao: recentAvg(nao, allDates, 7),
        ao: recentAvg(ao, allDates, 7),
        date: lastDate,
        oni: oni && oni.length ? oni[oni.length - 1].oni : null,
        ensoPhase: null,
      };
      current.ensoPhase = ensoPhaseOf(current.oni);
      /* Compacte map (alleen NAO+AO) voor circulatie-matching in het
         Analog Ensemble; de aanroeper kan hem verder filteren op de
         archiefdatums vóór die hem over de grens (worker) stuurt. */
      const dailyMap = {};
      if (nao || ao) {
        for (const d of allDates) {
          const en = nao?.[d] ?? null, eo = ao?.[d] ?? null;
          if (en != null || eo != null) dailyMap[d] = { n: en, a: eo };
        }
      }
      return { current, dailyMap };
    } catch { return null; }
  }

  /* == ECMWF SEAS5 seizoenscontext (ensemble-middel, 90 dagen) == */
  async function fetchSeasonal(lat, lon) {
    const url = `https://seasonal-api.open-meteo.com/v1/seasonal?latitude=${lat}&longitude=${lon}` +
      `&daily=temperature_2m_mean,precipitation_sum&models=ecmwf_seas5&forecast_days=90`;
    const d = await jfetch(url);
    if (!d.daily || !d.daily.time) return null;
    return {
      time: d.daily.time,
      tmean: d.daily.temperature_2m_mean,
      precip: d.daily.precipitation_sum,
    };
  }

  /* ── US National Weather Service (onafhankelijke bron, alleen Verenigde Staten) ──
   * Sleutelloos en CORS-vrij. Levert dag-/nachtperiodes met temperatuur (°F),
   * neerslagkans (%) en wind (mph). Neerslaghoeveelheid in mm levert NWS niet,
   * dus die blijft bewust onbekend (null) in plaats van geschat. */
  const NWS_DIR = { N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
    S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5 };
  const nwsFToC = f => Math.round((f - 32) * 5 / 9 * 10) / 10;
  function nwsCode(text) {
    const t = String(text || "").toLowerCase();
    if (t.includes("thunder")) return 95;
    if (t.includes("snow") || t.includes("sleet") || t.includes("wintry")) return 71;
    if (t.includes("fog") || t.includes("mist") || t.includes("haze")) return 45;
    if (t.includes("rain") || t.includes("shower") || t.includes("drizzle")) return 63;
    if (t.includes("partly") || t.includes("mostly sunny") || t.includes("sunny")) return 2;
    return 3;
  }
  function nwsWindMs(str) {
    if (!str) return null;
    const nums = String(str).match(/\d+(\.\d+)?/g);
    if (!nums || !nums.length) return 0; /* "Calm" */
    return Math.round(Math.max(...nums.map(Number)) * 0.44704 * 10) / 10; /* mph -> m/s */
  }
  async function fetchNws(lat, lon) {
    try {
      const pts = await jfetch(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`);
      const fcUrl = pts && pts.properties && pts.properties.forecast;
      if (!fcUrl) return null;
      const fc = await jfetch(fcUrl);
      const periods = fc && fc.properties && fc.properties.periods;
      if (!Array.isArray(periods) || !periods.length) return null;
      const byDate = new Map();
      for (const p of periods) {
        const m = String(p.startTime || "").match(/^(\d{4}-\d{2}-\d{2})T/);
        if (!m || p.temperature == null) continue;
        if (!byDate.has(m[1])) byDate.set(m[1], []);
        byDate.get(m[1]).push(p);
      }
      const dates = [...byDate.keys()].sort();
      const daily = {
        time: dates,
        temperature_2m_max: [], temperature_2m_min: [],
        precipitation_sum: [], precipitation_probability_max: [],
        wind_speed_10m_max: [], wind_direction_10m_dominant: [], weather_code: [],
      };
      for (const date of dates) {
        const list = byDate.get(date);
        const dayP = list.filter(p => p.isDaytime);
        const nightP = list.filter(p => !p.isDaytime);
        const tmax = Math.max(...(dayP.length ? dayP : list).map(p => p.temperature));
        const tmin = Math.min(...(nightP.length ? nightP : list).map(p => p.temperature));
        const pop = list.map(p => p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value).filter(v => v != null);
        let windMax = -1, windDir = null, code = 3;
        for (const p of list) {
          const w = nwsWindMs(p.windSpeed);
          if (w != null && w > windMax) {
            windMax = w;
            const dir = String(p.windDirection || "").toUpperCase();
            windDir = NWS_DIR[dir] != null ? NWS_DIR[dir] : null;
          }
          const c = nwsCode(p.shortForecast);
          if (c === 95 || c === 71 || c === 63) code = c; /* ernstigste signaal wint */
        }
        daily.temperature_2m_max.push(nwsFToC(tmax));
        daily.temperature_2m_min.push(nwsFToC(tmin));
        daily.precipitation_sum.push(null);
        daily.precipitation_probability_max.push(pop.length ? Math.max(...pop) : null);
        daily.wind_speed_10m_max.push(windMax >= 0 ? windMax : null);
        daily.wind_direction_10m_dominant.push(windDir);
        daily.weather_code.push(code);
      }
      return { modelId: "nws_api", name: "NWS (VS)", daily };
    } catch { return null; }
  }

  window.ClimoraAPI = {
    jfetch, wasFromCache, geocodeSearch, reverseGeocode, ipLocate, gpsLocate,
    OM_MODELS, fetchOmModel, fetchMetNo, fetchNws, fetchHourly, fetchMinutely15, fetchAirQuality,
    fetchGeoSphere, fetchGeoSphereNowcast, geoSphereDailySupported, geoSphereNowcastSupported,
    parseGeoSphereDaily, parseGeoSphereNowcast,
    fetchArchive, fetchPastActuals, fetchWarnings, fetchRadarFrames, fetchCirculation, fetchSeasonal,
    fetchTeleconnection, parseTeleDaily, parseOni,
  };
})();
