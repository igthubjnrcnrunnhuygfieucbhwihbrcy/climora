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
| CAELIA | Validatie zonder trainingsdata (lekkage) | Kritiek | ✅ **v11**: split op DAGEN vóór het trainen (ankers in holdout weggegooid, doelen ná de grens = validatie), klimaatnormalen alleen uit trainingsperiode, breinversie v11 weigert oude gewichten (zie §4) |
| CAELIA | Onzekerheid in de 40-daagse | Kritiek | 🟡 Spread (P10/P90) voor dag 1–16; dag 17–40 krijgt regime-kansen — betrouwbaarheidsintervallen per dag nog uitbreiden |
| AI-integratie | Inventaris = werkelijk actieve modules | Hoog | ✅ Beslist: federate actief (behouden), slm.js uit de laadlijst (dormant), vault/health/guardian/models waren al niet geladen en blijven dormant tot beveiliging/keuzes uitgewerkt zijn |
| API | Cache, time-outs, gedeeltelijke uitval | Hoog | 🟡 jfetch heeft dedup + 24u offline-cache; verder testen |
| Regenradar | Frames en tijdselectie | Gemiddeld | ✅ Frames gevalideerd (regex op pad), host-allowlist, mini-radar loopt door |
| Beveiliging | CSP, externe diensten, opslag | Hoog | 🟡 CSP meta (frame-ancestors weg), radar-host-allowlist; naloop open |
| GitHub Actions | Twee Pages-workflows | Hoog | ✅ `static.yml` verwijderd — `deploy.yml` (met artifact-wachttijd) is de enige deploymentroute; `quality.yml` draait de kwaliteitspoort op iedere push |
| Tests | Dekking gebruikerservaring | Kritiek | 🟡 check-local.sh dekt bestanden, HTTP, AI-logica **én een echte breintraining** (startCaeliaBrain loopt end-to-end en de poort wordt afgevraagd); meer regressietests volgen |

## 3. Meetbare kwaliteitsdoelen

| Onderdeel | Acceptatiecriterium | Status |
|---|---|---|
| JavaScript | Geen syntaxfouten | ✅ node --check bij elke commit |
| API | Gedeeltelijke uitval opgevangen | ✅ allSettled + per-bron foutafhandeling |
| Voorspellingen | MAE/RMSE per horizon | 🟡 Captain registreert per lead-bucket (1–3 / 4–7 / 8–16 dag); scoreboard in UI nog tonen |
| AI | Geen validatielekkage | ✅ Split op dagen vóór training, klimaatnormalen uit trainingsperiode, v11-gewichten |
| CAELIA | Beter dan klimaatbaseline | ✅ **Kwaliteitspoort**: brein corrigeert alleen als het op de onaangeroerde validatiedagen beter is dan de empirisch gemeten klimaatbaseline op diezelfde dagen (zie §4) |
| Radar | Correcte frames en tijdselectie | ✅ |
| Beveiliging | Geen bekende kritieke kwetsbaarheden | 🟡 periodiek nalopen |
| PWA | Correcte updates + offline fallback | ✅ controllerchange-reload + offline-navigatie |
| Interface | Geen kritieke consolefouten | 🟡 handmatig controleren per release |
| Talen | Geen ontbrekende vertalingen | ✅ check verifieert NL/EN/DE-sleutels |

Voorspellingsmetriek: temperatuur MAE/RMSE (°C), neerslag MAE + Brier-score,
wind MAE, calibratie van kansen, lange termijn vs. klimatologische normalen.

## 4. Kwaliteitspoort (v11 — volledig herschreven na tweede review)

CAELIA's netwerk voorspelt z-afwijkingen t.o.v. het klimaatprofiel. Na
twee reviewerondes (v1: split ná training; v2: split op patroonrijen)
staat nu versie v11 in de code:

- **Split op DAGEN, vóór het trainen** (v2 splitte patroonrijen, maar
  doelen lopen tot 40 dagen voor het anker — die lekten de validatie-
  periode in). Nu: de meest recente 15% van de archiefdagen (min. 90) is
  de holdout. Patronen met anker ná de grens worden weggegooid; patronen
  met anker vóór en doel ná de grens worden validatiepatronen — het
  brein voorspelt zo "op tijd" echte ongeschreven dagen.
- **Klimaatnormalen uitsluitend uit de trainingsperiode**: de
  normalisatie (z-berekening) kan de validatiedagen niet meer indirect
  binnenhalen via `buildClim(days)`.
- **Empirische baseline op exact dezelfde validatiedagen** (z = 0 raden,
  zelfde foutmaat).
- **Beide doelen geteld**: tmax én tmin, ook in de RNN-validatie (die
  nu op elk tweede holdout-dag meet i.p.v. slechts enkele punten).
- **Gecombineerde poort**: Gradient Boosting wordt vóór de poort gefit;
  de poort beoordeelt de beste variant (netwerk alleen of netwerk +
  boosting) op de holdout. Verliest boosting van het netwerk alleen,
  dan wordt hij uitgeschakeld.
- **Gewichten pas ná een geslaagde poort bewaard en gedeeld**, en alleen
  onder **breinversie v11**: `Neural.loadWeights` pakt de sleutel met
  versie (oude v10-gewichten — getraind met lekkage — worden genegeerd),
  collectieve warm starts worden geweigerd bij een andere
  `brainVersion`, en donaties resetten bij versiewissel.
- **RNN heeft een eigen holdout** (laatste 30 dagen buiten de
  trainsequenties) en telt alleen mee bij holdout-RMSE < 1,0.
- **Poort haalt**: CAELIA verfijnt dag 17–40. **Poort mist**: de
  statistische voorspelling blijft leidend (`report.qualityGate`).
- **CI + gedragstest**: `.github/workflows/quality.yml` draait bij
  iedere push `check-local.sh`, die nu ook een echte breintraining op
  synthetisch archief uitvoert en de poort afvraagt (end-to-end), plus
  asserties dat split-op-dagen, baseline, v11, combined-evaluatie en
  RNN-holdout in de bron blijven. Eén defect Open-Meteo-model valt per
  stuk af (`Promise.allSettled` per model).

## 5. Prioriteiten volgende uitvoeringsronde (Do)

| Nr | Verbetering | Waarom | Status |
|---|---|---|---|
| 1 | Onafhankelijke modelafhandeling | Eén defect model mag niet alles uitschakelen | ✅ was al gedaan |
| 2 | CAELIA-validatie + poort | AI beoordeelt zichzelf niet met trainingsdata | ✅ v11 (twee reviewerondes verwerkt) |
| 3 | AI-modelinventaris | Alleen werkelijk actieve modules laden | ✅ slm uitgeschakeld; vault/health/guardian/models dormant; federate behouden |
| 4 | Modelweging herzien | Betrouwbaarheid + systematische fout | 🟡 Q-bandit + MAE-geheugen bestaan; kritische review volgt |
| 5 | Dubbele Pages-workflow | Eén betrouwbare deployment | ✅ static.yml verwijderd |
| 6 | Uitgebreide automatische tests | Fouten eerder ontdekken | 🟡 |
| 7 | Radar en locatie testen | Betrouwbare gebruikerservaring | 🟡 |
| 8 | Beveiliging en opslag nalopen | Betrouwbaarheid lange termijn | 🟡 |
