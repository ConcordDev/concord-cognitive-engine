'use client';

// A plain tab strip for the views inside one room (Projects, Workshop). Left and right arrows move
// between tabs; the strip scrolls sideways on a phone and never hides a tab.
import type { ComponentType, KeyboardEvent } from 'react';
import { onRovingTabsKeyDown, rovingTabIndex } from '@/lib/a11y/roving-tabs';

export interface ViewTab { id: string; label: string; keys?: string; icon?: ComponentType<{ className?: string }>; badge?: number }

export function ViewTabs({ tabs, active, onTab, label }: { tabs: ViewTab[]; active: string; onTab: (id: string) => void; label: string }) {
  const anyActive = tabs.some((t) => t.id === active);
  return (
    <div role="group" aria-label={label} onKeyDown={(e: KeyboardEvent<HTMLElement>) => onRovingTabsKeyDown(e)}
      className="mb-4 flex gap-1 overflow-x-auto border-b border-[#A9C9BA] pb-1">
      {tabs.map((t, i) => {
        const on = t.id === active; const Icon = t.icon;
        return (
          <button key={t.id} type="button" onClick={() => onTab(t.id)} aria-current={on ? 'page' : undefined}
            tabIndex={rovingTabIndex(on, i, anyActive)} title={t.keys ? `${t.label} (${t.keys})` : t.label}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-sm ${on ? 'bg-[#1C1C1A] text-[#FBF6EA]' : 'text-[#4F5A54] hover:bg-white'}`}>
            {Icon && <Icon className="h-4 w-4" />}{t.label}
            {t.badge != null && <span className="rounded-full bg-[#CFE8DC] px-1.5 font-mono text-xs text-[#1C1C1A]">{t.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}
