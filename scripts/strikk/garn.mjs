// Garnoppslag for garnskillen (.claude/skills/garn): garnbytte og «hva kan jeg strikke», med
// de samme funksjonene som Garnlager › Alternativ, så svarene blir like appens.
//   node --no-warnings --env-file=.env.local scripts/strikk/garn.mjs <command>
//
//   garn <søk>                           katalogtreff med fakta, plast og antall på lager
//   oppskrift <søk>                      oppskriftens strikkefasthet, garn per farge, mengder per
//                                        størrelse og oppskriftens egne alternativer
//   alternativer --garn <x> [--garn2 <y>] [--fasthet N]
//   alternativer --oppskrift <x> [--farge N] [--str <størrelse>]
//                                        garn som kan erstatte et garn, et par eller en farge i en
//                                        oppskrift, med uttrykk (vekt, glorie, glans, fall) og, med
//                                        --str, antall nøster
//   oppskrifter --garn <x> [--garn2 <y>] [--fasthet N] | --fasthet N
//                                        oppskrifter garnet, paret eller strikkefastheten passer til,
//                                        med uttrykket mot garnet det erstatter
//   sammenlign --garn <x> [--garn2 <y>] --mot <z> [--mot2 <w>]
//                                        hva et bytte gjør med stoffet
//
// <x> er en katalog-id (eller starten av den) eller ord fra merke og navn; flere treff gir en
// liste å velge fra. Leser bare, med anon-nøkkelen. Lagring går gjennom yarns.mjs og combos.mjs.
import { createJiti } from 'jiti'

// jiti because the app's modules import each other without file extensions, which Node's
// own TypeScript support does not resolve.
const { main } = await createJiti(import.meta.url).import('./garn-cli.mjs')
await main(process.argv.slice(2), { url: process.env.NEXT_PUBLIC_SUPABASE_URL, anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY })
