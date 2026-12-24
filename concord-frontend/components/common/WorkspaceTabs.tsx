'use client';

/**
 * WorkspaceTabs — the one "related lenses" control every workspace header
 * uses (core lenses, destinations and hosts alike).
 *
 * It used to be a strip of tabs, which stacked a third navigation row between
 * the shell's bars and the lens's own tabs (Finance 6, Fitness 12+, Lab 21).
 * It is now one quiet "More in <workspace>" button; the related lenses are
 * plain links in the panel it opens.
 *
 * Disclosure-navigation keyboard contract: opening moves focus to the first
 * link; Up/Down/Left/Right/Home/End move focus WITHOUT following a link; Tab
 * walks on and the panel closes once focus leaves; Escape closes and returns
 * focus to the button.
 */

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface WorkspaceTab {
  id: string;
  label: string;
  path: string;
  icon?: ComponentType<{ className?: string }>;
}

export function WorkspaceTabs({
  tabs,
  activePath,
  label,
}: {
  /** The workspace's own lens first, then its related lenses. */
  tabs: WorkspaceTab[];
  activePath: string;
  label: string;
}) {
  const navRef = useRef<HTMLElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);

  // FIX-staking-001 — the page heading already names the current lens, so it
  // is omitted here rather than listed a second time.
  const visibleTabs = tabs.filter((tab) => tab.path !== activePath);

  // Following a link keeps this layout mounted, so close on navigation.
  useEffect(() => setOpen(false), [activePath]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLAnchorElement>('a[href]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (!navRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!open || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    const links = Array.from(panelRef.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []);
    if (links.length === 0) return;
    const from = links.indexOf(document.activeElement as HTMLAnchorElement);
    const last = links.length - 1;
    let to: number;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        to = from >= last ? 0 : from + 1;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        to = from <= 0 ? last : from - 1;
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = last;
        break;
      default:
        return;
    }
    e.preventDefault();
    links[to].focus();
  };

  if (visibleTabs.length === 0) return null;

  return (
    <nav
      ref={navRef}
      className="relative inline-flex max-w-full min-w-0"
      aria-label={label}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        // relatedTarget is null when the window itself loses focus: stay open.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`More in ${tabs[0].label}`}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex h-11 min-w-0 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors', // FIX-platform-008: 44px target at every width
          open ? 'bg-white/[0.06] text-zinc-100' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
        )}
      >
        <span className="truncate">More<span className="max-sm:hidden"> in {tabs[0].label}</span></span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <div
        ref={panelRef}
        id={panelId}
        hidden={!open}
        className={cn(
          'absolute left-0 top-full z-50 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-white/10 bg-[#141414] p-1 shadow-2xl',
          visibleTabs.length > 8 ? 'w-[min(28rem,calc(100vw-1.5rem))]' : 'w-60 max-w-[calc(100vw-1.5rem)]',
        )}
      >
        <div className={cn('grid', visibleTabs.length > 8 && 'grid-cols-2')}>
          {visibleTabs.map((tab) => (
            <Link
              key={tab.id}
              href={tab.path}
              onClick={() => setOpen(false)}
              className={cn(
                'flex h-11 items-center rounded-lg px-3 text-[13px] transition-colors',
                'text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-50 focus-visible:bg-white/[0.06]',
              )}
            >
              <span className="truncate">{tab.label}</span>
            </Link>
          ))}
        </div>
      </div>
    </nav>
  );
}

export default WorkspaceTabs;
