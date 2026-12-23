'use client';

/**
 * AiAllowancePanel — the owner's view of today's shared AI: how much of each
 * pool is gone, who and what used it, and the limits themselves, which apply on
 * the next call with no deploy (server/lib/ai-allowance.js). Admin only,
 * enforced by the server.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Pool { calls: number; tokens: number; refused: number; limit: number }
interface Usage {
  day: string;
  resetsAt: string;
  pools: Record<'people' | 'background' | 'signedOut' | 'newAccounts', Pool>;
  people: Array<{ username: string; calls: number; tokens: number; refused: number }>;
  features: Array<{ feature: string; calls: number; tokens: number }>;
}
interface Setting { key: string; value: number; default: number; note: string }

const POOLS: Array<[keyof Usage['pools'], string]> = [
  ['people', 'Everyone'],
  ['background', 'Background work'],
  ['newAccounts', 'New accounts'],
  ['signedOut', 'Signed out'],
];
const n = (v: number) => v.toLocaleString('en-US');
const LABELS: Record<string, string> = {
  person_daily_tokens: 'One person, per day',
  staff_daily_tokens: 'Owner or admin, per day',
  people_daily_tokens: 'Everyone together, per day',
  background_daily_tokens: 'Background work, per day',
  new_accounts_daily_tokens: 'All new accounts, per day',
  signed_out_daily_tokens: 'All signed-out visitors, per day',
  person_calls_per_minute: 'One person, calls per minute',
  weight_subconscious_pct: 'Subconscious brain cost, %',
  weight_utility_pct: 'Utility brain cost, %',
  weight_repair_pct: 'Repair brain cost, %',
};

export function AiAllowancePanel() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [u, s] = await Promise.all([
      lensRun<Usage>('ai_cost', 'allowance_usage', {}),
      lensRun<{ settings: Setting[] }>('ai_cost', 'settings', {}),
    ]);
    if (u.data?.ok && u.data.result?.pools) setUsage(u.data.result);
    else setNote("Couldn't load AI usage.");
    if (s.data?.ok) setSettings((s.data.result?.settings || []).filter((x) => x.key.startsWith('ai_allowance.')));
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const save = async (s: Setting) => {
    const value = Number(draft[s.key]);
    const r = await lensRun('ai_cost', 'set_setting', { key: s.key, value });
    const label = LABELS[s.key.slice(13)] || s.key;
    setNote(r.data?.ok ? `${label} is now ${n(value)}.` : `${label} wasn't changed: enter a whole number in range.`);
    if (r.data?.ok) setDraft((d) => { const rest = { ...d }; delete rest[s.key]; return rest; });
    void load();
  };

  return (
    <section data-testid="ai-allowance-panel" className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-zinc-100">Shared AI today</h2>
        <button type="button" onClick={() => void load()} className="text-xs text-zinc-300 underline underline-offset-2 hover:text-white">Refresh</button>
      </div>
      {note && <p role="status" className="mb-3 text-xs text-amber-200">{note}</p>}
      {usage && (
        <>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {POOLS.map(([k, label]) => {
              const p = usage.pools[k];
              const pct = p.limit ? Math.min(100, Math.round((p.tokens / p.limit) * 100)) : 100;
              return (
                <div key={k} className="rounded-lg border border-zinc-800 p-3">
                  <dt className="text-xs text-zinc-400">{label}</dt>
                  <dd className="mt-1 text-sm tabular-nums text-zinc-100">
                    {n(p.tokens)} of {n(p.limit)} tokens
                    <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-zinc-800">
                      <span className={`block h-full ${pct >= 90 ? 'bg-amber-400' : 'bg-teal-400'}`} style={{ width: `${pct}%` }} />
                    </span>
                    <span className="mt-1 block text-xs text-zinc-400">{n(p.calls)} calls, {n(p.refused)} refused</span>
                  </dd>
                </div>
              );
            })}
          </dl>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <UsageTable title="By person" head="Person" rows={usage.people.map((p) => [p.username, p.calls, p.tokens])} />
            <UsageTable title="By feature" head="Feature" rows={usage.features.map((f) => [f.feature, f.calls, f.tokens])} />
          </div>
        </>
      )}
      {settings.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs font-medium text-zinc-200">Change limits</summary>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {settings.map((s) => {
              const id = `limit-${s.key}`;
              const dirty = draft[s.key] !== undefined && draft[s.key] !== String(s.value);
              return (
                <li key={s.key}>
                  <label htmlFor={id} className="block text-xs text-zinc-300" title={s.note}>{LABELS[s.key.slice(13)] || s.key}</label>
                  <span className="mt-1 flex gap-2">
                    <input
                      id={id}
                      inputMode="numeric"
                      value={draft[s.key] ?? String(s.value)}
                      onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}
                      className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm tabular-nums text-zinc-100"
                    />
                    <button type="button" disabled={!dirty} onClick={() => void save(s)} className="rounded-md bg-teal-700 px-3 text-xs font-medium text-white disabled:bg-zinc-800 disabled:text-zinc-400">Save</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

function UsageTable({ title, head, rows }: { title: string; head: string; rows: Array<[string, number, number]> }) {
  if (!rows.length) return <p className="text-xs text-zinc-400">{title}: nothing yet today.</p>;
  return (
    <table className="w-full text-left text-xs tabular-nums">
      <caption className="mb-1 text-left text-xs font-medium text-zinc-300">{title}</caption>
      <thead className="text-zinc-400"><tr><th className="py-1 font-normal">{head}</th><th className="py-1 text-right font-normal">Calls</th><th className="py-1 text-right font-normal">Tokens</th></tr></thead>
      <tbody>
        {rows.map(([name, calls, tokens]) => (
          <tr key={name} className="border-t border-zinc-800 text-zinc-200"><td className="max-w-[12rem] truncate py-1">{name}</td><td className="py-1 text-right">{n(calls)}</td><td className="py-1 text-right">{n(tokens)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
