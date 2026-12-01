'use client';

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';

/**
 * useEdgeFade — the fleet's scroll cue for a horizontally scrolling strip
 * (the form NorthStarFrame's tab nav established for the mobile tab-strip
 * genus, FIX-courtship-004 · FIX-fork-008 · FIX-deities-007): while more
 * content sits off-screen to the right, the strip's right edge fades out
 * (a 28px mask gradient); at the end of the scroll the fade lifts. Pair
 * with the `no-scrollbar` class so the native bar doesn't double as a
 * second, platform-dependent cue.
 *
 *   const fade = useEdgeFade<HTMLNavElement>();
 *   <nav ref={fade.ref} style={fade.style} className="no-scrollbar overflow-x-auto …">
 *
 * Recomputes on mount, on scroll, and on window resize.
 */
export function useEdgeFade<T extends HTMLElement = HTMLElement>(): {
  ref: RefObject<T | null>;
  style: CSSProperties | undefined;
  fadeRight: boolean;
} {
  const ref = useRef<T | null>(null);
  const [fadeRight, setFadeRight] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setFadeRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const style: CSSProperties | undefined = fadeRight
    ? {
        maskImage: 'linear-gradient(to right, black calc(100% - 28px), transparent)',
        WebkitMaskImage: 'linear-gradient(to right, black calc(100% - 28px), transparent)',
      }
    : undefined;

  return { ref, style, fadeRight };
}

export default useEdgeFade;
