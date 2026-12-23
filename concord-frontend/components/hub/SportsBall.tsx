'use client';

import { useEffect, useState } from 'react';
import styles from './CosmicHub.module.css';

const CLOSED = '/orrery/sports.webp';
const OPEN = '/orrery/sports-open.webp';
const MOVING = ['/orrery/sports-opening.avif', '/orrery/sports-loop.avif'];
/** The opening plays once and stops on the loop's first frame. */
const OPENING_MS = 4500;

const calm = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
  document.documentElement.dataset.reducedMotion === 'true' ||
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

/** A picture under an address of its own, so its animation starts from the first frame. */
async function fresh(path: string, signal: AbortSignal) {
  const reply = await fetch(path, { signal });
  if (!reply.ok) throw new Error(`${path}: ${reply.status}`);
  return URL.createObjectURL(await reply.blob());
}

/**
 * The Sports sculpture: a basketball that opens onto a floodlit stadium when it
 * is brought to the centre. The animation is only downloaded then. People who
 * asked for less motion or less data get a still picture of it open, and so does
 * a browser that can't play it.
 */
export function SportsBall({ centred }: { centred: boolean }) {
  const [picture, setPicture] = useState<string>();
  useEffect(() => {
    if (!centred) return;
    const stop = new AbortController();
    const made: string[] = [];
    let timer: ReturnType<typeof setTimeout>;
    const show = (path: string) => { if (!stop.signal.aborted) setPicture(path); };
    const play = async () => {
      if (calm()) return show(OPEN);
      try {
        const [opening, loop] = await Promise.all(MOVING.map(async (path) => {
          const url = await fresh(path, stop.signal);
          if (stop.signal.aborted) URL.revokeObjectURL(url);
          else made.push(url);
          return url;
        }));
        if (stop.signal.aborted) return;
        show(opening);
        timer = setTimeout(() => setPicture((now) => (now === opening ? loop : now)), OPENING_MS);
      } catch {
        show(OPEN);
      }
    };
    void play();
    return () => {
      stop.abort();
      clearTimeout(timer);
      setPicture(undefined);
      made.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [centred]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={styles.sculpture} alt="" draggable={false} src={(centred && picture) || CLOSED}
      onError={() => { if (picture && picture !== OPEN) setPicture(OPEN); }} />
  );
}
