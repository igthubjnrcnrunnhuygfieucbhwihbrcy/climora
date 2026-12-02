/* ClimoraWeather — Health v1: cybersecurity- en gezondheidstelemetrie.
 * Verzamelt een technisch rapport (géén locatiegegevens, géén PII) dat de
 * Cyber Guardian (OpenRouter-LLM via de kluis) analyseert:
 *  - scripts geladen + integriteit
 *  - API-bronnen bereikbaar
 *  - localStorage-integriteit
 *  - CSP / https / key-lekscan in DOM
 *  - modelstatus (welke bronnen vandaag antwoordden)                  */
(function () {
  "use strict";

  async function collect(state) {
    const report = {
      app: "ClimoraWeather", version: "1.0",
      at: new Date().toISOString(),
      lang: (window.ClimoraI18N && window.ClimoraI18N.lang) || "nl",
      checks: [],
    };
    const add = (name, okStatus, detail) => report.checks.push({ name, status: okStatus ? "ok" : "waarschuwing", detail: detail || "" });

    /* 1. Scripts geladen */
    const mods = ["ClimoraI18N", "ClimoraAPI", "ClimoraCaptain", "ClimoraCaelia", "ClimoraNeural", "ClimoraKnowledge", "ClimoraModels", "ClimoraSLM", "ClimoraChart", "ClimoraRadar", "ClimoraVault", "ClimoraGuardian", "ClimoraFederate"];
    const missing = mods.filter(m => !window[m]);
    add("modules", missing.length === 0, missing.length ? "ontbreekt: " + missing.join(", ") : "alle " + mods.length + " modules actief");

    /* 2. CSP + https */
    const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    add("csp", !!csp, csp ? "CSP-meta aanwezig" : "geen CSP-meta gevonden");
    add("https", location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1", location.protocol);

    /* 3. Key-lekscan: geen API-key-patronen in de DOM */
    const html = document.documentElement.innerHTML;
    const leak = /(sk-or-v1-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,}|ghp_[A-Za-z0-9]{20,})/.test(html);
    add("keyleak", !leak, leak ? "MOGELIJKE KEY IN DE DOM GEVONDEN" : "geen keys in de DOM");

    /* 4. localStorage-integriteit */
    let badKeys = 0, count = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith("climora_") && !k.startsWith("caelia_")) continue;
        count++;
        const v = localStorage.getItem(k);
        if (v && (v[0] === "{" || v[0] === "[")) {
          try { JSON.parse(v); } catch { badKeys++; }
        }
      }
    } catch { /* privémodus */ }
    add("storage", badKeys === 0, badKeys ? badKeys + " van " + count + " sleutels beschadigd" : count + " sleutels geldig JSON");

    /* 5. API-bronnen bereikbaar (HEAD, max 3) */
    const endpoints = [
      ["Open-Meteo", "https://api.open-meteo.com/v1/forecast?latitude=52.37&longitude=4.89&current=temperature_2m"],
      ["RainViewer", "https://api.rainviewer.com/public/weather-maps.json"],
      ["OpenRouter", "https://openrouter.ai/api/v1/models"],
    ];
    const results = await Promise.allSettled(endpoints.map(async ([name, url]) => {
      const r = await fetch(url, { method: "GET" });
      return [name, r.status];
    }));
    const apiLines = results.map(r => r.status === "fulfilled" ? `${r.value[0]}: ${r.value[1]}` : `${r.value && r.value.reason ? r.value[0] : "?"}: fout`);
    const allUp = results.every(r => r.status === "fulfilled" && r.value[1] < 500);
    add("api", allUp, apiLines.join(" · "));

    /* 6. Modelstatus van deze sessie */
    const sources = [];
    if (state && state.circulation) sources.push("NAO-proxy ok");
    if (state && state.seasonal) sources.push("SEAS5 ok");
    if (state && state.air) sources.push("luchtkwaliteit ok");
    if (state && state.warnings) sources.push("waarschuwingen ok");
    add("sources", true, sources.length ? sources.join(", ") : "sessie nog vers (bronnen nog niet gecontroleerd)");

    /* 7. Kluisstatus (geen inhoud!) */
    const vault = window.ClimoraVault;
    add("vault", true, vault ? (vault.hasKey() ? "kluis gesloten (key aanwezig, versleuteld)" : "kluis leeg — Guardian werkt zonder LLM") : "kluis-module ontbreekt");

    /* 8. Federatie */
    const fed = window.ClimoraFederate;
    if (fed && fed.stats) {
      const s = fed.stats();
      add("federatie", true, s.optIn ? `collectief brein aan: ${s.cells} cellen, ${s.donations} donaties` : "collectief brein uit (opt-in in Beheer)");
    }

    return report;
  }

  function riskScore(report) {
    let risk = 0;
    for (const c of report.checks) if (c.status !== "ok") risk += c.name === "keyleak" ? 8 : 3;
    return Math.min(10, risk);
  }

  window.ClimoraHealth = { collect, riskScore };
})();
