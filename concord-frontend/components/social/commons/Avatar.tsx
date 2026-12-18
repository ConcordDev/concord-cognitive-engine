'use client';

/**
 * Avatar — a person's initial on a gradient picked from their name, so the same person
 * always looks the same. `ring` draws the story ring around it. No fake photos: a real
 * image is used only when a real URL is given.
 */
import { cn } from '@/lib/utils';

const HUES: Array<[string, string]> = [
  ['#f2a93b', '#e5604d'], ['#7c9cff', '#b07cff'], ['#3ed6b0', '#3b8cff'], ['#ff8fb1', '#ffb86b'],
  ['#9be15d', '#00c6a2'], ['#6ae3ff', '#7c6bff'],
];

function hue(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length];
}

export function Avatar({ name, seed, src, size = 44, ring = false, className }: {
  name: string; seed?: string; src?: string | null; size?: number; ring?: boolean; className?: string;
}) {
  const [a, b] = hue(seed || name);
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <span
      aria-hidden="true"
      className={cn('cm-avatar', ring && 'cm-avatar-ring', className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42), background: `linear-gradient(135deg, ${a}, ${b})` }}
    >
      {src ? <img src={src} alt="" width={size} height={size} /> : initial}
    </span>
  );
}
