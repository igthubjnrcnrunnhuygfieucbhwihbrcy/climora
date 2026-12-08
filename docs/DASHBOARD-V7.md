# Climora dashboard v7

De vernieuwde voorkant staat op de branch `improvement/climora-dashboard-v7`. De hoofdbranch blijft ongewijzigd. De site blijft zonder framework, account of API-sleutel werken en kan rechtstreeks vanaf de repositoryroot worden gehost.

Het dashboard gebruikt een rustige lichte achtergrond, een grote temperatuurkaart en de bestaande weerfoto’s. De mobiele navigatie en knoppen hebben comfortabele aanraakvlakken. Meer informatie over de dag en de databronnen staat in uitklapbare onderdelen. De donkere systeemweergave en verminderde beweging blijven ondersteund.

Zoeken, favoriete plaatsen, de regenradar, uurvoorspellingen, het zevendaagse overzicht en de 40-daagse verwachting blijven beschikbaar. Zoekresultaten en favorieten zijn nu echte knoppen. Zoeken werkt met de pijltjestoetsen, Enter en Escape; oudere zoekaanvragen kunnen nieuwere resultaten niet meer overschrijven. Een knop ‘Mijn locatie’ biedt een directe GPS-keuze.

De standaard uurstrook toont 24 uurstappen in plaats van een korte reeks halfuurstappen. Bij minder beschikbare gegevens noemt de kop het werkelijke aantal uurstappen. Ontbrekende waarden worden niet als nul gepresenteerd. Een dagmaximum dat als terugval dient, wordt duidelijk als dagmaximum aangeduid.

De windaanvragen gebruiken expliciet `wind_speed_unit=ms`, passend bij de bestaande conversies naar km/u, mph en Beaufort. De lokale API-tijden worden met `utc_offset_seconds` naar UTC omgezet voordat actuele tijdstappen worden geselecteerd. De dag-/nachticonen gebruiken de uurgegevens. Deze eenheden en tijdsemantiek zijn gecontroleerd in de [officiële Open-Meteo-documentatie](https://open-meteo.com/en/docs). De weerbronnen en de modelleerlus zijn behouden.

De uurgrafiek en het piekonderschrift volgen nu ook de Fahrenheit-keuze. De neerslagstrook gebruikt de gekozen neerslageenheid. De volledige radar ververst bij een plaatswissel; de mini-radar overschrijft zijn tijdschuif en afspeelknop niet meer.

## Lokale controles

```bash
bash check-local.sh
node tests/test-security.js
node tests/test-ui-v7.js
```

De tests gebruiken synthetische fixtures uitsluitend voor controles; de website zelf haalt echte weergegevens op. De serviceworker-cache is bijgewerkt naar `climora-shell-v20261208v7`.
