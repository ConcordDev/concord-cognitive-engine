'use client';

/**
 * NumberPlate — one hand-hung number. When a refresh brings a different number
 * the new plate drops onto its hook. Nothing moves on first load, and an empty
 * hook stays empty: a missing score is never drawn as 0.
 */

import { useEffect, useRef, useState } from 'react';

export function NumberPlate({ value, size = 'sm', win = false }: { value: number | null; size?: 'sm' | 'lg' | 'xl'; win?: boolean }) {
  const shown = useRef(value);
  const [drops, setDrops] = useState(0);
  useEffect(() => {
    if (shown.current === value) return;
    shown.current = value;
    if (value != null) setDrops((n) => n + 1);
  }, [value]);
  if (value == null) return <span className={`sb-hook sb-${size}`} aria-hidden />;
  return (
    <span key={drops} className={`sb-plate sb-${size}${win ? ' sb-win' : ''}${value === 0 ? ' sb-nil' : ''}${drops ? ' sb-drop' : ''}`} data-drops={drops}>{value}</span>
  );
}
