/**
 * matterContext — the one open matter and one data version for every Chambers
 * room (Legal dossier step 5). Invisible plumbing: no UI, no styling.
 *
 *  - The open matter lives in the URL (`?matter=`), so a link, a refresh and a
 *    room switch all keep it. Matters sets it, Time & Trust, Docket and
 *    Contracts read it.
 *  - `bumpLegalData()` is called after anything that changes what other rooms
 *    show (an invoice, a payment, a time entry). Panels that list that data
 *    include `useLegalDataVersion()` in their refresh effect, so a generated
 *    invoice moves the time from unbilled to billed everywhere without a reload.
 */
import { useSyncExternalStore } from 'react';

type State = { matterId: string; version: number };
let state: State = { matterId: readUrl(), version: 0 };
const listeners = new Set<() => void>();

function readUrl(): string {
  try {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('matter') || '';
  } catch {
    return '';
  }
}

function emit() { listeners.forEach((l) => l()); }

function writeUrl(id: string) {
  try {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('matter', id); else url.searchParams.delete('matter');
    window.history.replaceState(window.history.state, '', url.toString());
  } catch { /* URL sync is best effort */ }
}

export function getOpenMatterId(): string { return state.matterId; }

export function setOpenMatter(id: string | null | undefined) {
  const next = id || '';
  if (next === state.matterId) return;
  state = { ...state, matterId: next };
  writeUrl(next);
  emit();
}

export function bumpLegalData() {
  state = { ...state, version: state.version + 1 };
  emit();
}

function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function useOpenMatter(): string {
  return useSyncExternalStore(subscribe, () => state.matterId, () => '');
}

export function useLegalDataVersion(): number {
  return useSyncExternalStore(subscribe, () => state.version, () => 0);
}

/** Test helper: reset module state. */
export function __resetMatterContext() { state = { matterId: readUrl(), version: 0 }; emit(); }
