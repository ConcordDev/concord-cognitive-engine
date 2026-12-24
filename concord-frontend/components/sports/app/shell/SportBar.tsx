'use client';

/** Every sport, on every sports page. */

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { SPORT_INFO } from '../sports/leagues';
import { SportIcon } from './SportIcon';

/** On a phone a bar can be wider than the screen, so bring where you are into view. */
function useCurrentInView(current: string) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current, on = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [current]);
  return nav;
}

export function SportBar({ current }: { current: string }) {
  const nav = useCurrentInView(current);
  return (
    <nav ref={nav} aria-label="Sports" className="sb-bar">
      <Link href="/lenses/sports" aria-current={current === 'home' ? 'page' : undefined}><SportIcon sport="home" size={18} />Home</Link>
      {SPORT_INFO.map((s) => <Link key={s.id} href={`/lenses/sports/${s.id}`} aria-current={current === s.id ? 'page' : undefined}><SportIcon sport={s.id} size={18} />{s.name}</Link>)}
    </nav>
  );
}

export function SectionBar({ label, items }: { label: string; items: { id: string; label: string; href: string; on: boolean }[] }) {
  const nav = useCurrentInView(items.find((i) => i.on)?.id || '');
  if (items.length < 2) return null;
  return (
    <nav ref={nav} aria-label={label} className="sb-sections">
      {items.map((i) => <Link key={i.id} href={i.href} scroll={false} aria-current={i.on ? 'page' : undefined}>{i.label}</Link>)}
    </nav>
  );
}
