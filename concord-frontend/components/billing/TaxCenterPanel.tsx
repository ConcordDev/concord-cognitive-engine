'use client';

/**
 * Tax Center screen wired to the real tax-center-* billing macros
 * (server/economy/tax-center.js). Records infrastructure, not an
 * accountant: honest missing/empty states, no form issued without an
 * established obligation, tax identity shown only as on-file status.
 */
import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

type Doc = { id: string; formType?: string; taxYear?: number; status?: string };
type Position = {
  taxYear: number;
  income: { totalCents: number; entries: number; basis: string };
  documents: Doc[];
  unresolved: { id: string; kind: string }[];
  missing: { kind: string; note?: string; count?: number }[];
  deadlines: { item: string; monthDay: string; taxYear: number; basis: string }[];
  disclaimer: string;
};
type Grant = { id: string; accountantId?: string; expiresAt?: string; status?: string };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const btn = 'min-h-[44px] rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 disabled:opacity-50';
const input = 'min-h-[44px] w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100';
const card = 'rounded-xl border border-zinc-800 bg-zinc-950/60 p-4';

export function TaxCenterPanel() {
  const [year, setYear] = useState(new Date().getUTCFullYear());
  const [pos, setPos] = useState<Position | null>(null);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [w9, setW9] = useState<{ onFile?: boolean; masked?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accountantId, setAccountantId] = useState('');
  const [expiresAt, setExpiresAt] = useState('');

  const load = useCallback(async () => {
    setError(null);
    const [p, g, w] = await Promise.all([
      lensRun('billing', 'tax-center-position', { taxYear: year }),
      lensRun('billing', 'tax-center-accountant-grants', {}),
      lensRun('billing', 'tax-center-w9-status', {}),
    ]);
    if (!p.data.ok) { setError(p.data.error || 'Tax Center unavailable'); setPos(null); return; }
    setPos(p.data.result as Position);
    if (g.data.ok) setGrants((g.data.result?.grants || []) as Grant[]);
    if (w.data.ok) setW9(w.data.result);
  }, [year]);

  useEffect(() => { void load(); }, [load]);

  const act = async (action: string, input: Record<string, unknown>) => {
    setBusy(true); setError(null);
    try {
      const r = await lensRun('billing', action, input);
      if (!r.data.ok) { setError(r.data.error || 'Action refused'); return; }
      await load();
    } finally { setBusy(false); }
  };

  return (
    <section aria-label="Tax Center" className="space-y-4 p-2 sm:p-4">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold text-zinc-100">Tax Center</h2>
        <p className="text-sm text-zinc-400">
          Year-round records from the real ledger: income position, documents,
          missing records, deadlines and accountant access.
        </p>
        <label className="block max-w-[180px] text-sm text-zinc-300">Tax year
          <input className={input} type="number" value={year}
            onChange={(e) => setYear(Number(e.target.value) || year)} />
        </label>
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-2 text-sm text-red-200">{error}</p>}
      {!pos && !error && <p className="text-sm text-zinc-400">Loading tax position…</p>}
      {pos && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={card}>
              <h3 className="font-medium text-zinc-100">Ledger income {pos.taxYear}</h3>
              {pos.income.entries === 0
                ? <p className="mt-2 text-sm text-zinc-400">No ledger income recorded for {pos.taxYear} yet.</p>
                : <p className="mt-2 text-2xl font-semibold text-zinc-100">{money(pos.income.totalCents)}
                    <span className="ml-2 text-sm font-normal text-zinc-400">{pos.income.entries} entries</span></p>}
              <p className="mt-2 text-xs text-lattice-muted">{pos.income.basis}</p>
              <p className="mt-3 text-sm text-zinc-300">
                Tax identity: {w9?.onFile ? `on file${w9.masked ? ` (${w9.masked})` : ''}` : 'not on file — collected only if a W-9 necessity assessment requires it'}
              </p>
            </div>
            <div className={card}>
              <h3 className="font-medium text-zinc-100">Missing / unresolved</h3>
              {pos.missing.length === 0 && pos.unresolved.length === 0
                ? <p className="mt-2 text-sm text-zinc-400">Nothing missing for {pos.taxYear}.</p>
                : <ul className="mt-2 space-y-2 text-sm text-zinc-300">
                    {pos.missing.map((m) => <li key={m.kind}>{m.kind.replaceAll('_', ' ')}{m.note ? ` — ${m.note}` : ''}{m.count ? ` (${m.count})` : ''}</li>)}
                    {pos.unresolved.map((u) => (
                      <li key={u.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>Unresolved: {u.kind.replaceAll('_', ' ')}</span>
                        <button className={btn} disabled={busy} onClick={() => void act('tax-center-item-resolve', { itemId: u.id, resolution: 'resolved_by_owner' })}>Mark resolved</button>
                      </li>
                    ))}
                  </ul>}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className={card}>
              <h3 className="font-medium text-zinc-100">Tax documents</h3>
              {pos.documents.length === 0
                ? <p className="mt-2 text-sm text-zinc-400">No tax documents generated. Forms issue only on an established obligation — nothing is fabricated here.</p>
                : <ul className="mt-2 space-y-3">{pos.documents.map((d) => (
                  <li key={d.id} className="rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>{d.formType || 'document'} · {d.taxYear}</span><span>{d.status}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button className={btn} disabled={busy} onClick={() => void act('tax-center-document-deliver', { documentId: d.id })}>Deliver</button>
                      <button className={btn} disabled={busy} onClick={() => void act('tax-center-document-acknowledge', { documentId: d.id })}>Acknowledge</button>
                    </div>
                  </li>))}</ul>}
            </div>
            <div className={card}>
              <h3 className="font-medium text-zinc-100">General deadlines</h3>
              <ul className="mt-2 space-y-2 text-sm text-zinc-300">
                {pos.deadlines.map((d) => (
                  <li key={d.item} className="flex flex-wrap justify-between gap-2">
                    <span>{d.item}</span><span>{d.taxYear}-{d.monthDay}</span>
                  </li>))}
              </ul>
              <p className="mt-2 text-xs text-lattice-muted">General information, not advice; your obligations may differ.</p>
            </div>
          </div>

          <div className={card}>
            <h3 className="font-medium text-zinc-100">Accountant access (read-only, expiring)</h3>
            {grants.length === 0
              ? <p className="mt-2 text-sm text-zinc-400">No accountant grants. Nobody else can read your Tax Center.</p>
              : <ul className="mt-2 space-y-2 text-sm text-zinc-300">{grants.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 p-3">
                  <span>{g.accountantId || g.id} · expires {g.expiresAt || '—'} · {g.status || 'active'}</span>
                  <button className={btn} disabled={busy} onClick={() => void act('tax-center-accountant-revoke', { grantId: g.id })}>Revoke</button>
                </li>))}</ul>}
            <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act('tax-center-accountant-grant', { accountantId, expiresAt }); }}>
              <label className="text-sm text-zinc-300">Accountant user id
                <input className={input} value={accountantId} onChange={(e) => setAccountantId(e.target.value)} required />
              </label>
              <label className="text-sm text-zinc-300">Expires
                <input className={input} type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} required />
              </label>
              <button className={`${btn} self-end`} disabled={busy} type="submit">Grant read access</button>
            </form>
          </div>
          <p className="text-xs text-lattice-muted">{pos.disclaimer}</p>
        </>
      )}
    </section>
  );
}
