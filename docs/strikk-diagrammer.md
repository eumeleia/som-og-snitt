# Finne diagrammene og symbolforklaringene i strikkeoppskrifter

Fast instruks for Claude Code når Maria ber om å «finne diagrammene» eller «finne
symbolforklaringene», og steg 6b når hun ber om å lese inn nye oppskrifter. Claude Code finner
diagrammene og symbolforklaringene i oppskriftenes PDF-er og markerer dem som rammer i
`strikk_chart` (`kind` er `chart` eller `legend`), slik Maria gjør det selv under Diagrammer i et
prosjekt. Symbolforklaringen vises over diagrammet med «Symboler». Claude-API-et og
`ANTHROPIC_API_KEY` brukes ikke, verken i appen eller her.

Maria går ikke gjennom rammene selv. Bare det som er reelt uklart, lagres med en grunn
(`review`) og vises som «Trenger deg» i Diagrammer.

## Regler

- Rammer Maria har laget selv (`source = 'manual'`), røres aldri. Har oppskriften egne rammer
  for samme PDF-versjon (`pdf_sha256`), hoppes den over. Dette gjelder diagrammer og
  symbolforklaringer hver for seg: har hun markert bare diagrammene selv, leses forklaringen
  likevel, og omvendt.
- Rammer fra Claude Code (`source = 'claude'`) for en eldre versjon av PDF-en erstattes. En
  ny ramme med samme navn beholder id-en til den gamle, så koblingene fra prosjektene virker
  videre.
- Bare `strikk_chart` skrives. Uttrekk og andre tabeller endres ikke. Alle oppskrifter tas
  med, også de godkjente.
- Når Maria lagrer en ramme i appen, blir den hennes (`source = 'manual'`, `review = null`).
- PDF-en hentes fra Disk med det kortvarige tokenet appen deler ut (`/api/strikk/token`), så
  sjekksummen er den samme som appen ser.

## Forutsetninger

- `.env.local` med `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` og
  `SUPABASE_SERVICE_ROLE_KEY`.
- Migrering 040 er kjørt (`strikk_chart`).
- Migrering 042 er kjørt (`source`, `review`, `note`). Uten den lagrer `save` ingenting.
- Migrering 043 er kjørt (`kind`). Uten den lagrer `save` ingenting.
- Appen som ligger ute, har støtte for symbolforklaring («Symboler» i diagramvisningen). En eldre
  versjon viser forklaringene som vanlige diagrammer med én rad. Er den ikke ute ennå, vent med
  `save` og si fra til Maria.
- Migrering 041 (skrå hjørner) er valgfri. Uten den lagres skjeve diagrammer rette, med
  «Trenger deg».

Alle kommandoene kjøres som
`node --no-warnings --env-file=.env.local scripts/strikk/charts.mjs <kommando>`.

## Fremgang

1. **Fullfør en avbrutt runde.** Finnes det mapper under `strikk/diagrammer/runde-*` eller
   `forklaring-*` med `svar.json` uten `lagret.json`, kjør `snap` og `save` på runden først (steg
   5).
2. **`scan`** går gjennom alle oppskriftene. Oppskrifter som er skannet for samme PDF-versjon,
   eller som har rammer for den, hoppes over. For resten finner kandidatsjekken (`pageHasGrid` i
   `src/app/strikk/_lib/chart-grid.ts`) sidene med et rutenett, og sider der teksten nevner et
   diagram eller en symbolforklaring tas også med. Resultatet står i
   `strikk/diagrammer/skann.json`, og PDF-ene lagres i `strikk/diagrammer/pdf/`. Skriptet skriver
   ut hvor mange oppskrifter og sider som er kandidater.
3. **`prepare`** lager neste runde på 20 i `strikk/diagrammer/runde-N/`, med `INSTRUKS.md`
   (fra `scripts/strikk/chart-reading.md`) og, per oppskrift, `meta.json`, `tekst.txt` (alle
   sider) og `side-N.png` av kandidatsidene (1400 piksler på den lengste siden).
4. **Les** med underagenter, for eksempel fire med fem oppskrifter hver. Hver agent følger
   `INSTRUKS.md`: skriver `svar.json` med både diagrammene og symbolforklaringen, kjører `snap
   runde-N <id>`, ser på kontrollbildene, retter det som ikke treffer og kjører snap igjen. Det
   som fortsatt er uklart, får `review` med grunnen.
5. **Sjekk og lagre:**
   ```
   node --no-warnings --env-file=.env.local scripts/strikk/charts.mjs save runde-N --dry-run
   node --no-warnings --env-file=.env.local scripts/strikk/charts.mjs save runde-N
   ```
   Svar som ikke følger skjemaet, eller som ikke er snappet slik de står, lagres ikke. Rett
   dem og kjør på nytt. Se over rammene med «Trenger deg» i utskriften: står det noe der som
   kan avgjøres fra sidene, rett det i stedet.
6. **Gjenta** 3–5 til `prepare` sier at det ikke er noe igjen.
7. **Bare symbolforklaringen.** Ber Maria om å «finne symbolforklaringene», kjøres neste
   forklaringsrunde herfra. Oppskrifter med diagrammer for PDF-versjonen, men ingen forklaring for
   den (lest inn før symbolforklaring fantes, eller der Maria har markert diagrammene selv), tas i
   egne runder. Oppskrifter der Maria har markert en forklaring selv, hoppes over.
   - `scan --legends` finner dem og sidene som får bilde: sidene med diagrammer, sidene skannet
     fant, og sidene der teksten nevner en forklaring (symbolforklaring, tegnforklaring,
     forklaring, symboler, key, legend). Skriptet skriver ut hvor mange oppskrifter og sider det
     gjelder og hvor mange runder det blir. Statusen står i `legend_status` i `skann.json`, så
     diagramrundene telles ikke feil.
   - `prepare --legends` lager neste runde på 20 i `strikk/diagrammer/forklaring-N/`. Les, `snap`
     og `save` som i steg 4–5, med `forklaring-N` i stedet for `runde-N`. Agentene leser bare
     forklaringene; svaret har ikke `charts`, og `save` nekter å endre noe annet enn Claude Codes
     egne forklaringer.
   - Gjenta `prepare --legends` til det ikke er noe igjen. Hver PDF-versjon leses bare én gang.
8. **Avslutt** med tallene fra `status`: oppskrifter skannet, med diagram, uten diagram, med og
   uten symbolforklaring, med «Trenger deg» og med rammer fra en eldre PDF, og hvor mange som traff
   ved første snap.

Blir arbeidet stoppet, starter neste økt på steg 1. Oppskrifter i en runde velges ikke igjen.

`strikk/diagrammer/` er i `.gitignore` og skal ikke committes.
