'use client';

/**
 * The rail — Concord's desktop left bar (Crystal Lattice,
 * docs/FRONT_DOOR_HARNESS_CONKAY_PLAN.md §2a).
 *
 * A 64 px glass column. The gem at the top goes Home. Six anchors: Home and
 * Chat go straight there; Create, Build, Work and Library each open a
 * flyout of lens tiles, each in its lens's own colour. Below them, up to
 * three lenses you opened recently (this browser only), each as its own
 * artwork mark. "All" opens the Hub. Search, notifications and the account live in the lens bar
 * (Topbar.tsx), so the rail is navigation only.
 *
 * Desktop only (lg+). Phones keep the drawer in Sidebar.tsx.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Compass } from 'lucide-react';
import { cn } from '@/lib/utils';
import { activeAnchor, RAIL_ANCHORS, type RailAnchor } from '@/lib/shell/rail-anchors';
import { lensIdFromPath, recordLensVisit, useRecentLenses } from '@/lib/recent-lenses';
import { getLensById } from '@/lib/lens-registry';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';

const CAPTION = 'font-mono text-[10px] uppercase tracking-[0.22em]';

function Flyout({ anchor, id, onClose, pathname }: {
  anchor: RailAnchor; id: string; onClose: () => void; pathname: string;
}) {
  return (
    <div
      id={id}
      role="group"
      aria-label={anchor.label}
      data-testid={`rail-flyout-${anchor.id}`}
      className="absolute left-full top-0 ml-2 w-[22rem] rounded-xl border border-white/[0.08] bg-[rgba(16,12,36,0.94)] p-3 shadow-[0_24px_64px_-24px_rgba(0,0,0,0.9)] backdrop-blur-xl"
    >
      {/* The facet highlight: one 1 px edge of the gem's ramp. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent via-violet-300/50 to-transparent" />
      <p className={cn(CAPTION, 'px-1 pb-2 text-violet-200/70')}>{anchor.label}</p>
      <ul className="grid grid-cols-2 gap-1.5">
        {anchor.tiles!.map((t) => {
          const Icon = t.icon;
          const here = pathname === t.href || pathname.startsWith(`${t.href}/`);
          return (
            <li key={t.id}>
              <Link
                href={t.href}
                onClick={onClose}
                aria-current={here ? 'page' : undefined}
                data-testid={`rail-tile-${t.id}`}
                style={{ ['--tile' as string]: t.color, borderColor: here ? `color-mix(in srgb, ${t.color} 45%, transparent)` : undefined }}
                className={cn(
                  'group flex h-full items-start gap-2.5 rounded-lg border p-2 transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tile)]',
                  here ? 'bg-white/[0.06]' : 'border-transparent hover:border-white/[0.08] hover:bg-white/[0.04]',
                )}
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md"
                  style={{ background: `color-mix(in srgb, ${t.color} 18%, transparent)`, color: t.color }}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-stone-100">{t.name}</span>
                  <span className="block text-[11px] leading-snug text-stone-400">{t.blurb}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <Link
        href="/hub"
        onClick={onClose}
        className={cn(CAPTION, 'mt-2 flex items-center justify-end gap-1 rounded px-1 py-1 text-teal-200/80 hover:text-teal-100')}
      >
        Browse all lenses →
      </Link>
    </div>
  );
}

export function Rail() {
  const pathname = usePathname() ?? '/';
  const [open, setOpen] = useState<RailAnchor['id'] | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const baseId = useId();
  const current = activeAnchor(pathname);

  const close = useCallback((returnFocus = false) => {
    setOpen((was) => {
      if (returnFocus && was) {
        requestAnimationFrame(() => document.getElementById(`${baseId}-btn-${was}`)?.focus());
      }
      return null;
    });
  }, [baseId]);

  // A route change closes the flyout.
  useEffect(() => { setOpen(null); }, [pathname]);

  // Remember lens visits (localStorage only) for the Recent marks.
  const here = lensIdFromPath(pathname);
  useEffect(() => { if (here) recordLensVisit(here); }, [here]);
  const recent = useRecentLenses()
    .filter((id) => id !== here)
    .map((id) => getLensById(id))
    .filter((e): e is NonNullable<typeof e> => !!e)
    .slice(0, 3);

  // Escape closes it and hands focus back to its anchor; a click outside closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(true); } };
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) close(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown); };
  }, [open, close]);

  return (
    <aside
      ref={rootRef}
      role="navigation"
      aria-label="Concord"
      data-testid="rail"
      className="fixed left-0 top-0 z-50 hidden h-screen w-16 flex-col items-center border-r border-white/[0.06] bg-[rgba(12,9,28,0.86)] py-3 backdrop-blur-xl lg:flex"
    >
      {/* Facet highlight down the rail's edge. */}
      <div aria-hidden="true" className="pointer-events-none absolute right-0 top-0 h-full w-px bg-gradient-to-b from-violet-300/40 via-teal-300/20 to-transparent" />

      <Link href="/" aria-label="Concord home" className="mb-4 flex h-10 w-10 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
        {/* The gem drifts on transform and opacity only (tailwind.config.js). */}
        <span aria-hidden="true" className="relative block h-[30px] w-[30px] animate-gem-drift [will-change:transform] motion-reduce:animate-none">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-cosmic.svg" alt="" width={30} height={30} className="absolute inset-0 [filter:drop-shadow(0_0_6px_rgba(167,139,250,0.45))]" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-cosmic.svg" alt="" width={30} height={30} className="absolute inset-0 animate-gem-shift opacity-0 [filter:hue-rotate(-24deg)_drop-shadow(0_0_9px_rgba(45,212,191,0.45))] [will-change:opacity] motion-reduce:animate-none" />
        </span>
      </Link>

      <ul className="flex flex-1 flex-col items-center gap-1">
        {RAIL_ANCHORS.map((a) => {
          const Icon = a.icon;
          const active = current === a.id;
          const isOpen = open === a.id;
          const cls = cn(
            'relative flex w-14 flex-col items-center gap-0.5 rounded-lg py-1.5 transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300',
            active || isOpen ? 'bg-white/[0.07] text-stone-50' : 'text-stone-400 hover:bg-white/[0.04] hover:text-stone-100',
          );
          const inner = (
            <>
              {active && (
                <span aria-hidden="true" className="absolute -left-1 top-1.5 h-[calc(100%-12px)] w-[3px] rounded-full bg-gradient-to-b from-violet-400 to-teal-300" />
              )}
              <Icon className="h-[18px] w-[18px]" />
              <span className="text-[10px] font-medium leading-none tracking-wide">{a.label}</span>
            </>
          );
          return (
            <li key={a.id} className="relative">
              {a.href ? (
                <Link href={a.href} className={cls} aria-current={active ? 'page' : undefined} data-testid={`rail-anchor-${a.id}`}>
                  {inner}
                </Link>
              ) : (
                <>
                  <button
                    type="button"
                    id={`${baseId}-btn-${a.id}`}
                    className={cls}
                    aria-expanded={isOpen}
                    aria-controls={`${baseId}-fly-${a.id}`}
                    data-testid={`rail-anchor-${a.id}`}
                    onClick={() => setOpen(isOpen ? null : a.id)}
                  >
                    {inner}
                  </button>
                  {isOpen && <Flyout anchor={a} id={`${baseId}-fly-${a.id}`} onClose={() => close(false)} pathname={pathname} />}
                </>
              )}
            </li>
          );
        })}
      </ul>

      {recent.length > 0 && (
        <div className="mb-2 flex flex-col items-center gap-1.5 border-t border-white/[0.06] pt-2.5" data-testid="rail-recent">
          <span className="font-mono text-[8.5px] uppercase tracking-[0.2em] text-stone-500">Recent</span>
          {recent.map((lens) => (
            <Link
              key={lens.id}
              href={`/lenses/${lens.id}`}
              title={lens.name}
              aria-label={`Recent: ${lens.name}`}
              data-testid={`rail-recent-${lens.id}`}
              className="rounded-lg opacity-80 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
            >
              <LensIdentityMark lens={lens} size={30} className="rounded-lg" />
            </Link>
          ))}
        </div>
      )}

      <Link
        href="/hub"
        className={cn(
          'mb-1 flex w-14 flex-col items-center gap-0.5 rounded-lg py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300',
          pathname === '/hub' ? 'bg-white/[0.07] text-stone-50' : 'text-stone-400 hover:bg-white/[0.04] hover:text-stone-100',
        )}
        aria-current={pathname === '/hub' ? 'page' : undefined}
        title="Browse all lenses"
        data-testid="rail-browse-all"
      >
        <Compass className="h-[18px] w-[18px]" />
        <span className="text-[10px] font-medium leading-none tracking-wide">All</span>
      </Link>
    </aside>
  );
}

export default Rail;
