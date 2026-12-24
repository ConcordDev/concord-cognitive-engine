'use client';

import { useCallback, useState } from 'react';

const KEY = 'concord-studio-stars';

function read(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown;
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}

/** Sounds starred on this device. */
export function useStars(): { starred: ReadonlySet<string>; toggle: (key: string) => void } {
  const [starred, setStarred] = useState<Set<string>>(read);
  const toggle = useCallback((key: string) => {
    setStarred((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      try { localStorage.setItem(KEY, JSON.stringify([...next])); } catch { /* private mode: stars last until the tab closes */ }
      return next;
    });
  }, []);
  return { starred, toggle };
}
