'use client';

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * The browser's id for this step in the history; Back returns to an id already seen.
 * Listening for `popstate` is too late, because the router redraws before it fires.
 * A browser without this just opens every page at its top.
 */
const step = () => (window as { navigation?: { currentEntry?: { key: string } | null } }).navigation?.currentEntry?.key;

/**
 * A new page opens at its top; Back returns to where you were on the last one.
 * A team's tabs count as one page, so switching between them doesn't move you.
 */
export function useKeptPlace(box: RefObject<HTMLElement | null>, pathname: string) {
  const place = pathname.replace(/\/(roster|stats|schedule)$/, '');
  const now = useRef<string | null>(null), tops = useRef(new Map<string, number>()), seen = useRef(new Set<string>());

  useEffect(() => {
    const el = box.current;
    const onScroll = () => { if (now.current) tops.current.set(now.current, el!.scrollTop); };
    el?.addEventListener('scroll', onScroll, { passive: true });
    return () => el?.removeEventListener('scroll', onScroll);
  }, [box]);

  useLayoutEffect(() => {
    const el = box.current, id = step(), returning = !!id && seen.current.has(id);
    if (id) seen.current.add(id);
    if (now.current === place) return;
    const first = now.current === null;
    now.current = place;
    if (el && !first) el.scrollTop = returning ? tops.current.get(place) ?? 0 : 0;
  }, [box, pathname, place]);
}
