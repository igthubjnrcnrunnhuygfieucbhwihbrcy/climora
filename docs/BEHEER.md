> **Let op:** de Beheer-pagina is uit de zichtbare navigatie gehaald — bezoekers
> zien alleen het weer, net als op Buienradar. De beveiliging draait automatisch
> via de wekelijkse security-audit (GitHub Actions). De modules uit deze gids
> (`js/vault.js`, `js/guardian.js`, `js/health.js`, `js/federate.js`) blijven in
> het repo beschikbaar en kunnen via `<script>`-tags + kaarten weer activerend.

# Beheer — Kluis, Cyber Guardian, Zelfcontrole en Federatie

Deze gids hoort bij de kaarten op de pagina **Beheer**. Alles hier draait om één
hoofdregel:

> **Niets op het gebied van security of updates wordt ooit automatisch gepusht.**
> Wijzigingen landen eerst als *review-materiaal* (gedownload bestand of
> concept-PR in dit repo), zodat jij (of ik) het eerst nakijkt.

---

## 1. Kluis (Vault) — je OpenRouter-sleutel

De OpenRouter API-sleutel staat **nooit** in de code of in dit repo. Hij wordt
versleuteld in je eigen browser bewaard.

**Sleutel instellen:**

1. Ga naar **Beheer → Kluis**.
2. Plak je sleutel (begint met `sk-or-`) in het veld *API-sleutel*.
3. Kies een wachtzin van minimaal 8 tekens. Hiermee wordt de sleutel
   versleuteld (AES-GCM, sleutel afgeleid met PBKDF2-SHA256, 250.000
   iteraties — WebCrypto, volledig in de browser).
4. Klik **Opslaan in kluis**. Vanaf nu kan de Cyber Guardian de sleutel
   gebruiken zonder dat hij ooit zichtbaar of leesbaar is.
5. **Wissen** verwijdert de versleutelde blob uit de browser.

**Belangrijk:**

- Vergeet je wachtzin niet — zonder wachtzin is de versleutelde blob
  onbruikbaar (bewust; er is geen herstel).
- Plak de sleutel **nooit** ergers: niet in code, niet in een issue, niet in
  een chat. Alleen in het kluis-veld op de Beheer-pagina.
- De versleutelde blob staat alleen in de `localStorage` van jouw browser
  (sleutel `climora_vault_v1`); hij verlaat je toestel nooit.

## 2. Cyber Guardian — LLM-beveiligingsagent via OpenRouter

De Guardian is de cybersecurity-agent die je vroeg: hij draait via de
OpenRouter-sleutel uit de kluis en checkt of alles goed werkt.

**Wat hij doet:**

1. Verzamelt een technisch rapport via de Zelfcontrole (geen persoonlijke
   gegevens): modules, CSP, HTTPS, mogelijke sleutellekken, opslagintegriteit,
   bereikbaarheid van de weer-API's, kluis- en federatiestatus.
2. Stuurt dat rapport door een keten van **gratis** OpenRouter-modellen
   (valt automatisch terug bij 429/402):
   - `google/gemma-4-26b-a4b-it:free`
   - `nvidia/nemotron-3.5-lightning:free`
   - `google/gemma-4-31b-it:free`
   - `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`
3. Krijgt strikt gestructureerd antwoord terug: risicoscore (0–10),
   samenvatting, bevindingen, aanbevelingen en eventueel
   **voorgestelde patches** (bestand + wijziging + inhoud).

**Review-first:**

- **Rapport**: verschijnt direct op de pagina (alleen-lezen).
- **Patch voorstellen**: downloadt een markdown-reviewbestand
  `security-rapport-<datum>.md`. Daarin staan de voorgestelde wijzigingen.
- Die wijzigingen worden **niet** zelf aangepast of gepusht. Zij landen pas in
  het repo als jij (of ik) het bestand nakijkt, het in een aparte branch zet
  en via een Pull Request samenvoegt.

