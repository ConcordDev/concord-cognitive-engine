'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * A status flap. The word shows as split letters; when the value it is given
 * changes after the first paint (which only happens when a server read returns
 * a new status) the letters flip one after another, 30 ms apart. It never flips
 * on its own, on load, or for a hand-typed guess.
 */
export function FlapStatus({ value, bad = false, byHand }: { value: string; bad?: boolean; byHand?: boolean }) {
  const word = value.replace(/_/g, ' ');
  const prev = useRef(value);
  const [flip, setFlip] = useState(false);
  useEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    setFlip(true);
    const t = setTimeout(() => setFlip(false), 240 + 150);
    return () => clearTimeout(t);
  }, [value]);
  return (
    <span className={cn('db-flap', flip && 'db-flap-flip', bad && 'db-flap-bad')}>
      <span className="sr-only">{word}</span>
      <span className="db-flap-word" aria-hidden="true">
        {[...word].map((ch, i) => (
          <span key={i} className="db-flap-letter" style={{ ['--i' as string]: Math.min(i, 7) }}>{ch === ' ' ? '\u00a0' : ch}</span>
        ))}
      </span>
      {byHand ? <span className="db-bytag" title="Someone typed this status; nothing has confirmed it">by hand</span> : null}
    </span>
  );
}

export default FlapStatus;
