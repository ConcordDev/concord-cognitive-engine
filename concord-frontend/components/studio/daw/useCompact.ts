'use client';

import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 639px)';
const media = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

function subscribe(on: () => void) {
  const m = media();
  m?.addEventListener?.('change', on);
  return () => m?.removeEventListener?.('change', on);
}

/** True on a phone-width screen, where the editor shows one pane at a time. */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, () => !!media()?.matches, () => false);
}