**Limieten:** 1 run per minuut. Gratis tier van OpenRouter: ±50 verzoeken per
dag — de Guardian is daar zuinig op.

## 3. Zelfcontrole (Health)

Draait automatisch bij het laden van Beheer en toont:

- alle JS-modules aanwezig,
- CSP en HTTPS actief,
- geen geheime sleutels in de pagina (scan op `sk-or-`, `AIza`, `ghp_`),
- localStorage-integriteit van Climora/CAELIA-sleutels,
- bereikbaarheid van Open-Meteo, RainViewer en OpenRouter,
- status van de weerbronnen en de federatie,
- **risicoscore 0–10** (sleutellek = zwaarst gewogen).

## 4. Federatie — collectief brein (slimmer & sneller met meer apparaten)

Elk toestel dat CAELIA traint, leert lokale correcties. Met federatie delen
apparaten die kennis — **alleen met uitdrukkelijke toestemming (opt-in)**.

**Hoe het werkt:**

1. Vink **Deel mijn modelkennis (anoniem)** aan op Beheer → Federatie.
2. Na een geslaagde training doneert het toestel het gemiddelde van zijn
   geleerde correcties per **0,5° gridcel** (bijv. `52.0_4.5`). Er gaat **geen**
   locatie op huisnummer-niveau, geen IP, geen identiteit — alleen
   "in dit gebied zit het model gemiddeld x° te hoog/laag".
3. Bij het laden haalt elk toestel de gedeelde snapshot
   `data/collective-brain.json` op en gebruikt die als **warme start**: met een
   collectieve warm start hoeft CAELIA maar 8 epochs te trainen i.p.v. 25 —
   sneller én slimmer. Meer apparaten online = betere snapshot voor iedereen.
4. Beheer → Federatie toont live statistieken (cellen, apparaten).

**Hoe de gedeelde snapshot bijgewerkt wordt (review-first):**

1. Klik **Breinbestand exporteren** — downloadt een JSON met de donaties van
   jouw toestel.
2. Zet het bestand in dit repo op een **aparte branch** onder `data/`, en open
   een **Pull Request**. De wekelijkse security-audit controleert dat het
   bestand geldige JSON is.
3. Pas na jouw eigen nakijk (of de mijne) wordt de PR samengevoegd en is de
   nieuwe kennis voor iedereen beschikbaar.

## 5. Wekelijkse security-audit (GitHub Actions)

`.github/workflows/security-audit.yml` draait:

- bij elke Pull Request: `node --check` op alle JS, een scan op gelekte
  sleutelpatronen (`sk-or-`, `AIza`, `ghp_`), en validatie van
  `data/collective-brain.json`;
- wekelijks (maandag 06:00 UTC): idem, plus een automatische **concept-PR** op
  de branch `security/audit-YYYYMMDD` met het auditrapport in `security/`.

De workflow pusht **nooit naar `main`**. Zij opent hooguit een concept-PR die
eerst nagekeken moet worden. Merge is altijd een handmatige, bewuste stap.

## 6. Checklist bij een Guardian-rapport met bevindingen

1. Risicoscore bekijken; bij ≥ 7 eerst de bevindingen lezen vóór iets anders.
2. Voorgestelde patches uit het reviewbestand handmatig toepassen op een
   branch (`security/fix-...`), niet direct op `main`.
3. Pull Request openen → eigen nakijk → pas daarna samenvoegen.
4. Na het fixen opnieuw **Zelfcontrole** en zo nodig de Guardian draaien om te
   bevestigen dat de score daalt.

---

**Kort samengevat:** de kluis houdt je sleutel veilig, de Guardian gebruikt die
sleutel om de site te bewaken en te verbeteren, de zelfcontrole checkt de
techniek, de federatie maakt het model collectief slimmer — en alles wat
beveiliging raakt gaat via een nakijk-stap, nooit via een automatische push.
