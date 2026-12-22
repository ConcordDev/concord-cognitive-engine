'use client';

/**
 * ChoreBoard — a board view of the household's chores (the same records as Chore
 * Management). Ticking a chore here marks it done everywhere.
 */

import { useMemo } from 'react';
import { Check, Trophy, Loader2 } from 'lucide-react';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import { byRoom, isDone, tickPatch, totals, type ChoreData, type ChoreRecord } from './chore-model';

export function ChoreBoard() {
  const { items, isLoading, isError, update } = useLensData<ChoreData>('household', 'Chore', { noSeed: true });
  const chores = items as unknown as ChoreRecord[];
  const todo = useMemo(() => chores.filter((c) => !isDone(c)), [chores]);
  const done = useMemo(() => chores.filter(isDone), [chores]);
  const leaders = useMemo(() => totals(chores), [chores]);

  if (isLoading) return <div className="flex items-center justify-center py-6 text-gray-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) return <p className={ds.textMuted} role="alert">Could not load chores. Try again in a moment.</p>;

  const tick = (c: ChoreRecord) => { const p = tickPatch(c); return update(c.id, { data: p.data as unknown as ChoreData, meta: p.meta }); };

  const column = (title: string, list: ChoreRecord[], emptyText: string) => (
    <section aria-label={title} className="min-w-0 flex-1">
      <h3 className={cn(ds.heading3, 'mb-2')}>{title} <span className={ds.textMuted}>({list.length})</span></h3>
      {list.length === 0 ? <p className={ds.textMuted}>{emptyText}</p> : byRoom(list).map((g) => (
        <div key={g.room} className="mb-3">
          <p className="text-xs uppercase tracking-wide text-gray-400 mb-1">{g.room}</p>
          <ul className="space-y-1">
            {g.chores.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-lg bg-lattice-elevated/50 px-3 py-2">
                <button
                  type="button"
                  onClick={() => void tick(c)}
                  aria-label={isDone(c) ? `Put ${c.title} back on the to-do list` : `Mark ${c.title} done`}
                  className={cn('w-5 h-5 rounded border flex items-center justify-center shrink-0', isDone(c) ? 'bg-green-400 border-green-400' : 'border-gray-500 hover:border-neon-cyan')}
                >
                  {isDone(c) && <Check className="w-3 h-3 text-white" />}
                </button>
                <span className={cn('flex-1 truncate text-sm text-white', isDone(c) && 'line-through opacity-70')}>{c.title}</span>
                <span className={ds.textMuted}>{c.data.assignee || 'Anyone'}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 md:flex-row">
        {column('To do', todo, chores.length === 0 ? 'No chores yet. Add one with the button above, or spawn one from a template.' : 'Everything is done.')}
        {column('Done', done, 'Nothing ticked off yet.')}
      </div>
      {leaders.length > 0 && (
        <div>
          <h3 className={cn(ds.heading3, 'mb-2 flex items-center gap-2')}><Trophy className="w-4 h-4 text-yellow-400" /> Points so far</h3>
          <ul className="space-y-1">
            {leaders.map((l) => (
              <li key={l.person} className="flex items-center justify-between text-sm text-white rounded bg-lattice-elevated/50 px-3 py-1.5">
                <span>{l.person}</span><span className={ds.textMuted}>{l.points} pts · {l.choresDone} done</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
