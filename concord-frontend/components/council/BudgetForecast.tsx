'use client';

/**
 * Council budget forecast: a low, likely and high cost for a proposal you
 * wrote. The numbers come from council.budget-simulate; a line with no
 * uncertainty entered uses the server's stated 15%, and says so.
 */
import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Proposal { id: string; title: string }
interface Line { name: string; amount: string; variance: string }
interface Simulation {
  projected: number; totalBudgeted: number; range: { low: number; high: number }; confidence: number; risks: string[];
  itemBreakdown: { name?: string; budgeted: number; low: number; high: number; expected: number; variance: number; varianceAssumed: boolean }[];
}
const RISK: Record<string, string> = {
  high_cost_overrun_risk: 'The high case is more than 20% over budget.',
  high_variance_items_present: 'At least one line could move by more than 30%.',
};
const EMPTY: Line = { name: '', amount: '', variance: '' };
const field = 'min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100';
const fmt = (n: number) => n.toLocaleString();

export function BudgetForecast() {
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [id, setId] = useState('');
  const [lines, setLines] = useState<Line[]>([EMPTY]);
  const [sim, setSim] = useState<Simulation | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await lensRun<{ proposals?: Proposal[] }>('council', 'proposal-list', {});
    if (!r.data.ok) { setError(r.data.error || 'Could not load proposals.'); setProposals([]); return; }
    const list = r.data.result?.proposals ?? [];
    setProposals(list);
    setId((cur) => cur || list[0]?.id || '');
  }, []);
  useEffect(() => { void load(); }, [load]);

  const edit = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function forecast() {
    setError(''); setSim(null);
    const used = lines.filter((l) => l.name.trim() || l.amount.trim());
    if (!used.length || used.some((l) => !l.name.trim() || !l.amount.trim() || !(Number(l.amount) >= 0))) {
      setError('Give each line a name and an amount of 0 or more.'); return;
    }
    if (used.some((l) => l.variance.trim() && !(Number(l.variance) >= 0 && Number(l.variance) <= 100))) {
      setError('Uncertainty is a percentage from 0 to 100.'); return;
    }
    setBusy(true);
    const r = await lensRun<{ simulation?: Simulation }>('council', 'budget-simulate', {
      id,
      budget: { items: used.map((l) => ({ name: l.name.trim(), amount: Number(l.amount), ...(l.variance.trim() ? { variance: Number(l.variance) / 100 } : {}) })) },
    });
    setBusy(false);
    if (!r.data.ok || !r.data.result?.simulation) {
      setError((r.data as { message?: string }).message || r.data.error || 'The forecast could not run.'); return;
    }
    setSim(r.data.result.simulation);
  }

  if (proposals === null) return <p role="status" className="text-sm text-zinc-400">Loading proposals…</p>;
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      {proposals.length === 0 ? (
        <p className="text-sm text-zinc-300">Write a proposal first, then come back to forecast its cost.</p>
      ) : (
        <>
          <label className="block text-sm text-zinc-300">Proposal
            <select className={`${field} mt-1`} value={id} onChange={(e) => { setId(e.target.value); setSim(null); }}>
              {proposals.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          </label>
          <ul className="mt-3 space-y-2">
            {lines.map((l, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                <input aria-label={`Line ${i + 1} name`} placeholder="What it pays for" className={field} value={l.name} onChange={(e) => edit(i, { name: e.target.value })} />
                <input aria-label={`Line ${i + 1} amount`} placeholder="Amount" inputMode="decimal" className={field} value={l.amount} onChange={(e) => edit(i, { amount: e.target.value })} />
                <input aria-label={`Line ${i + 1} uncertainty percent`} placeholder="± % (15 if blank)" inputMode="decimal" className={field} value={l.variance} onChange={(e) => edit(i, { variance: e.target.value })} />
                <button type="button" className="min-h-11 rounded-lg border border-zinc-700 px-3 text-sm text-zinc-300" disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-lg border border-zinc-700 px-4 text-sm text-zinc-200" onClick={() => setLines((ls) => [...ls, EMPTY])}>Add a line</button>
            <button type="button" className="min-h-11 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy || !id} onClick={forecast}>
              {busy ? 'Working…' : 'Forecast the cost'}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
      {sim && (
        <div className="mt-4" aria-live="polite">
          <p className="text-lg font-bold text-zinc-100">Likely {fmt(sim.projected)}</p>
          <p className="text-sm text-zinc-300">Between {fmt(sim.range.low)} and {fmt(sim.range.high)}, against {fmt(sim.totalBudgeted)} budgeted. Confidence {Math.round(sim.confidence * 100)}%.</p>
          {sim.risks.map((r) => <p key={r} className="mt-1 text-sm text-amber-300">{RISK[r] ?? r}</p>)}
          <table className="mt-3 w-full text-left text-sm text-zinc-200">
            <thead><tr><th scope="col">Line</th><th scope="col">Low</th><th scope="col">Likely</th><th scope="col">High</th></tr></thead>
            <tbody>{sim.itemBreakdown.map((b, i) => (
              <tr key={i} className="border-t border-zinc-800"><td className="py-1">{b.name}{b.varianceAssumed ? ' (15% assumed)' : ''}</td><td>{fmt(b.low)}</td><td>{fmt(b.expected)}</td><td>{fmt(b.high)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
