# Finne diagrammene i strikkeoppskrifter

Hver mappe her er én oppskrift. Finn diagrammene i den og skriv `svar.json` i mappa. Bruk bare
egne verktøy. Claude-API-et og `ANTHROPIC_API_KEY` brukes ikke, og ingenting skrives til
databasen herfra.

I mappa:
- `meta.json`: tittel, designer, `pages` (sidene som er med som bilder), `images` (bredde og
  høyde i piksler for hvert `side-N.png`).
- `tekst.txt`: teksten på alle sidene, med «--- Side N ---».
- `side-N.png`: sidene der det kan stå et diagram. Andre sider er bare med som tekst.

## Hva et diagram er

Et rutenett der hver rute er en maske og hver rad er en rad eller omgang: fargemønster,
hullmønster, fletter, strukturmønster. Ikke diagrammer: størrelsestabeller, målskisser,
symbolforklaringer, garntabeller og bilder av plagget.

Ett diagram = ett rutenett. Står flere rutenett side om side med hvert sitt navn, er de flere
diagrammer. Er ett diagram delt over to sider, er hver del et eget diagram, og begge får
`review`.

Er et diagram en del av et større rutenett (diagram B er de nederste 12 omgangene av A), er
begge diagrammer. Sett `box` for B rundt bare den delen og `rows` til 12. Snap kutter rammen
til de radene på rutenettets egne linjer.

## svar.json

```json
{
  "charts": [
    {
      "label": "Diagram A",
      "page": 3,
      "box": [120, 410, 880, 1020],
      "corners": null,
      "rows": 24,
      "note": "Strikk A 2 ganger i høyden",
      "review": null
    }
  ],
  "none_reason": null
}
```

- `label`: navnet slik det står i oppskriften («Diagram A», «Chart 2», «Diagram 1, bol»). Har det
  intet navn, «Diagram» og en bokstav i rekkefølge. Hvert navn bare én gang per oppskrift.
- `page`: sidenummeret (fra 1), og bare sider som har et `side-N.png`.
- `box`: `[x0, y0, x1, y1]` i piksler i `side-N.png`: omtrent ytterkanten av rutenettet, uten
  radnumre, overskrift og symbolforklaring. Omtrentlig er nok; `snap` fester den til linjene.
- `corners`: bare når rutenettet står skjevt på siden (et bokfoto): fire punkter `[x, y]` i
  piksler, øverst til venstre, øverst til høyre, nederst til høyre, nederst til venstre.
  Ellers `null`.
- `rows`: antall rader. Står det i teksten eller i radnumrene, bruk det; ellers tell. Er det
  usikkert, skriv beste anslag og grunnen i `review`.
- `note`: hva oppskriften sier om diagrammet, med oppskriftens ord, kort: hvor mange ganger
  det strikkes i høyden eller bredden, hvilken del av plagget, hvilke størrelser. `null` om
  teksten ikke sier noe.
- `review`: `null`, eller en kort grunn på norsk når noe er reelt uklart og Maria må se på
  det. Se under.
- `none_reason`: når `charts` er tom, en kort grunn («bare en størrelsestabell», «glattstrikk
  uten mønster»).

## Slik gjør du det

1. Les `tekst.txt` og se på hvert `side-N.png`. Skriv `svar.json`.
2. Kjør `snap` på oppskriften:
   ```
   node --no-warnings --env-file=.env.local scripts/strikk/charts.mjs snap runde-N <id>
   ```
   Den finner rutenettet rundt hver `box`, teller radene, sjekker radnumrene i tekstlaget og
   lager `kontroll-K.png` (K = diagrammets nummer i `charts`, fra 1). På bildet er rammen fra
   snap turkis med radlinjene, og din `box` stiplet oransje.
3. Se på hvert kontrollbilde. Treffer den turkise rammen ytterkanten av rutenettet, og ligger
   radlinjene på rutelinjene, er det riktig.
   - Snap fant et annet antall rader enn du skrev: tell på nytt i kontrollbildet. Har snap
     rett, rett `rows`. Har du rett (for eksempel fordi bare en del av rutenettet er
     diagrammet), sett `"rows_checked": true`.
   - Snap traff feil rutenett eller feil kant: rett `box` og kjør snap igjen. Treffer den
     fortsatt ikke, sett `"snap": false`, så lagres din `box`.
   - Snap fant ikke rutenettet: sjekk at `box` sitter rundt rutenettet. Står det skjevt, fyll
     inn `corners`.
4. Kjør snap igjen etter hver endring i `svar.json`. Lagringen godtar bare et svar som er
   snappet slik det står.

## Hva som er «Trenger deg»

Bare det som er reelt uklart, og som du ikke kan avgjøre fra sidene:
- et diagram delt over to sider
- et diagram som er snudd eller står skjevt, når snap ikke finner det
- radtall som ikke stemmer mellom tekst, radnumre og rutenett, og som du ikke kan avgjøre
- et rutenett du ikke er sikker på er et diagram

Ikke for ting du selv kan rette: en `box` som bommer, et radtall du kan telle, et navn som
mangler.
