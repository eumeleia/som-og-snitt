// Bygger garnskillen for Claude-chatten (claude.ai og mobil): samme oppslag som
// scripts/strikk/garn.mjs, pakket til én fil med Supabase-klienten, og en SKILL.md uten lagring.
//   node --no-warnings --env-file=.env.local scripts/strikk/build-garn-chat.mjs
// → strikk/garn/chat-skill/garn.zip, som Maria laster opp som skill i Claude.
// Bygg på nytt når garnreglene i appen endres, ellers svarer chatten etter de gamle.
// Bare anon-nøkkelen bakes inn (den samme som appen sender til nettleseren): skillen kan lese,
// ikke skrive.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { execFileSync } from 'child_process'
import { join, resolve } from 'path'
import { build } from 'rolldown'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!url || !anonKey) throw new Error('Mangler NEXT_PUBLIC_SUPABASE_URL eller NEXT_PUBLIC_SUPABASE_ANON_KEY (kjør med --env-file=.env.local)')

const OUT = resolve('strikk/garn/chat-skill')
const SKILL = join(OUT, 'garn')
rmSync(OUT, { recursive: true, force: true })
mkdirSync(join(SKILL, 'scripts'), { recursive: true })

const entry = join(OUT, 'entry.mjs')
writeFileSync(entry, `import { main } from ${JSON.stringify(resolve('scripts/strikk/garn-cli.mjs'))}
await main(process.argv.slice(2), ${JSON.stringify({ url, anonKey })})
`)
await build({
  input: entry,
  platform: 'node',
  write: true,
  output: { file: join(SKILL, 'scripts', 'garn.mjs'), format: 'esm', codeSplitting: false },
  logLevel: 'warn',
})
rmSync(entry)

// The chat SKILL.md: the local one without saving, and with the script's place in the skill.
const local = readFileSync('.claude/skills/garn/SKILL.md', 'utf8')
const cut = (text, from, to) => {
  const a = text.indexOf(from), b = to ? text.indexOf(to, a + from.length) : text.length
  if (a < 0 || b < 0) throw new Error(`Fant ikke «${from}» i SKILL.md; oppdater build-garn-chat.mjs`)
  return text.slice(0, a) + text.slice(b)
}
// Both are the last sections of the local file; each is cut to the end.
let chat = cut(local, '## Lagre', null)
chat = cut(chat, '## Garn som ikke er i katalogen', null)
const host = new URL(url).host
const COMMAND = /Alle kommandoene kjøres fra `som-og-snitt`:\n\n```\nnode[^\n]*\n```/
if (!COMMAND.test(chat)) throw new Error('Fant ikke kommandoblokka i SKILL.md; oppdater build-garn-chat.mjs')
// NODE_USE_ENV_PROXY: Node's fetch then goes through the proxy of Claude's code execution
// (tested by Maria in claude.ai 2026-12-02). The allowed domain is set per account.
chat = chat
  .replace(COMMAND,
    'Alle kommandoene kjøres med skriptet i denne skillens mappe:\n\n```\nNODE_USE_ENV_PROXY=1 node <skillmappa>/scripts/garn.mjs <kommando>\n```\n\n' +
    `Skriptet leser fra Supabase (${host}) og trenger nettilgang dit. Feiler det med en\n` +
    `nettverksfeil (f.eks. 403 fra proxyen), si det til Maria kort, og ikke svar fra hukommelsen:\n` +
    `- Privat konto: claude.ai › Settings › Capabilities › Create and edit files › Allowed websites:\n` +
    `  legg til \`${host}\`.\n` +
    `- Bedriftskonto (Team/Enterprise): en eier av organisasjonen legger det til under Organization\n` +
    `  settings › Capabilities (nettverkstilgang: pakkebehandlere pluss egne domener).\n` +
    `- Endringen slo inn med en gang i en chat som var i gang da det ble testet (2. desember 2026). Kjør oppslaget på nytt, og start en ny chat bare hvis det fortsatt feiler.`)
  .trimEnd() + `

## Garn som ikke er i katalogen

Slå opp garnet på nett (produsenten først), svar med de tallene og si tydelig at garnet ikke
er i katalogen, så svaret er regnet for hånd. Denne versjonen kan bare lese: vil Maria ha
garnet eller en kombinasjon inn i katalogen, gjøres det med garnskillen i Claude Code i
mappa som-og-snitt.
`
writeFileSync(join(SKILL, 'SKILL.md'), chat)

execFileSync('zip', ['-qr', 'garn.zip', 'garn'], { cwd: OUT })
console.log(`Ferdig: ${join(OUT, 'garn.zip')}`)
