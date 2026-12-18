// Global activity mode, the parts with no browser or React dependency, so the root
// layout (a Server Component) can import modeBootScript. See mode.ts for the rest.

export type Mode = 'strikk' | 'sy'
export const MODES: readonly Mode[] = ['strikk', 'sy']
export const MODE_STORAGE_KEY = 'mode'
export const DEFAULT_MODE: Mode = 'strikk'

// Pages that belong to one mode. Everything else (Hjem, Innstillinger, the admin tools) is
// shared and keeps whatever mode is active. Teknikker has one page per mode.
const MODE_PREFIXES: Record<Mode, readonly string[]> = {
  strikk: ['/strikk'],
  sy: ['/dashboard/recipes', '/dashboard/projects', '/dashboard/inventory', '/dashboard/embroidery', '/dashboard/oppskrifter', '/dashboard/techniques'],
}

export function isMode(v: unknown): v is Mode {
  return v === 'strikk' || v === 'sy'
}

export function pathMode(pathname: string): Mode | null {
  for (const mode of MODES) {
    if (MODE_PREFIXES[mode].some(p => pathname === p || pathname.startsWith(p + '/'))) return mode
  }
  return null
}

// Runs inline in <head> before the body is painted. Built from the same prefixes as
// pathMode so the two cannot drift apart.
export function modeBootScript(): string {
  return `(function(){try{var p=location.pathname,P=${JSON.stringify(MODE_PREFIXES)},m=null;` +
    `for(var k in P){for(var i=0;i<P[k].length;i++){var x=P[k][i];if(p===x||p.indexOf(x+'/')===0){m=k}}}` +
    `if(!m){var s=null;try{s=localStorage.getItem(${JSON.stringify(MODE_STORAGE_KEY)})}catch(e){}` +
    `m=(s==='strikk'||s==='sy')?s:${JSON.stringify(DEFAULT_MODE)}}` +
    `document.documentElement.setAttribute('data-mode',m)}catch(e){}})()`
}
