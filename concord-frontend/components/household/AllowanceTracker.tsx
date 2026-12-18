'use client';

/**
 * AllowanceTracker — Sweepy-shape reward-points / allowance system. Points and
 * allowance come from the chores marked done. The dollars-per-point rate is user input.
 */

import { useMemo, useState } from 'react';
import { PiggyBank, Loader2, Star } from 'lucide-react';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { cn } from '@/lib/utils';
import { formatMoney } from './household-math';
import { totals, type ChoreData, type ChoreRecord } from './chore-model';

export function AllowanceTracker() {
  const { items, isLoading } = useLensData<ChoreData>('household', 'Chore', { noSeed: true });
  const [rate, setRate] = useState(0.05);
  const members = useMemo(() => totals(items as unknown as ChoreRecord[], rate), [items, rate]);
  const summary = { members, totalPoints: members.reduce((n, m) => n + m.points, 0), totalAllowance: Math.round(members.reduce((n, m) => n + m.allowance, 0) * 100) / 100 };
  const loading = isLoading;

  const maxPoints = Math.max(1, ...(summary?.members.map(m => m.points) || [1]));

  if (loading) return <div className="flex items-center justify-center py-6 text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <PiggyBank className="w-4 h-4 text-emerald-400" />
        <h3 className="text-sm font-bold text-zinc-100">Allowance &amp; Rewards</h3>
        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-zinc-400">
          $/point
          <input type="number" min={0} step={0.01} value={rate}
            onChange={e => setRate(Math.max(0, Number(e.target.value) || 0))}
            className="w-16 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        </label>
      </div>

      {summary.members.length === 0 ? (
        <p className="text-xs text-zinc-400 italic">No data yet — tick chores off to earn points. Allowance is only a tally; Home does not move money.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 mb-3">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2 text-center">
              <p className="text-base font-bold text-amber-400">{summary.totalPoints}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">Total Points</p>
            </div>
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2 text-center">
              <p className="text-base font-bold text-emerald-400">{formatMoney(summary.totalAllowance)}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">Total Allowance</p>
            </div>
          </div>
          <ul className="space-y-2">
            {summary.members.map((m, i) => (
              <li key={m.person} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
                <div className="flex items-center gap-2 mb-1">
                  <span className={cn('text-xs font-bold w-5 text-center rounded',
                    i === 0 ? 'text-amber-400' : 'text-zinc-400')}>{i + 1}</span>
                  <span className="text-xs font-semibold text-zinc-100 flex-1 truncate">{m.person}</span>
                  <span className="text-[11px] text-amber-400 inline-flex items-center gap-0.5"><Star className="w-3 h-3" />{m.points}</span>
                  <span className="text-[11px] text-zinc-400">{m.choresDone} chores</span>
                  <span className="text-xs font-bold text-emerald-400">{formatMoney(m.allowance)}</span>
                </div>
                <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div className="h-full bg-amber-500 rounded-full" style={{ width: `${(m.points / maxPoints) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
