# ClimoraWeather — Verbeterplan (PDCA)

> Vastgelegd op 7 december 2026. Dit plan vormt de basis voor alle volgende
> verbetercycli. Status-annotaties zijn gecontroleerd tegen de werkelijke code
> op `main` (versie 20261204o).

**Kernuitgangspunt:** Climora moet niet simpelweg méér AI bevatten. De bestaande
AI moet **aantoonbaar beter voorspellen** dan de oorspronkelijke weermodellen en
betrouwbare statistische referenties. Anders voegen we complexiteit toe zonder
kwaliteitswinst.

**Kader:** GitHub Pages = statische site. Er wordt géén backend verzonnen die er
niet is.

---

## 1. PDCA-cyclus

1. **Plan** — technische analyse, verbeterdoelen, prioriteiten (dit document).
2. **Do** — code verbeteren, functionaliteit uitbreiden, fouten oplossen.
3. **Check** — tests op frontend, API's, AI, beveiliging, apparaten.
4. **Act** — borgen, regressies voorkomen, nieuwe verbeterpunten bepalen.

## 2. Bevindingen en actuele status

| Onderdeel | Bevinding | Prioriteit | Status op main |
|---|---|---|---|
| Weermodellen | Eén defect model mag alles platleggen | Hoog | ✅ Alleen `Promise.allSettled`; modellen vallen per stuk uit, bronstatus zichtbaar |
| AI Captain | Eerlijke validatie tegen waarnemingen | Kritiek | ✅ `verifyAndLearn` verifieert voorspellingen retroactief tegen ERA5-waarnemingen; MAE per model/lead-bucket |
| CAELIA | Validatie zonder trainingsdata (lekkage) | Kritiek | ✅ Chronologische split: meest recente 15% als validatie; ➕ kwaliteitspoort toegevoegd (zie §4) |
| CAELIA | Onzekerheid in de 40-daagse | Kritiek | 🟡 Spread (P10/P90) voor dag 1–16; dag 17–40 krijgt regime-kansen — betrouwbaarheidsintervallen per dag nog uitbreiden |
| AI-integratie | Inventaris = werkelijk actieve modules | Hoog | 🟡 Kernmodules (MLP, boosting, RNN, bandit, Device AI) actief; vault/health/guardian/slm/federate/models zijn geladen maar vestigiaal — opruimen of activeren (beslissing open) |
| API | Cache, time-outs, gedeeltelijke uitval | Hoog | 🟡 jfetch heeft dedup + 24u offline-cache; verder testen |
| Regenradar | Frames en tijdselectie | Gemiddeld | ✅ Frames gevalideerd (regex op pad), host-allowlist, mini-radar loopt door |
| Beveiliging | CSP, externe diensten, opslag | Hoog | 🟡 CSP meta (frame-ancestors weg), radar-host-allowlist; naloop open |
| GitHub Actions | Twee Pages-workflows | Hoog | ❌ **staat er nog**: `deploy.yml` (ons) + `static.yml` (gebruiker) racen om dezelfde Pages-artifact; verwijderen vraagt expliciete goedkeuring van de eigenaar |
| Tests | Dekking gebruikerservaring | Kritiek | 🟡 check-local.sh dekt bestanden, HTTP + AI-logica; uitbreiden met regressietests |

## 3. Meetbare kwaliteitsdoelen

| Onderdeel | Acceptatiecriterium | Status |
|---|---|---|
| JavaScript | Geen syntaxfouten | ✅ node --check bij elke commit |
| API | Gedeeltelijke uitval opgevangen | ✅ allSettled + per-bron foutafhandeling |
| Voorspellingen | MAE/RMSE per horizon | 🟡 Captain registreert per lead-bucket (1–3 / 4–7 / 8–16 dag); scoreboard in UI nog tonen |
| AI | Geen validatielekkage | ✅ Chronologische split |
| CAELIA | Beter dan klimaatbaseline | ✅ **Kwaliteitspoort**: brein corrigeert alleen als het op de onaangeroerde validatiedagen beter is dan de empirisch gemeten klimaatbaseline op diezelfde dagen (zie §4) |
| Radar | Correcte frames en tijdselectie | ✅ |
| Beveiliging | Geen bekende kritieke kwetsbaarheden | 🟡 periodiek nalopen |
| PWA | Correcte updates + offline fallback | ✅ controllerchange-reload + offline-navigatie |
| Interface | Geen kritieke consolefouten | 🟡 handmatig controleren per release |
| Talen | Geen ontbrekende vertalingen | ✅ check verifieert NL/EN/DE-sleutels |

