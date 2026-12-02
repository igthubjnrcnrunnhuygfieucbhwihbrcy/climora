/* ClimoraWeather — Cyber Guardian v1: LLM-beveiligingsagent.
 * Stuurt het health/security-rapport (technisch, geen PII) naar een
 * OpenRouter-LLM via de sleutel uit de kluis. De LLM levert:
 *  - risicoscore (0–10) + bevindingen
 *  - aanbevelingen voor cybersecurity, updates en betrouwbaarheid
 *  - concrete patch-voorstellen als reviewbaar bestand
 * Voorstellen worden NÓÓIT automatisch gepusht: ze worden als bestand
 * aangeboden (download/kopie) dat eerst in de repo op een branch kan, voor
 * nakijken door de beheerder. */
(function () {
  "use strict";

  /* Lichte keten (kort, lage latency) — fallback-volgorde, allemaal :free */
  const CHAIN = [
    "google/gemma-4-26b-a4b-it:free",
    "nvidia/nemotron-3.5-lightning:free",
    "google/gemma-4-31b-it:free",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  ];
  const RATE_MS = 60000;
  let lastCall = 0;

  const SYSTEM_PROMPT =
    "Je bent de Cyber Guardian van ClimoraWeather, een statische weerwebsite (HTML/CSS/vanilla JS, geen server, geen dependencies).\n" +
    "Je krijgt een technisch health/security-rapport. Bevries locatiegegevens: er zit geen PII in het rapport.\n" +
    "Analyseer en antwoord ALLÉÉN met geldige JSON in dit schema (geen markdown, geen extra tekst):\n" +
    '{"risico": <0-10>, "samenvatting": "<1 zin>", "bevindingen": [{"naam":"<check>","ernst":"laag|middel|hoog","tekst":"<waarom>"}], "aanbevelingen": ["<concrete stap>"], "patches": [{"bestand":"<pad>","wijziging":"<beschrijving>","inhoud":"<complete nieuwe inhoud of code-snippet, mag leeg string zijn als alleen advies>"}]}\n' +
    "Regels: risico 0-10 op basis van ernst. patches alleen voor echte verbeteringen (CSP-verscherping, headers, code-fixes). " +
    "Stel nooit voor om secrets in frontendcode te zetten. Stel security-updates altijd voor als PR-voorstellen (eerst nakijken, nooit direct pushen). Antwoord in het Nederlands.";

  async function callLLM(apiKey, userText, signal) {
    let lastErr = null;
    for (const model of CHAIN) {
      try {
        const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + apiKey,
            "Content-Type": "application/json",
            "X-Title": "ClimoraWeather Cyber Guardian",
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: userText },
            ],
            temperature: 0.2,
            max_tokens: 1600,
          }),
          signal,
        });
        if (r.status === 429 || r.status === 402) { lastErr = new Error(model + ": " + r.status); continue; }
        if (!r.ok) {
          const t = await r.text().catch(() => "");
          throw new Error("HTTP " + r.status + " " + t.slice(0, 140));
        }
        const d = await r.json();
        const text = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
        if (!text) throw new Error("leeg antwoord");
        return { model, text };
      } catch (e) {
        if (e.name === "AbortError") throw e;
        lastErr = e;
        /* 401/403: key ongeldig — keten helpt niet */
        if (e.message && /HTTP 40[13]/.test(e.message)) throw e;
      }
    }
    throw lastErr || new Error("geen model beschikbaar");
  }

  function parseJSON(text) {
    try {
      const m = text.match(/\{[\s\S]*\}/);
      return m ? JSON.parse(m[0]) : null;
    } catch { return null; }
  }

  /** Volledige ronde: healthrapport → LLM → advies. passphrase ontgrendelt de kluis. */
  async function run(state, passphrase) {
    if (Date.now() - lastCall < RATE_MS) throw new Error("rustperiode: max 1 analyse per minuut");
    if (!window.ClimoraVault || !window.ClimoraHealth) throw new Error("kluis/health-module ontbreekt");
    const apiKey = await window.ClimoraVault.getKey(passphrase);
    if (!apiKey) throw new Error("kluis leeg of wachtzin fout");
    lastCall = Date.now();

    const report = await window.ClimoraHealth.collect(state);
    const risk = window.ClimoraHealth.riskScore(report);
    const userText =
      "Healthrapport ClimoraWeather (risicoscore lokaal berekend: " + risk + "/10):\n" +
      JSON.stringify(report, null, 1) +
      "\n\nGeef je JSON-analyse. Let op: voorstellen mogen alleen als reviewbare patch (bestandsnaam + inhoud).";

    const res = await callLLM(apiKey, userText);
    const advice = parseJSON(res.text);
    if (!advice) throw new Error("LLM gaf geen geldige JSON — probeer opnieuw");
    return { model: res.model, risk: typeof advice.risico === "number" ? advice.risico : risk, advice, report };
  }

  /** Bouw het reviewbare rapportbestand (markdown) — bedoeld voor een branch in de repo. */
  function buildStagedPatch(result) {
    const a = result.advice || {};
    let md = "# Security-rapport — Cyber Guardian (review-kopie)\n\n";
    md += "_Automatisch gegenereerd op " + new Date().toISOString() + " door " + result.model + "._\n";
    md += "_Dit bestand is bedoeld om eerst op een branch te zetten en te nakijken — niks wordt gepusht._\n\n";
    md += "## Risicoscore: " + result.risk + "/10\n\n" + (a.samenvatting || "") + "\n\n";
    md += "## Bevindingen\n\n" + (a.bevindingen || []).map(b => "- **" + b.naam + "** (" + b.ernst + "): " + b.tekst).join("\n") + "\n\n";
    md += "## Aanbevelingen\n\n" + (a.aanbevelingen || []).map(x => "- [ ] " + x).join("\n") + "\n\n";
    if ((a.patches || []).length) {
      md += "## Voorgestelde patches (nog NIET toegepast)\n\n";
      for (const p of a.patches) {
        md += "### " + p.bestand + "\n\n" + p.wijziging + "\n\n```" + (p.bestand.endsWith(".md") ? "markdown" : "") + "\n" + (p.inhoud || "(alleen advies)") + "\n```\n\n";
      }
    }
    md += "## Ruw healthrapport\n\n```json\n" + JSON.stringify(result.report, null, 1) + "\n```\n";
    return md;
  }

  function downloadStagedPatch(result) {
    const md = buildStagedPatch(result);
    const date = new Date().toISOString().slice(0, 10);
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "security-rapport-" + date + ".md";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  window.ClimoraGuardian = { run, buildStagedPatch, downloadStagedPatch, CHAIN };
})();
