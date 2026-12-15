/* ClimoraWeather — gedeelde, pure helpers (zonder pagina-state).
   Byte-identiek geëxtraheerd uit main.js en main-design2.js zodat elke
   bugfix in deze logica één keer hoeft (zie docs/BEHEER.md §7.2). */
(function () {
  "use strict";

  const I18N = () => window.ClimoraI18N;

const UI_ICON_PATHS = {
    "cloud-rain": '<path d="M20 16.2A4.8 4.8 0 0 0 18.4 7a6.5 6.5 0 0 0-12.1 1.9A4.1 4.1 0 0 0 7 17h12"/><path d="m9 20-1 2m6-2-1 2m6-2-1 2"/>',
    wind: '<path d="M3 8h12.5a3 3 0 1 0-2.8-4M2 12h17a3 3 0 1 1-2.8 4M4 16h6.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    leaf: '<path d="M20.5 3.5C11 3.5 5 6.5 5 13a5 5 0 0 0 5 5c6.5 0 9.5-6 10.5-14.5Z"/><path d="M3 21c3-5 7-8 12-11"/>',
    "arrow-up": '<path d="M12 19V5m-6 6 6-6 6 6"/>',
    "arrow-down": '<path d="M12 5v14m6-6-6 6-6-6"/>',
    droplet: '<path d="M12 2.8S5.5 10 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 10 12 2.8 12 2.8Z"/><path d="M9 15.5a3 3 0 0 0 3 3"/>'
  };

function fmtDate(dateStr, opts) {
    return new Date(dateStr + "T12:00:00").toLocaleDateString(I18N().locale(), opts || { weekday: "short", day: "numeric", month: "short" });
  }

function dayName(dateStr, idx) {
    if (idx === 0) return I18N().t("today");
    if (idx === 1) return I18N().t("tomorrow");
    return fmtDate(dateStr, { weekday: "short", day: "numeric", month: "short" });
  }

function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

function pct(arr, p) {
    const v = arr.filter(x => x != null).sort((a, b) => a - b);
    if (!v.length) return null;
    const idx = (v.length - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return v[lo] + (v[hi] - v[lo]) * (idx - lo);
  }

function wmean(pairs) {
    const valid = pairs.filter(p => p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0);
    const tw = valid.reduce((s, p) => s + p[1], 0);
    return tw ? valid.reduce((s, p) => s + p[0] * p[1], 0) / tw : null;
  }

function beaufort(ms) {
    if (ms == null) return null;
    return Math.max(0, Math.min(12, Math.round(Math.pow(ms / 0.836, 2 / 3))));
  }

function uvInfo(uv) {
    if (uv == null) return null;
    if (uv < 3) return { label: I18N().t("uv_low"), cls: "good", advice: I18N().t("uv_advice_low") };
    if (uv < 6) return { label: I18N().t("uv_moderate"), cls: "", advice: I18N().t("uv_advice_mid") };
    if (uv < 8) return { label: I18N().t("uv_high"), cls: "warn", advice: I18N().t("uv_advice_high") };
    if (uv < 11) return { label: I18N().t("uv_vhigh"), cls: "bad", advice: I18N().t("uv_advice_high") };
    return { label: I18N().t("uv_extreme"), cls: "bad", advice: I18N().t("uv_advice_high") };
  }

function aqiInfo(aqi) {
    if (aqi == null) return null;
    if (aqi <= 20) return { label: I18N().t("aqiGood"), cls: "good" };
    if (aqi <= 40) return { label: I18N().t("aqiFair"), cls: "good" };
    if (aqi <= 60) return { label: I18N().t("aqiModerate"), cls: "" };
    if (aqi <= 80) return { label: I18N().t("aqiPoor"), cls: "warn" };
    if (aqi <= 100) return { label: I18N().t("aqiVeryPoor"), cls: "bad" };
    return { label: I18N().t("aqiExtremelyPoor"), cls: "bad" };
  }

function outdoorScore(day) {
    if (!day) return null;
    let score = 10;
    if (day.tmax != null) {
      if (day.tmax > 30) score -= (day.tmax - 30) * 0.5;
      if (day.tmax < 5) score -= (5 - day.tmax) * 0.4;
    }
    if (day.wind != null) score -= Math.max(0, day.wind * 3.6 - 25) * 0.06;
    if (day.precip != null) score -= Math.min(4, day.precip * 0.7);
    if (day.precipProb != null) score -= (day.precipProb / 100) * 2;
    return Math.max(0, Math.min(10, score));
  }

function dayOfYearNum(dateStr) {
    const d = new Date(dateStr + "T12:00:00");
    return Math.min(365, Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000));
  }

function uiIcon(name) {
    return `<svg class="ui-symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICON_PATHS[name] || UI_ICON_PATHS.sun}</svg>`;
  }

  window.ClimoraUtils = { fmtDate, dayName, escapeHtml, pct, wmean, beaufort, uvInfo, aqiInfo, outdoorScore, dayOfYearNum, uiIcon };
})();
