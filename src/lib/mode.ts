import { useSyncExternalStore } from 'react'
import { supabase } from '@/lib/supabase'

// Global activity mode: steers the side menu, the tabs, Hjem and the bottom bar.
// html[data-mode] is the source of truth on the client. It is set before first paint
// by the script from modeBootScript() in the root layout, so mode-specific markup is
// rendered for both modes and hidden with CSS (globals.css) — no flash, no hydration
// mismatch. Stored in localStorage on this device and in the user's user_metadata in
// Supabase so it follows the user between devices.

import { DEFAULT_MODE, MODE_STORAGE_KEY, isMode, pathMode, type Mode } from './mode-core'

export * from './mode-core'
const MODE_EVENT = 'mode-changed'

export function currentMode(): Mode {
  if (typeof document === 'undefined') return DEFAULT_MODE
  const m = document.documentElement.dataset.mode
  return isMode(m) ? m : DEFAULT_MODE
}

// Set by the user (toggle) since the page loaded: a value read from Supabase afterwards
// is older and must not overwrite it.
let chosenThisLoad = false
export function modeChosenThisLoad(): boolean { return chosenThisLoad }

// Applies a mode on this device only (attribute, localStorage, listeners).
export function applyMode(mode: Mode): void {
  if (currentMode() !== mode) {
    document.documentElement.dataset.mode = mode
    window.dispatchEvent(new Event(MODE_EVENT))
  }
  try { localStorage.setItem(MODE_STORAGE_KEY, mode) } catch { /* not remembered here */ }
}

// Applies a mode and stores it on the user. Without a network the write fails quietly;
// localStorage still holds it on this device.
export function setMode(mode: Mode, opts: { byUser?: boolean } = {}): void {
  if (opts.byUser) chosenThisLoad = true
  const changed = currentMode() !== mode
  applyMode(mode)
  if (changed || opts.byUser) {
    void supabase.auth.updateUser({ data: { mode } }).catch(() => undefined)
  }
}

// After the user is read: the mode stored on the user wins, unless this page belongs to a
// mode or the user already chose one since the page loaded. Nothing stored yet: store ours.
export function syncModeFromUser(remote: Mode | null): void {
  if (remote === null) {
    void supabase.auth.updateUser({ data: { mode: currentMode() } }).catch(() => undefined)
    return
  }
  if (chosenThisLoad) return
  // A page of one mode was opened directly (boot script): that is the latest choice.
  const here = pathMode(window.location.pathname)
  if (here) {
    if (here !== remote) void supabase.auth.updateUser({ data: { mode: here } }).catch(() => undefined)
    return
  }
  applyMode(remote)
}

function subscribe(cb: () => void): () => void {
  window.addEventListener(MODE_EVENT, cb)
  return () => window.removeEventListener(MODE_EVENT, cb)
}

// For logic that cannot be done in CSS. During hydration it returns the default, so
// markup that must be right on first paint uses data-mode-only instead.
export function useMode(): Mode {
  return useSyncExternalStore(subscribe, currentMode, () => DEFAULT_MODE)
}
