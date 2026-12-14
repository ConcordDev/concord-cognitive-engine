'use client';

/**
 * Remembered choice: load the 3D world without asking first.
 *
 * The Unity player is a large download (hundreds of MB on a first visit), so
 * the World lens asks before starting it unless the visitor ticked "load
 * automatically next time". Read with useSyncExternalStore so the server
 * render (no storage) and the first client render agree; changes in another
 * tab arrive through the `storage` event.
 */
import { useSyncExternalStore } from 'react';
import { safeGetItem, safeSetItem } from '@/lib/safe-storage';

export const WORLD_AUTOLOAD_KEY = 'concord_world_autoload';
const CHANGE_EVENT = 'concord:world-autoload-change';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const read = () => safeGetItem(localStorage, WORLD_AUTOLOAD_KEY) === '1';

export function useWorldAutoload(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function setWorldAutoload(on: boolean): void {
  safeSetItem(localStorage, WORLD_AUTOLOAD_KEY, on ? '1' : '0');
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
