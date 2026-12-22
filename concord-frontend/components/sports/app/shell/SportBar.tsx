'use client';

/** Every sport, on every sports page. */

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { SPORT_INFO } from '../sports/leagues';

export function SportBar({ current }: { current: string }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current, on = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [current]);
  return (
    <nav ref={nav} aria-label="Sports" className="sb-bar">
      <Link href="/lenses/sports" aria-current={current === 'home' ? 'page' : undefined}>Home</Link>
      {SPORT_INFO.map((s) => <Link key={s.id} href={`/lenses/sports/${s.id}`} aria-current={current === s.id ? 'page' : undefined}>{s.name}</Link>)}
    </nav>
  );
}

export function SectionBar({ label, items }: { label: string; items: { id: string; label: string; href: string; on: boolean }[] }) {
  if (items.length < 2) return null;
  return (
    <nav aria-label={label} className="sb-sections">
      {items.map((i) => <Link key={i.id} href={i.href} scroll={false} aria-current={i.on ? 'page' : undefined}>{i.label}</Link>)}
    </nav>
  );
}
