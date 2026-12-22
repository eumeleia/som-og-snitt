@AGENTS.md

## Mønstermodul

Kildefiler ligger i `src/lib/monster/`:
- `maal.ts` — 35 kroppsmål med norsk/engelsk term, instruksjon og bokstavreferanse til måldiagrammet
- `plagg.ts` — 33 blokker med målkrav, stofftype og `status`
- `stoerrelser.ts` — 41 standardstørrelser (baby 56–92, jenter 98–164, gutter 98–170, dame 6–24)
- `generator.ts` — geometri, sømmonn, SVG-rendering og nedlasting
- `bukseblokk.ts` — flat bukseblokk i ett stykke, barn 80–170 cm

Måldiagrammet (Aldrich) ligger i `public/monster/Body_measurement_method.png`.

**`status`-feltet på en blokk:**
- `verifisert` — kodet og kryssjekket mot bokas tekst og diagram. Kun disse er valgbare.
- `kodet` — kodet, men ikke sjekket.
- `katalogisert` — målkrav kjent, konstruksjon ikke skrevet.

**Regel:** Nye konstruksjoner skrives aldri uten verifisering mot Aldrichs bok. OCR-en i
bøkene er upålitelig — brøker som ½ og ¼ leses ofte feil. Gjett aldri på en formel.

## Oppskrifter Claude lager eller finjusterer

A4: forside, info om garn og størrelser (og teknikker) på egen side i én spalte, og selve
oppskriften i to spalter fra ny side. Følg `docs/oppskrift-oppsett.md` (bygges med
`scripts/recipes/two_column.py`, tekst ord for ord, tabeller og diagrammer hele).

## Strikk: lese inn oppskrifter

Ber Maria om å «lese inn nye strikkeoppskrifter» eller «oppdatere oppskriftene», følg
`docs/strikk-innlesing.md`, også stegene for garnkatalogen og for diagrammer og
symbolforklaringer. Uttrekket gjøres lokalt av Claude Code; Claude-API-et brukes ikke i Strikk.

## Strikk: finne diagrammene og symbolforklaringene

Ber Maria om å «finne diagrammene» eller «finne symbolforklaringene», følg
`docs/strikk-diagrammer.md`. Rammer hun har laget selv, røres aldri. Ingen Claude-API.

## Strikk: registrere garnlageret

Ber Maria om å «registrere garnlageret» eller legger nye bilder i `strikk/garnbilder/`, følg
`docs/garnlager-registrering.md`. Samme regel: ingen Claude-API, ingen gjetting.
