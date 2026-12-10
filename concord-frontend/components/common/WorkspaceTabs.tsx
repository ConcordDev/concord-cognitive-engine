'use client';

/**
 * WorkspaceTabs — the one tab strip every workspace header uses (core lenses
 * and destinations alike). Linear-style: quiet text tabs, the active tab is a
 * subtle filled pill, no per-lens accent colors and no underline rule — the
 * header row's own bottom border is the only line.
 *
 * On narrow screens the strip scrolls horizontally; while more tabs sit
 * off-screen to the right, the right edge fades so the scroll affordance is
 * visible instead of tabs clipping cue-less (FIX-finance-011). The fade
 * clears at the scroll end and when the strip fits.
 */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { cn } from '@/lib/utils';
import { onRovingLinksKeyDown, rovingTabIndex } from '@/lib/a11y/roving-tabs';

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
  tabs: WorkspaceTab[];
  activePath: string;
  label: string;
}) {
  const navRef = useRef<HTMLElement | null>(null);
  const [fadeRight, setFadeRight] = useState(false);

  const measure = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    setFadeRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  // Lab strip (Review 4 finding: Telecom clipped to 'Te' at desktop width):
  // the fade must reflect the strip's overflow whenever layout settles, not
  // only at mount. The 21-tab Lab strip fits in the fallback font at mount
  // and overflows once DM Sans swaps in, and the sidebar margin transition
  // re-sizes the strip after the mount measure — neither fires resize or
  // scroll, so re-measure on font load, window load, and nav resizes too.
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('load', measure);
    let cancelled = false;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && navRef.current) {
      ro = new ResizeObserver(() => { if (!cancelled) measure(); });
      ro.observe(navRef.current);
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => { if (!cancelled) measure(); }).catch(() => {});
    }
    return () => {
      cancelled = true;
      window.removeEventListener('resize', measure);
      window.removeEventListener('load', measure);
      ro?.disconnect();
    };
  }, [measure, tabs]);

  // FIX-staking-001 — the workspace pill listed the current lens once AND
  // the page heading named it again, so the top bar showed the lens name
  // twice (Review 3, live 47484886bd; PR #3022 removed only the standalone
  // label). The pill is navigation to sibling lenses; the current lens is
  // named once by the page heading, so the active tab is omitted from the
  // strip. No tab is active after the filter, so the first visible tab is
  // the single Tab stop (roving-tabs: first when none is active).
  const visibleTabs = tabs.filter((tab) => tab.path !== activePath);

  return (
    <nav
      ref={navRef}
      className="inline-flex max-w-full min-w-0 items-center gap-0.5 overflow-x-auto no-scrollbar rounded-xl border border-white/[0.08] bg-white/[0.02] p-1"
      aria-label={label}
      onKeyDown={onRovingLinksKeyDown}
      onScroll={measure}
      data-fade-right={fadeRight ? 'true' : undefined}
      style={
        fadeRight
          ? {
              maskImage:
                'linear-gradient(to right, black calc(100% - 28px), transparent)',
              WebkitMaskImage:
                'linear-gradient(to right, black calc(100% - 28px), transparent)',
            }
          : undefined
      }
    >
      {visibleTabs.map((tab, i) => {
        return (
          <Link
            key={tab.id}
            href={tab.path}
            tabIndex={rovingTabIndex(false, i, false)}
            className={cn(
              'flex h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] transition-colors', // FIX-platform-008: 44px tab target at every width (FIX-staking-012 set 40px after md:h-7 shrank the pill to 28px on desktop; the 44px standard raises the floor)
              'text-zinc-500 hover:text-zinc-200',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

export default WorkspaceTabs;
