'use client';
/**
 * The public feeds start empty, not on a California example. Whatever ZIP or
 * state a person types is kept on this device, so the three air cards and the
 * Superfund search open on their own place next time.
 */
import { useCallback, useEffect, useState } from 'react';

const KEY = 'earth-feeds-place';
const EVENT = 'earth-feeds-place';

export interface FeedsPlace { zip: string; state: string }
const EMPTY: FeedsPlace = { zip: '', state: '' };

export function readFeedsPlace(): FeedsPlace {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<FeedsPlace> | null;
    return {
      zip: typeof raw?.zip === 'string' && /^\d{5}$/.test(raw.zip) ? raw.zip : '',
      state: typeof raw?.state === 'string' && /^[A-Z]{2}$/.test(raw.state) ? raw.state : '',
    };
  } catch { return EMPTY; }
}

/** Keeps one part of the place. Only a complete ZIP or state is saved. */
export function useFeedsPlace(part: keyof FeedsPlace): [string, (value: string) => void] {
  const [value, setValue] = useState('');
  useEffect(() => {
    setValue(readFeedsPlace()[part]);
    const sync = () => setValue(readFeedsPlace()[part]);
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [part]);
  const update = useCallback((next: string) => {
    setValue(next);
    const complete = part === 'zip' ? /^\d{5}$/.test(next) : /^[A-Z]{2}$/.test(next);
    if (!complete) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...readFeedsPlace(), [part]: next }));
      window.dispatchEvent(new Event(EVENT));
    } catch { /* private window: it just isn't remembered */ }
  }, [part]);
  return [value, update];
}
