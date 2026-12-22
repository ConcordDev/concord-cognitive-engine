'use client';

/**
 * Threads room inside Social: the thread writer (compose + split), the
 * branching map, and the studio. These were the Thread lens; they now
 * live here (docs/lens-dossiers/social.md step 1 and 9).
 */

import { useState, type ComponentType } from 'react';
import { cn } from '@/lib/utils';
import { onRovingTabsKeyDown, rovingTabIndex } from '@/lib/a11y/roving-tabs';
import { ThreadMapPanel } from '@/components/thread/ThreadMapPanel';
import { ComposerPanel } from '@/components/thread/ComposerPanel';
import { StudioPanel } from '@/components/thread/StudioPanel';

type ThreadView = 'composer' | 'map' | 'studio';

const VIEWS: { id: ThreadView; label: string; Panel: ComponentType }[] = [
  { id: 'composer', label: 'Write', Panel: ComposerPanel },
  { id: 'map', label: 'Map', Panel: ThreadMapPanel },
  { id: 'studio', label: 'Studio', Panel: StudioPanel },
];

export function ThreadsRoom() {
  const [active, setActive] = useState<ThreadView>('composer');
  const Panel = VIEWS.find((v) => v.id === active)!.Panel;
  return (
    <section aria-label="Threads" className="space-y-3">
      <div role="tablist" aria-label="Threads views" className="flex gap-1" onKeyDown={onRovingTabsKeyDown}>
        {VIEWS.map((v, i) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            id={`threads-tab-${v.id}`}
            aria-selected={active === v.id}
            aria-controls="threads-panel"
            tabIndex={rovingTabIndex(active === v.id, i, true)}
            onClick={() => setActive(v.id)}
            className={cn(
              'inline-flex min-h-[44px] items-center rounded-full px-4 text-[14px] transition-colors',
              active === v.id ? 'bg-white/10 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200',
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="threads-panel" aria-labelledby={`threads-tab-${active}`}>
        <Panel />
      </div>
    </section>
  );
}