Voorspellingsmetriek: temperatuur MAE/RMSE (°C), neerslag MAE + Brier-score,
wind MAE, calibratie van kansen, lange termijn vs. klimatologische normalen.

## 4. Kwaliteitspoort (hersteld na review: geen validatielekkage)

CAELIA's netwerk voorspelt z-afwijkingen t.o.v. het klimaatprofiel. De
kwaliteitspoort werkt nu als volgt (na correctie van de eerste versie):

- **Chronologische split vóór het trainen**: de patronen worden eerst
  chronologisch gesplitst — 85% training, de meest recente 15% is een
  onaangeroerde validatiewindow die het brein tijdens het trainen nooit
  ziet. Eerst trainen en dan splitten (de fout uit v1) is niet meer.
- **Empirische baseline op exact dezelfde validatiedagen**: de klimaat-
  baseline (z = 0 raden) wordt niet als vast getal 1,0 aangenomen maar
  gemeten over precies dezelfde validatiedagen als de AI.
- **Beide doelen geteld**: de poort evalueert zowel tmax als tmin
  (elke patroon telt twee fouttermen).
- **Gewichten pas ná een geslaagde poort bewaard en gedeeld**
  (`Neural.saveWeights` + federatie-donatie staan binnen
  `if (gate.passed)`). Afgekeurde gewichten komen nooit in de opslag.
- **RNN heeft een eigen holdout**: de laatste 30 dagen van het archief
  zitten niet in de RNN-trainsequenties; de validatie-RMSE meet dus op
  ongeschreven dagen. Bovendien telt de RNN alleen mee als zijn
  holdout-RMSE < 1,0 (z-units: klimaat raden scoort 1,0).
- **Poort haalt**: CAELIA verfijnt dag 17–40.
- **Poort mist**: de verfijning wordt genegeerd; de statistische
  voorspelling (klimatologie + analogendagen) blijft leidend en dit
  wordt in het rapport vastgelegd (`report.qualityGate`).
- **CI-kwaliteitspoort**: `.github/workflows/quality.yml` draait bij
  iedere push naar main (en bij PR's) `check-local.sh` plus asserties
  dat de split, de poort, de RNN-holdout en de per-model foutafhandeling
  aanwezig blijven. Eén defect Open-Meteo-model valt nu per stuk af
  (`Promise.allSettled` per model) in plaats van de hele groep te
  slopen.

## 5. Prioriteiten volgende uitvoeringsronde (Do)

| Nr | Verbetering | Waarom | Status |
|---|---|---|---|
| 1 | Onafhankelijke modelafhandeling | Eén defect model mag niet alles uitschakelen | ✅ was al gedaan |
| 2 | CAELIA-validatie + poort | AI beoordeelt zichzelf niet met trainingsdata | ✅ deze cyclus |
| 3 | AI-modelinventaris | Alleen werkelijk actieve modules laden | ❌ beslissing eigenaar nodig (verwijderen of activeren) |
| 4 | Modelweging herzien | Betrouwbaarheid + systematische fout | 🟡 Q-bandit + MAE-geheugen bestaan; kritische review volgt |
| 5 | Dubbele Pages-workflow | Eén betrouwbare deployment | ❌ wacht op goedkeuring eigenaar (static.yml) |
| 6 | Uitgebreide automatische tests | Fouten eerder ontdekken | 🟡 |
| 7 | Radar en locatie testen | Betrouwbare gebruikerservaring | 🟡 |
| 8 | Beveiliging en opslag nalopen | Betrouwbaarheid lange termijn | 🟡 |
