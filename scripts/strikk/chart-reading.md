# Finne diagrammene og symbolforklaringene i strikkeoppskrifter

Hver mappe her er én oppskrift. Finn diagrammene og symbolforklaringen i den og skriv `svar.json`
i mappa. Bruk bare egne verktøy. Claude-API-et og `ANTHROPIC_API_KEY` brukes ikke, og ingenting
skrives til databasen herfra.

I mappa:
- `meta.json`: tittel, designer, `pages` (sidene som er med som bilder), `images` (bredde og
  høyde i piksler for hvert `side-N.png`).
- `tekst.txt`: teksten på alle sidene, med «--- Side N ---».
- `side-N.png`: sidene der det kan stå et diagram eller en symbolforklaring. Andre sider er bare med som tekst.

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

## Hva en symbolforklaring er

Det som forklarer rutene i diagrammene: symbolene med det de betyr («○ = kast»), rutefargene med
fargenavnet («■ = mørk rose»), og rammer, streker og piler («rapport», «økeomgang»,
«midtmaske»). Den kan hete Symbolforklaring, Tegnforklaring, Diagramforklaring, Symbols, Key eller
Legend, eller stå uten overskrift ved siden av diagrammet. En fargeforklaring (rutefarger med
garnfarge eller fargenummer) er også en symbolforklaring. I appen vises den over diagrammet når
Maria trykker «Symboler», så rammen skal ha med alt hun trenger for å lese rutene, og ikke mer.

- En ramme tar med alle forklaringene som står samlet, uten løpende oppskriftstekst imellom:
  symbolene og fargene i samme blokk er én ramme. Står forklaringen flere steder (en for hvert
  diagram, i to spalter med tekst imellom, over to sider), er hver bit en egen ramme, i
  leserekkefølge.
- Rammen går rundt hele forklaringen: alle symbolene og hele teksten, også linjer som er brutt,
  og overskriften når den står rett over. La det være litt luft på alle sider. Ikke ta med selve
  diagrammet, radnumrene eller vanlig oppskriftstekst.
- En forklaring som står inne i eller tett på et diagram, rammes likevel for seg.
- Er samme forklaring trykt flere ganger (på hver diagramside), ta bare med den første. Er
  kopiene ulike, ta med alle.
- Skriftlige forklaringer av hvordan diagrammet leses («leses nedenfra og opp, fra høyre på
  rettsiden») tas med når de står sammen med symbolene. Står de for seg, legg dem i `note`.
- Ikke symbolforklaring: en vanlig liste over forkortelser som ikke viser symbolene i diagrammet,
  garnlisten, størrelsestabellen og teknikkbeskrivelser. Forklarer en forkortelsesliste bokstaver
  som står i rutene, er den en symbolforklaring.
- Ingenting gjettes. Mangler et symbol i forklaringen, eller står det symboler i diagrammet som
  ikke er forklart noe sted i PDF-en, skriv det i `review` på forklaringen.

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
  "none_reason": null,
  "legends": [
    { "label": "Symbolforklaring", "page": 3, "box": [110, 1060, 640, 1290], "corners": null, "note": null, "review": null }
  ],
  "legends_none_reason": null
}
```

Diagrammene:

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
  uten mønster»). Da er `legends` også tom.

Symbolforklaringen (`legends`), som alltid skal være med, også som tom liste:
- `label`: «Symbolforklaring» for den første biten, så «Symbolforklaring 2», «Symbolforklaring 3»
  osv. i leserekkefølge. Andre navn godtas ikke.
- `page` og `box`: som for diagrammene, men `box` må være nøyaktig. Forklaringen har ikke noe
  rutenett å feste seg til, så rammen lagres slik du skriver den.
- `corners`: som for diagrammene, bare når forklaringen står skjevt (et bokfoto). Ellers `null`.
- `note`: hvilket diagram den gjelder når det er flere forklaringer, med oppskriftens ord. Ellers
  `null`.
- `review`: som for diagrammene.
- `legends_none_reason`: når `legends` er tom, en kort grunn («fargene er bare vist i rutene»,
  «rutene er forklart i den løpende teksten på side 2»). Se på alle sidene først, også dem som
  bare er med som tekst.

## Faste valg

Slik er alle rundene lest, så følg det samme:
- Deler som står side om side i ett rutenett og strikkes som én enhet («strikk diagram A4-A5»),
  er ett diagram med navnet slik oppskriften skriver det («A4-A5»).
- Et diagram tegnet både i farger og i symboler: ta med begge, med «(farger)» og «(symboler)»
  bak navnet.
- Samme diagram tegnet på nytt for en annen størrelse: ta bare med den første tegningen, og legg
  det som er nyttig fra kopien, i `note`.
- Et hefte med flere modeller: legg modellens navn eller nummer i navnet, så hvert navn er unikt.
- Finner ikke snap et blekt, uskarpt eller ujevnt tegnet rutenett, selv med rettet `box`: sett
  `"snap": false` med en `box` målt fra rutelinjene, og sjekk den på kontrollbildet. Det er ikke
  i seg selv en grunn til `review`. Er radene tegnet ulikt høye, slik at de jevne radlinjene
  bommer med mer enn en tredjedels rad, skal det ha `review` som sier hvilke rader og hvor mye.
- En side som er snudd 90 grader: `corners` i diagrammets egen leseretning, `"snap": false`, og
  `review` om at Maria må sjekke at båndet går langs radene.
- Nevner teksten et diagram som ikke står på noen `side-N.png`, lag bilder av de andre sidene fra
  `strikk/diagrammer/pdf/<sha>.pdf` før du slår fast at det mangler. Står det der, si fra med
  sidenummeret, så siden kan legges til.
- Nevner teksten en symbolforklaring på en side uten `side-N.png`, gjør det samme: lag bilde av siden
  og si fra med sidenummeret.
- Mangler diagrammene i PDF-en (en nettutskrift uten bildene): skriv det i `none_reason`, eller i
  `review` når noen av diagrammene finnes.
- Skisser av hvordan ruter sys sammen, størrelsestabeller, målskisser, maskeillustrasjoner og
  symbolforklaringer er ikke diagrammer.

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
   Symbolforklaringene festes ikke til noe. De får `kontroll-forklaring-K.png` med rammen tegnet
   inn i turkis. Se at alle forklaringene er med, med alle symbolene og hele teksten, og at ingen
   løpende oppskriftstekst er innenfor. Skriptet sier hvilke sider av rammen som går gjennom noe: da er
   det som regel et symbol eller en linje som er kuttet, så flytt den siden og kjør snap igjen.
   På et bokfoto eller en farget side kan det være bakgrunnen; da avgjør bildet.
4. Kjør snap igjen etter hver endring i `svar.json`. Lagringen godtar bare et svar som er
   snappet slik det står.

## Hva som er «Trenger deg»

Bare det som er reelt uklart, og som du ikke kan avgjøre fra sidene:
- et diagram delt over to sider
- et diagram som er snudd eller står skjevt, når snap ikke finner det
- radtall som ikke stemmer mellom tekst, radnumre og rutenett, og som du ikke kan avgjøre
- et rutenett du ikke er sikker på er et diagram
- symboler i diagrammet som ikke er forklart i PDF-en, eller en forklaring som ikke kan leses

Ikke for ting du selv kan rette: en `box` som bommer, et radtall du kan telle, et navn som
mangler.
