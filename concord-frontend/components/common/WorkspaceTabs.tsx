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

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, tabs]);

  const anyActive = tabs.some((tab) => activePath === tab.path);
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
      {tabs.map((tab, i) => {
        const isActive = activePath === tab.path;
        return (
          <Link
            key={tab.id}
            href={tab.path}
            tabIndex={rovingTabIndex(isActive, i, anyActive)}
            className={cn(
              'flex h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] transition-colors', // FIX-platform-008: 44px tab target at every width (FIX-staking-012 set 40px after md:h-7 shrank the pill to 28px on desktop; the 44px standard raises the floor)
              isActive
                ? 'bg-white/[0.09] text-zinc-50'
                : 'text-zinc-500 hover:text-zinc-200',
            )}
            aria-current={isActive ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

export default WorkspaceTabs;
