'use client';

/**
 * DayBook — Accounting redesign (approved 2026-12-22).
 * Ruled cream day-book spread, ink navy sole action, double-entry
 * debit/credit columns aligned, totals double-ruled, unbalanced shown
 * plain red with the difference named. Records / reconcile / reports
 * only: no payments, fees, filing or advice. Posted entries are never
 * edited or deleted — corrections are reversing entries, originals stay.
 * Currency and tax label come from the user's own book settings; until
 * stated, amounts render plain and no locale is assumed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import {
  BookOpen, BookMarked, Scale, FileBarChart, FolderCheck, Check, X,
  Search, Download, RefreshCw, Undo2, Lock, Unlock, ArrowRight, AlertTriangle,
} from 'lucide-react';

export type DayBookRoom = 'books' | 'entries' | 'reconcile' | 'reports' | 'taxpack';
type Room = DayBookRoom;
const ROOMS: { id: Room; label: string; icon: typeof BookOpen }[] = [
  { id: 'books', label: 'Books', icon: BookOpen },
  { id: 'entries', label: 'Entries', icon: BookMarked },
  { id: 'reconcile', label: 'Reconcile', icon: Scale },
  { id: 'reports', label: 'Reports', icon: FileBarChart },
  { id: 'taxpack', label: 'Tax Pack', icon: FolderCheck },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function run(action: string, input: Record<string, unknown> = {}): Promise<Any> {
  const r = await lensRun('accounting', action, input);
  if (!r.data?.ok) throw new Error(r.data?.error || `${action} failed`);
  return r.data.result;
}

const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getUTCFullYear()}-01-01`;

export default function DayBook({ room: controlledRoom, onRoomChange }: { room?: DayBookRoom; onRoomChange?: (r: DayBookRoom) => void } = {}) {
  const [internalRoom, setInternalRoom] = useState<Room>('entries');
  const room = controlledRoom ?? internalRoom;
  const setRoom = (r: Room) => { setInternalRoom(r); onRoomChange?.(r); };
  const [ov, setOv] = useState<Any>(null);
  const [report, setReport] = useState<Any>(null);
  const [suggest, setSuggest] = useState<Any>(null);
  const [taxPack, setTaxPack] = useState<Any>(null);
  const [finPrev, setFinPrev] = useState<Any>(null);
  const [tradesPrev, setTradesPrev] = useState<Any>(null);
  const [balanceSheet, setBalanceSheet] = useState<Any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [range, setRange] = useState({ start: yearStart(), end: today() });
  const [taxYear, setTaxYear] = useState(new Date().getUTCFullYear());
  const [search, setSearch] = useState('');

  const currency: string | null = ov?.settings?.currency || null;
  const fmt = useCallback((n: number) => {
    const v = Number(n) || 0;
    if (currency) {
      try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(v); } catch { /* fall through */ }
    }
    return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }, [currency]);

  const load = useCallback(async () => {
    const [o, rep, sug, pack] = await Promise.all([
      run('daybook-overview', { start: range.start, end: range.end, year: taxYear }),
      run('reports-summary', range),
      run('reconcile-suggest'),
      run('tax-pack', { year: taxYear }),
    ]);
    setOv(o); setReport(rep); setSuggest(sug); setTaxPack(pack);
  }, [range, taxYear]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try { await load(); }
      catch (e) { if (alive) setError(e instanceof Error ? e.message : 'Could not load the book'); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [load]);

  const act = useCallback(async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label); setError(null); setNotice(null);
    try {
      const msg = await fn();
      await load();
      if (msg) setNotice(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : `${label} failed`);
    } finally { setBusy(null); }
  }, [load]);

  const accounts: Any[] = ov?.accounts || [];
  const activeAccounts = accounts.filter((a) => !a.archived);
  const entries: Any[] = useMemo(() => ov?.entries || [], [ov]);
  const bankTxns: Any[] = ov?.bankTxns || [];
  const progress = suggest?.progress || ov?.reconcile || { matched: 0, unmatched: 0, total: 0, pct: null };

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => [e.number, e.memo, e.date, e.source, ...(e.lines || []).map((l: Any) => `${l.accountCode} ${l.accountName} ${l.memo || ''}`)]
      .join(' ').toLowerCase().includes(q));
  }, [entries, search]);

  function download(name: string, text: string, type = 'text/plain') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  }
  function exportCsv() {
    const head = `# Accounting Day Book export — posted journal entries, generated ${new Date().toISOString()}\n# Currency: ${currency || 'not set in book settings'} · Source: journal records only\n`;
    const rows = ['entry,date,memo,account_code,account_name,debit,credit,source,source_id,status'];
    for (const e of entries) for (const l of e.lines || []) {
      rows.push([e.number, e.date, JSON.stringify(e.memo || ''), l.accountCode, JSON.stringify(l.accountName || ''), l.debit, l.credit, e.source || '', e.sourceId || '', e.status || 'posted'].join(','));
    }
    download(`daybook-entries-${today()}.csv`, head + rows.join('\n'), 'text/csv');
  }
  function exportJson() {
    download(`daybook-export-${today()}.json`, JSON.stringify({
      provenance: { generatedAt: new Date().toISOString(), source: 'posted journal entries + reports-summary', currency },
      settings: ov?.settings, report, entries,
    }, null, 2), 'application/json');
  }

  if (loading && !ov) {
    return (
      <div className="rounded-2xl bg-[#f7f1df] p-8 text-[#1d2a4a]" role="status" aria-live="polite">
        <div className="animate-pulse space-y-3 motion-reduce:animate-none">
          <div className="h-6 w-56 rounded bg-[#e3d9bd]" /><div className="h-40 rounded bg-[#efe6cc]" /><div className="h-24 rounded bg-[#efe6cc]" />
        </div>
        <p className="mt-4 text-sm">Opening the day book…</p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[#d8cba3] bg-[#f7f1df] bg-[repeating-linear-gradient(to_bottom,transparent,transparent_31px,rgba(29,42,74,0.055)_32px)] text-[#1d2a4a] shadow-[0_18px_50px_rgba(29,42,74,0.18)]">
      {/* Header strip — no masthead, the sheet is the product */}
      <div className="flex flex-wrap items-center gap-3 border-b-2 border-[#1d2a4a]/70 bg-[#fbf7ea] px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <div className="truncate font-serif text-lg font-bold leading-tight">
            {ov?.settings?.bookName || 'Day Book'}
            <span className="ml-2 align-middle text-xs font-normal text-[#5b6a8c]">
              {currency ? `Currency ${currency} (your setting)` : 'Currency not set — amounts shown plain, no locale assumed'}
              {ov?.settings?.taxLabel ? ` · Tax: ${ov.settings.taxLabel}` : ''}
              {ov?.lockedThrough ? ` · Locked through ${ov.lockedThrough}` : ''}
            </span>
          </div>
          <div className="text-xs text-[#5b6a8c]">
            {ov?.entryTotal ?? 0} posted entries · Reconciled {progress.matched}/{progress.total} statement lines
            {progress.pct != null ? ` (${progress.pct}%)` : ''} · Records, reconcile and reports only — no payments, fees, filing or advice.
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={exportCsv} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#1d2a4a]/30 bg-white/60 px-3 text-sm hover:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d2a4a]">
            <Download className="h-4 w-4" /> CSV
          </button>
          <button type="button" onClick={exportJson} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#1d2a4a]/30 bg-white/60 px-3 text-sm hover:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d2a4a]">
            <Download className="h-4 w-4" /> JSON
          </button>
          <button type="button" onClick={() => setRoom('reconcile')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#1d2a4a] px-4 text-sm font-semibold text-[#f7f1df] shadow hover:bg-[#27386a] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#1d2a4a]">
            Start reconciling <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Rooms — once */}
      <nav aria-label="Accounting rooms" className="sticky top-0 z-10 flex gap-1 overflow-x-auto border-b border-[#d8cba3] bg-[#f3ead2]/95 px-3 py-2 backdrop-blur">
        {ROOMS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-pressed={room === id} onClick={() => setRoom(id)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm transition motion-reduce:transition-none focus:outline-none focus:ring-2 focus:ring-[#1d2a4a] ${room === id ? 'bg-[#1d2a4a] font-semibold text-[#f7f1df]' : 'text-[#33436e] hover:bg-white/70'}`}>
            <Icon className="h-4 w-4" /> {label}
            {id === 'reconcile' && progress.unmatched > 0 && <span className="rounded-full bg-white/25 px-1.5 text-[11px] font-bold">{progress.unmatched}</span>}
          </button>
        ))}
        <button type="button" onClick={() => act('Refreshing', async () => { await load(); })} disabled={!!busy}
          className="ml-auto inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm text-[#33436e] hover:bg-white/70 disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${busy === 'Refreshing' ? 'animate-spin motion-reduce:animate-none' : ''}`} /> Refresh
        </button>
      </nav>

      {error && <div role="alert" className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-red-800/40 bg-red-50 px-3 py-2 text-sm text-red-900 sm:mx-6"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
      {notice && <div role="status" aria-live="polite" className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-[#1d2a4a]/30 bg-white/70 px-3 py-2 text-sm sm:mx-6"><Check className="mt-0.5 h-4 w-4 shrink-0" />{notice}</div>}
      {busy && <div role="status" aria-live="polite" className="mx-4 mt-3 text-xs text-[#5b6a8c] sm:mx-6">{busy}… nothing is shown as saved until the server confirms.</div>}

      <div key={room} className="px-4 py-5 sm:px-6 motion-safe:animate-[daybookIn_.22s_ease-out]">
        <style>{`@keyframes daybookIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
        {room === 'books' && (
          <BooksRoom ov={ov} accounts={accounts} fmt={fmt} act={act} busy={busy}
            finPrev={finPrev} setFinPrev={setFinPrev} tradesPrev={tradesPrev} setTradesPrev={setTradesPrev} run={run} />
        )}
        {room === 'entries' && (
          <EntriesRoom entries={filteredEntries} allCount={entries.length} accounts={activeAccounts} fmt={fmt}
            act={act} busy={busy} search={search} setSearch={setSearch} lockedThrough={ov?.lockedThrough} />
        )}
        {room === 'reconcile' && (
          <ReconcileRoom bankTxns={bankTxns} suggest={suggest} progress={progress} accounts={activeAccounts}
            fmt={fmt} act={act} busy={busy} />
        )}
        {room === 'reports' && (
          <ReportsRoom report={report} range={range} setRange={setRange} fmt={fmt} act={act} busy={busy}
            balanceSheet={balanceSheet} setBalanceSheet={setBalanceSheet} run={run} currency={currency} />
        )}
        {room === 'taxpack' && (
          <TaxPackRoom taxPack={taxPack} taxYear={taxYear} setTaxYear={setTaxYear} fmt={fmt} act={act} busy={busy}
            taxCodes={ov?.taxCodes || []} />
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#d8cba3] bg-[#fbf7ea] px-4 py-3 text-xs text-[#5b6a8c] sm:px-6">
        <span className="font-semibold uppercase tracking-wide">Ecosystem</span>
        <Link className="underline-offset-2 hover:underline" href="/lenses/wallet">Wallet record</Link>
        <Link className="underline-offset-2 hover:underline" href="/lenses/docs">Local receipts in Docs</Link>
        <Link className="underline-offset-2 hover:underline" href="/lenses/analytics">Analytics reports</Link>
        <Link className="underline-offset-2 hover:underline" href="/lenses/calendar">Calendar deadlines</Link>
        <Link className="underline-offset-2 hover:underline" href="/lenses/finance">Finance transactions</Link>
        <Link className="underline-offset-2 hover:underline" href="/lenses/trades">Trades invoices</Link>
        <span className="ml-auto">Posted entries never edit or delete — corrections reverse, originals stay.</span>
      </footer>
    </div>
  );
}

const inputCls = 'min-h-10 w-full rounded-lg border border-[#b9a978] bg-white/85 px-2.5 text-sm text-[#1d2a4a] focus:outline-none focus:ring-2 focus:ring-[#1d2a4a]';
const labelCls = 'block text-[11px] font-semibold uppercase tracking-wide text-[#5b6a8c]';
const primaryCls = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#1d2a4a] px-4 text-sm font-semibold text-[#f7f1df] hover:bg-[#27386a] disabled:cursor-not-allowed disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-[#1d2a4a]';
const ghostCls = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#1d2a4a]/35 bg-white/60 px-3 text-sm text-[#1d2a4a] hover:bg-white disabled:opacity-45 focus:outline-none focus:ring-2 focus:ring-[#1d2a4a]';
const cardCls = 'rounded-xl border border-[#d8cba3] bg-[#fbf7ea] p-4 shadow-[0_2px_10px_rgba(29,42,74,0.06)]';

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-dashed border-[#b9a978] bg-white/40 px-4 py-8 text-center text-sm text-[#5b6a8c]">{children}</div>;
}

function BooksRoom({ ov, accounts, fmt, act, busy, finPrev, setFinPrev, tradesPrev, setTradesPrev, run }: Any) {
  const [settings, setSettings] = useState({ currency: '', taxLabel: '', bookName: '' });
  const [acct, setAcct] = useState({ code: '', name: '', category: 'expense' });
  const [closeDate, setCloseDate] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [cashAccountId, setCashAccountId] = useState('acct_1000');
  const seeded = useRef(false);
  useEffect(() => {
    if (!seeded.current && ov?.settings) {
      seeded.current = true;
      setSettings({ currency: ov.settings.currency || '', taxLabel: ov.settings.taxLabel || '', bookName: ov.settings.bookName || '' });
    }
  }, [ov]);
  const cats = ['asset', 'liability', 'equity', 'revenue', 'cogs', 'expense'];
  const catLabel: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', revenue: 'Revenue', cogs: 'COGS', expense: 'Expenses' };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
      <section aria-label="Chart of accounts" className={cardCls}>
        <h2 className="font-serif text-xl font-bold">Chart of accounts</h2>
        <p className="mt-1 text-xs text-[#5b6a8c]">Balances from posted journal entries only. Archived accounts cannot take new postings.</p>
        <div className="mt-3 space-y-4">
          {cats.map((cat) => {
            const rows = accounts.filter((a: Any) => a.category === cat);
            if (!rows.length) return null;
            const total = rows.reduce((n: number, a: Any) => n + (a.normalBalance || 0), 0);
            return (
              <div key={cat}>
                <div className="flex items-baseline justify-between border-b border-[#1d2a4a]/40 pb-1">
                  <h2 className="text-xs font-bold uppercase tracking-wider">{catLabel[cat]}</h2>
                  <span className="font-mono text-sm tabular-nums">{fmt(total)}</span>
                </div>
                <ul className="divide-y divide-[#e7dcbc]">
                  {rows.map((a: Any) => (
                    <li key={a.id} className="flex min-h-10 items-center gap-3 py-1.5 text-sm">
                      <span className="w-14 shrink-0 font-mono text-xs text-[#5b6a8c]">{a.code}</span>
                      <span className={`min-w-0 flex-1 truncate ${a.archived ? 'line-through opacity-55' : ''}`}>{a.name}{a.archived ? ' (archived)' : ''}</span>
                      <span className="font-mono tabular-nums">{fmt(a.normalBalance)}</span>
                      <button type="button" disabled={!!busy} className="shrink-0 rounded px-2 py-1 text-xs underline-offset-2 hover:underline disabled:opacity-45"
                        onClick={() => act(a.archived ? 'Unarchiving account' : 'Archiving account', async () => {
                          await run('coa-archive', { id: a.id });
                          return `${a.code} ${a.name} ${a.archived ? 'unarchived' : 'archived'} — server confirmed.`;
                        })}>
                        {a.archived ? 'Unarchive' : 'Archive'}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        <form className="mt-5 grid gap-2 border-t border-[#d8cba3] pt-4 sm:grid-cols-[90px_1fr_140px_auto]"
          onSubmit={(e) => { e.preventDefault(); act('Adding account', async () => {
            await run('coa-create', acct); setAcct({ code: '', name: '', category: 'expense' });
            return `Account ${acct.code} ${acct.name} added — server confirmed.`;
          }); }}>
          <div><label className={labelCls} htmlFor="db-acct-code">Code</label>
            <input id="db-acct-code" required maxLength={12} className={inputCls} value={acct.code} onChange={(e) => setAcct({ ...acct, code: e.target.value })} placeholder="6400" /></div>
          <div><label className={labelCls} htmlFor="db-acct-name">Account name</label>
            <input id="db-acct-name" required maxLength={80} className={inputCls} value={acct.name} onChange={(e) => setAcct({ ...acct, name: e.target.value })} placeholder="Name it as you use it" /></div>
          <div><label className={labelCls} htmlFor="db-acct-cat">Category</label>
            <select aria-label="Account category" id="db-acct-cat" className={inputCls} value={acct.category} onChange={(e) => setAcct({ ...acct, category: e.target.value })}>
              {cats.map((c) => <option key={c} value={c}>{catLabel[c]}</option>)}
            </select></div>
          <div className="flex items-end"><button type="submit" disabled={!!busy} className={ghostCls}>Add account</button></div>
        </form>
      </section>

      <div className="space-y-5">
        <section aria-label="Book settings" className={cardCls}>
          <h2 className="font-serif text-xl font-bold">Book settings</h2>
          <p className="mt-1 text-xs text-[#5b6a8c]">Your currency and tax label, stated by you. Concord assumes no locale, currency or tax regime.</p>
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); act('Saving settings', async () => {
            await run('book-settings-set', { currency: settings.currency.trim().toUpperCase() || null, taxLabel: settings.taxLabel || null, bookName: settings.bookName || null });
            return 'Book settings saved — server confirmed.';
          }); }}>
            <div><label className={labelCls} htmlFor="db-book-name">Book name (optional)</label>
              <input id="db-book-name" className={inputCls} value={settings.bookName} onChange={(e) => setSettings({ ...settings, bookName: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className={labelCls} htmlFor="db-currency">Currency (ISO)</label>
                <input id="db-currency" className={inputCls} maxLength={3} placeholder="e.g. USD" value={settings.currency}
                  onChange={(e) => setSettings({ ...settings, currency: e.target.value.toUpperCase() })} /></div>
              <div><label className={labelCls} htmlFor="db-taxlabel">Tax label</label>
                <input id="db-taxlabel" className={inputCls} placeholder="e.g. Sales tax" value={settings.taxLabel}
                  onChange={(e) => setSettings({ ...settings, taxLabel: e.target.value })} /></div>
            </div>
            <button type="submit" disabled={!!busy} className={ghostCls}>Save settings</button>
          </form>
        </section>

        <section aria-label="Period close" className={cardCls}>
          <h2 className="font-serif text-xl font-bold">Period close</h2>
          <p className="mt-1 text-xs text-[#5b6a8c]">
            {ov?.lockedThrough ? <>Locked through <strong>{ov.lockedThrough}</strong>. Posting into closed dates is refused.</> : 'No period closed yet. Closing locks posting into dates up to the close date.'}
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div><label className={labelCls} htmlFor="db-close-date">Close through</label>
              <input id="db-close-date" type="date" className={inputCls} value={closeDate} onChange={(e) => setCloseDate(e.target.value)} /></div>
            <div><label className={labelCls} htmlFor="db-close-note">Note (optional)</label>
              <input id="db-close-note" className={inputCls} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} /></div>
          </div>
          <button type="button" disabled={!!busy || !closeDate} className={`${ghostCls} mt-3`}
            onClick={() => act('Closing period', async () => {
              const r = await run('period-close', { throughDate: closeDate, note: closeNote });
              return `Period closed through ${r.period.throughDate} (${r.period.entriesInPeriod} entries in book to that date) — server confirmed.`;
            })}>
            <Lock className="h-4 w-4" /> Close period
          </button>
          {(ov?.periods || []).length > 0 && (
            <ul className="mt-3 space-y-2 text-sm">
              {(ov.periods as Any[]).map((p) => (
                <li key={p.id} className="rounded-lg bg-white/55 px-3 py-2">
                  <span className="font-mono">{p.throughDate}</span> · {p.status}
                  {p.note ? ` · ${p.note}` : ''}{p.reopenReason ? ` · reopened: ${p.reopenReason}` : ''}
                  {p.status === 'closed' && (
                    <span className="mt-2 flex gap-2">
                      <input aria-label={`Reason to reopen through ${p.throughDate}`} className={inputCls} placeholder="Reason to reopen (required)"
                        value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
                      <button type="button" disabled={!!busy || !reopenReason.trim()} className={`${ghostCls} shrink-0`}
                        onClick={() => act('Reopening period', async () => {
                          await run('period-reopen', { throughDate: p.throughDate, reason: reopenReason });
                          setReopenReason('');
                          return `Period through ${p.throughDate} reopened with reason recorded.`;
                        })}>
                        <Unlock className="h-4 w-4" /> Reopen
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label="Imports" className={cardCls}>
          <h2 className="font-serif text-xl font-bold">Bring work in</h2>
          <p className="mt-1 text-xs text-[#5b6a8c]">Finance transactions and Trades invoices import once, with a source link on every entry. Nothing double-posts; unmapped categories are skipped, never guessed.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} className={ghostCls}
              onClick={() => act('Loading Finance preview', async () => { setFinPrev(await run('finance-import-preview')); })}>
              Finance transactions{ov?.financePending ? ` (${ov.financePending} pending)` : ''}
            </button>
            <button type="button" disabled={!!busy} className={ghostCls}
              onClick={() => act('Loading Trades preview', async () => { setTradesPrev(await run('trades-invoice-import-preview')); })}>
              Trades invoices{ov?.tradesPending ? ` (${ov.tradesPending} pending)` : ''}
            </button>
          </div>
          {finPrev && (
            <div className="mt-3 space-y-2 text-sm">
              <p>{finPrev.pending.length} pending · {finPrev.alreadyImportedCount} already imported. {finPrev.note}</p>
              {finPrev.pending.slice(0, 8).map((t: Any) => (
                <div key={t.id} className="flex justify-between gap-2 rounded bg-white/55 px-2.5 py-1.5">
                  <span className="min-w-0 truncate"><span className="font-mono text-xs">{t.date}</span> {t.description} <span className="text-[#5b6a8c]">({t.category}, {t.source})</span></span>
                  <span className="font-mono tabular-nums">{fmt(t.amount)}</span>
                </div>
              ))}
              {finPrev.categories.map((cat: string) => (
                <div key={cat} className="grid grid-cols-[1fr_1fr] items-center gap-2">
                  <label className={labelCls} htmlFor={`db-map-${cat}`}>{cat} → account</label>
                  <select aria-label={`Account for Finance category ${cat}`} id={`db-map-${cat}`} className={inputCls} value={mapping[cat] || ''}
                    onChange={(e) => setMapping({ ...mapping, [cat]: e.target.value })}>
                    <option value="">Skip — do not import</option>
                    {accounts.filter((a: Any) => !a.archived).map((a: Any) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                  </select>
                </div>
              ))}
              <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                <div><label className={labelCls} htmlFor="db-cash-acct">Cash account</label>
                  <select aria-label="Cash account for Finance import" id="db-cash-acct" className={inputCls} value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)}>
                    {accounts.filter((a: Any) => a.category === 'asset' && !a.archived).map((a: Any) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                  </select></div>
                <button type="button" disabled={!!busy || !finPrev.pending.length} className={primaryCls}
                  onClick={() => act('Importing Finance transactions', async () => {
                    const clean = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v));
                    const r = await run('finance-import', { cashAccountId, mapping: clean });
                    setFinPrev(await run('finance-import-preview'));
                    return `Imported ${r.imported}, already in book ${r.deduped}, skipped ${r.skipped.length}${r.skipped.length ? ` (${r.skipped.map((x: Any) => x.reason).slice(0, 2).join('; ')})` : ''}.`;
                  })}>Import mapped</button>
              </div>
            </div>
          )}
          {tradesPrev && (
            <div className="mt-3 space-y-2 text-sm">
              <p>{tradesPrev.pending.length} pending of {tradesPrev.total} Trades invoice(s). {tradesPrev.note}</p>
              {tradesPrev.pending.slice(0, 8).map((i: Any) => (
                <div key={i.id} className="flex justify-between gap-2 rounded bg-white/55 px-2.5 py-1.5">
                  <span className="min-w-0 truncate"><span className="font-mono text-xs">{i.date}</span> {i.number} {i.customerName} · {i.status}</span>
                  <span className="font-mono tabular-nums">{fmt(i.total)}</span>
                </div>
              ))}
              <button type="button" disabled={!!busy || !tradesPrev.pending.length} className={primaryCls}
                onClick={() => act('Importing Trades invoices', async () => {
                  const r = await run('trades-invoice-import', { invoiceIds: tradesPrev.pending.map((i: Any) => i.id) });
                  setTradesPrev(await run('trades-invoice-import-preview'));
                  return `Imported ${r.imported}, already in book ${r.deduped}, skipped ${r.skipped.length}.`;
                })}>Import invoices</button>
            </div>
          )}
        </section>

        {(ov?.audit || []).length > 0 && (
          <section aria-label="Recent audit" className={cardCls}>
            <h2 className="font-serif text-xl font-bold">Audit trail</h2>
            <ul className="mt-2 space-y-1.5 text-xs text-[#33436e]">
              {(ov.audit as Any[]).slice(0, 12).map((a) => (
                <li key={a.id}><span className="font-mono">{String(a.at || '').slice(0, 10)}</span> · {a.summary}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function EntriesRoom({ entries, allCount, accounts, fmt, act, busy, search, setSearch, lockedThrough }: Any) {
  const [form, setForm] = useState({ date: today(), memo: '' });
  const [lines, setLines] = useState([{ accountId: '', debit: '', credit: '', memo: '' }, { accountId: '', debit: '', credit: '', memo: '' }]);
  const [reverseFor, setReverseFor] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const td = lines.reduce((n, l) => n + (Number(l.debit) || 0), 0);
  const tc = lines.reduce((n, l) => n + (Number(l.credit) || 0), 0);
  const diff = Math.round((td - tc) * 100) / 100;
  const balanced = Math.abs(diff) <= 0.01 && td > 0;
  const complete = lines.every((l) => l.accountId && ((Number(l.debit) > 0) !== (Number(l.credit) > 0)));

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
      <section aria-label="Journal entries" className="overflow-hidden rounded-xl border border-[#d8cba3] bg-[#fbf7ea] shadow-[0_2px_10px_rgba(29,42,74,0.06)]">
        <div className="flex flex-wrap items-center gap-3 border-b border-[#d8cba3] px-4 py-3">
          <h2 className="font-serif text-xl font-bold">Entries</h2>
          <span className="text-xs text-[#5b6a8c]">Showing {entries.length} of {allCount} posted · newest first</span>
          <label className="relative ml-auto w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5b6a8c]" />
            <input aria-label="Search entries" className={`${inputCls} pl-9`} placeholder="Search memo, account, JE-…"
              value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
        {entries.length === 0 ? (
          <div className="p-4"><Empty>{allCount === 0
            ? 'No entries yet. Post your first balanced entry on the right, or import Finance transactions / Trades invoices from Books. Nothing here is pre-filled.'
            : 'No entries match that search.'}</Empty></div>
        ) : (
          <div className="max-h-[720px] overflow-y-auto bg-[repeating-linear-gradient(#fbf7ea,#fbf7ea_31px,#e9dfc2_32px)]">
            {entries.map((e: Any) => (
              <article key={e.id} className="border-b border-[#d8cba3] px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-mono text-sm font-bold">{e.number}</span>
                  <span className="font-mono text-xs text-[#5b6a8c]">{e.date}</span>
                  <span className="min-w-[10rem] flex-1 break-words font-medium">{e.memo || '(no memo)'}</span>
                  {e.status === 'reversed' && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900">Reversed — original kept</span>}
                  {e.reversalOf && <span className="rounded-full bg-[#e7dcbc] px-2 py-0.5 text-[11px] font-semibold">Reversing correction</span>}
                  {e.reconciledTxnId && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900"><Check className="h-3 w-3" /> Reconciled</span>}
                  <span className="text-[11px] text-[#5b6a8c]">{({ daybook: 'Day Book', 'daybook-reversal': 'Reversal', 'finance-transaction': 'From Finance', 'trades-invoice': 'From Trades invoice', 'trades-invoice-payment': 'From Trades payment', 'bank-categorize': 'From statement line' } as Record<string, string>)[e.source] || e.source}</span>
                  {!e.reversedBy && (
                    <button type="button" disabled={!!busy} className="inline-flex min-h-8 items-center gap-1 rounded px-2 text-xs underline-offset-2 hover:underline disabled:opacity-45"
                      onClick={() => { setReverseFor(reverseFor === e.id ? null : e.id); setReverseReason(''); }}>
                      <Undo2 className="h-3.5 w-3.5" /> Reverse
                    </button>
                  )}
                </div>
                {reverseFor === e.id && (
                  <form className="mt-2 flex gap-2" onSubmit={(ev) => { ev.preventDefault(); act('Posting reversal', async () => {
                    const r = await run('je-reverse', { entryId: e.id, reason: reverseReason, date: today() });
                    setReverseFor(null);
                    return `${r.entry.number} posted reversing ${e.number}. Original stays in the book.`;
                  }); }}>
                    <input aria-label="Reason for reversal" required className={inputCls} placeholder="Reason for this correction (required)"
                      value={reverseReason} onChange={(ev) => setReverseReason(ev.target.value)} />
                    <button type="submit" disabled={!!busy || !reverseReason.trim()} className={`${primaryCls} shrink-0`}>Post reversal</button>
                  </form>
                )}
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-[#5b6a8c]">
                      <th className="py-1 pr-2 font-semibold">Account</th>
                      <th className="w-24 py-1 pr-2 text-right font-semibold sm:w-32">Debit</th>
                      <th className="w-24 py-1 text-right font-semibold sm:w-32">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(e.lines || []).map((l: Any, i: number) => (
                      <tr key={i} className="border-t border-[#efe6cc]">
                        <td className="py-1 pr-2"><span className="font-mono text-xs text-[#5b6a8c]">{l.accountCode}</span> {l.accountName}{l.memo ? <span className="text-[#5b6a8c]"> — {l.memo}</span> : ''}</td>
                        <td className="py-1 pr-2 text-right font-mono tabular-nums">{l.debit ? fmt(l.debit) : ''}</td>
                        <td className="py-1 text-right font-mono tabular-nums">{l.credit ? fmt(l.credit) : ''}</td>
                      </tr>
                    ))}
                    <tr className="border-t-2 border-double border-[#1d2a4a] font-semibold [border-top-style:double]">
                      <td className="py-1 pr-2 text-xs uppercase tracking-wide">Totals</td>
                      <td className="py-1 pr-2 text-right font-mono tabular-nums">{fmt(e.totalDebit)}</td>
                      <td className="py-1 text-right font-mono tabular-nums">{fmt(e.totalCredit)}</td>
                    </tr>
                  </tbody>
                </table>
              </article>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Post a journal entry" className={`${cardCls} h-fit`}>
        <h2 className="font-serif text-xl font-bold">Post an entry</h2>
        <p className="mt-1 text-xs text-[#5b6a8c]">Debits must equal credits. The server refuses unbalanced postings{lockedThrough ? ` and anything dated on or before ${lockedThrough} (closed)` : ''}.</p>
        <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); act('Posting entry', async () => {
          const r = await run('je-post', {
            date: form.date, memo: form.memo, source: 'daybook',
            lines: lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: l.memo })),
          });
          setForm({ date: today(), memo: '' });
          setLines([{ accountId: '', debit: '', credit: '', memo: '' }, { accountId: '', debit: '', credit: '', memo: '' }]);
          return `${r.entry.number} posted and balanced at ${fmt(r.entry.totalDebit)} — server confirmed.`;
        }); }}>
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <div><label className={labelCls} htmlFor="db-je-date">Date</label>
              <input id="db-je-date" type="date" required className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
            <div><label className={labelCls} htmlFor="db-je-memo">Memo</label>
              <input id="db-je-memo" className={inputCls} placeholder="What happened, in your words" value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} /></div>
          </div>
          {lines.map((l, i) => (
            <fieldset key={i} className="rounded-lg bg-white/55 p-2.5">
              <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[#5b6a8c]">Line {i + 1}</legend>
              <label className={labelCls} htmlFor={`db-line-acct-${i}`}>Account</label>
              <select aria-label={`Account for line ${i + 1}`} id={`db-line-acct-${i}`} required className={inputCls} value={l.accountId}
                onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, accountId: e.target.value } : x))}>
                <option value="">Choose account…</option>
                {accounts.map((a: Any) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div><label className={labelCls} htmlFor={`db-line-dr-${i}`}>Debit</label>
                  <input id={`db-line-dr-${i}`} type="number" min="0" step="0.01" inputMode="decimal" className={`${inputCls} text-right font-mono`} value={l.debit}
                    onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, debit: e.target.value } : x))} /></div>
                <div><label className={labelCls} htmlFor={`db-line-cr-${i}`}>Credit</label>
                  <input id={`db-line-cr-${i}`} type="number" min="0" step="0.01" inputMode="decimal" className={`${inputCls} text-right font-mono`} value={l.credit}
                    onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, credit: e.target.value } : x))} /></div>
              </div>
              {lines.length > 2 && (
                <button type="button" className="mt-1 inline-flex min-h-8 items-center gap-1 rounded px-2 text-xs hover:underline"
                  onClick={() => setLines(lines.filter((_, j) => j !== i))}><X className="h-3.5 w-3.5" /> Remove line</button>
              )}
            </fieldset>
          ))}
          <button type="button" className={ghostCls}
            onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '', memo: '' }])}>Add line</button>
          <div className={`rounded-lg px-3 py-2 font-mono text-sm tabular-nums ${balanced ? 'bg-emerald-50 text-emerald-950' : td + tc === 0 ? 'bg-white/60 text-[#33436e]' : 'bg-red-50 text-red-900'}`} role="status">
            {td + tc === 0
              ? 'Add debit and credit lines — they must be equal to post.'
              : <>Debits {fmt(td)} · Credits {fmt(tc)}{balanced ? ' · Balanced' : ` · Unbalanced — difference ${fmt(Math.abs(diff))}`}</>}
          </div>
          <button type="submit" disabled={!!busy || !balanced || !complete} className={`${primaryCls} w-full justify-center`}>
            Post entry
          </button>
          {!balanced && td + tc > 0 && <p className="text-xs text-red-900">Posting stays disabled until debits equal credits — the server would refuse it anyway.</p>}
        </form>
      </section>
    </div>
  );
}

function ReconcileRoom({ bankTxns, suggest, progress, accounts, fmt, act, busy }: Any) {
  const [form, setForm] = useState({ description: '', amount: '', date: today(), bankRef: '' });
  const [csv, setCsv] = useState('');
  const [catChoice, setCatChoice] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const suggestions: Any[] = suggest?.suggestions || [];
  const sugByTxn = new Map(suggestions.map((s) => [s.txnId, s]));
  const visible = bankTxns.filter((t: Any) => {
    const state = t.accountId ? 'categorized' : t.matchedEntryId ? 'matched' : 'unmatched';
    if (filter !== 'all' && state !== filter) return false;
    if (q && !`${t.description} ${t.bankRef || ''} ${t.date}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-5">
      <section aria-label="Reconcile progress" className={cardCls}>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="font-serif text-xl font-bold">Reconcile</h2>
          <span className="text-sm">{progress.matched} matched · {progress.unmatched} unmatched · {progress.total} statement lines
            {progress.pct != null ? ` · ${progress.pct}%` : ''}</span>
          <span className="text-xs text-[#5b6a8c]">Suggestions match exact amount and sign only. Nothing matches itself — you confirm every tick.</span>
        </div>
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-[#e7dcbc]" role="progressbar"
          aria-valuenow={progress.pct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label="Reconciled share of statement lines">
          <div className="h-full bg-[#1d2a4a] transition-all motion-reduce:transition-none" style={{ width: `${progress.pct ?? 0}%` }} />
        </div>
        {suggestions.length > 0 && (
          <ul className="mt-4 space-y-2">
            {suggestions.map((s) => (
              <li key={s.txnId} className="flex flex-wrap items-center gap-3 rounded-lg bg-white/60 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  Suggested: statement <strong>{fmt(s.amount)}</strong> on {s.txnDate} ↔ <strong>{s.entryNumber}</strong> dated {s.entryDate}
                  <span className="block text-xs text-[#5b6a8c]">Basis: {s.basis}</span>
                </span>
                <button type="button" disabled={!!busy} className={primaryCls}
                  onClick={() => act('Confirming match', async () => {
                    await run('reconcile-confirm', { txnId: s.txnId, entryId: s.entryId });
                    return `Matched to ${s.entryNumber} — tick recorded, server confirmed.`;
                  })}>
                  <Check className="h-4 w-4" /> Confirm match
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
        <section aria-label="Statement lines" className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-serif text-lg font-bold">Statement lines</h2>
            <div className="ml-auto flex flex-wrap gap-1" role="group" aria-label="Filter statement lines">
              {['all', 'unmatched', 'matched', 'categorized'].map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                  className={`min-h-9 rounded-full px-3 text-xs capitalize focus:outline-none focus:ring-2 focus:ring-[#1d2a4a] ${filter === f ? 'bg-[#1d2a4a] font-semibold text-[#f7f1df]' : 'hover:bg-white/70'}`}>{f}</button>
              ))}
            </div>
            <label className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5b6a8c]" />
              <input aria-label="Search statement lines" className={`${inputCls} pl-9`} placeholder="Search lines…"
                value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          {visible.length === 0 ? (
            <div className="mt-3"><Empty>{bankTxns.length === 0
              ? 'No statement lines yet. Add one or paste CSV rows on the right — each line needs its real date, description and signed amount (money out negative).'
              : 'No statement lines in this view.'}</Empty></div>
          ) : (
            <ul className="mt-3 divide-y divide-[#e7dcbc]">
              {visible.map((t: Any) => {
                const state = t.accountId ? 'categorized' : t.matchedEntryId ? 'matched' : 'unmatched';
                return (
                  <li key={t.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      {state !== 'unmatched'
                        ? <Check aria-label="Reconciled" className="h-4 w-4 shrink-0 self-center text-emerald-800" />
                        : <span aria-hidden className="inline-block h-4 w-4 shrink-0 self-center rounded-full border border-[#b9a978]" />}
                      <span className="font-mono text-xs text-[#5b6a8c]">{t.date}{t.dateAssumedToday ? ' (recorded today)' : ''}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{t.description}</span>
                      <span className="font-mono tabular-nums">{fmt(t.amount)}</span>
                      <span className="rounded-full bg-[#e7dcbc] px-2 py-0.5 text-[11px] font-semibold capitalize">{state}</span>
                      <span className="text-[11px] text-[#5b6a8c]">{t.source || 'manual-import'}{t.bankRef ? ` · ${t.bankRef}` : ''}</span>
                    </div>
                    {state === 'unmatched' && (
                      <div className="mt-2 flex flex-wrap items-end gap-2 pl-7">
                        <div className="min-w-52 flex-1">
                          <label className={labelCls} htmlFor={`db-cat-${t.id}`}>Or categorize into account (posts an entry)</label>
                          <select aria-label={`Categorize ${t.description} into account`} id={`db-cat-${t.id}`} className={inputCls} value={catChoice[t.id] || ''}
                            onChange={(e) => setCatChoice({ ...catChoice, [t.id]: e.target.value })}>
                            <option value="">Choose account…</option>
                            {accounts.map((a: Any) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                          </select>
                        </div>
                        <button type="button" disabled={!!busy || !catChoice[t.id]} className={ghostCls}
                          onClick={() => act('Categorizing line', async () => {
                            const r = await run('bank-feeds-categorize', { txnId: t.id, accountId: catChoice[t.id] });
                            return `Categorized — ${r.entry.number} posted balanced at ${fmt(Math.abs(t.amount))}.`;
                          })}>Categorize</button>
                        {sugByTxn.has(t.id) && <span className="text-xs text-[#5b6a8c]">A suggested match is waiting above.</span>}
                      </div>
                    )}
                    {state === 'matched' && !t.accountId && (
                      <div className="mt-1.5 pl-7">
                        <button type="button" disabled={!!busy} className="min-h-8 rounded px-2 text-xs underline-offset-2 hover:underline disabled:opacity-45"
                          onClick={() => act('Unmatching line', async () => {
                            await run('reconcile-unmatch', { txnId: t.id });
                            return 'Unmatched. The journal entry itself is untouched.';
                          })}>Unmatch</button>
                      </div>
                    )}
                    {state === 'categorized' && (
                      <div className="mt-1.5 pl-7">
                        <button type="button" disabled={!!busy} className="min-h-8 rounded px-2 text-xs underline-offset-2 hover:underline disabled:opacity-45"
                          onClick={() => act('Uncategorizing line', async () => {
                            const r = await run('bank-feeds-uncategorize', { txnId: t.id, date: today() });
                            return `Uncategorized by reversing entry ${r.reversal?.number || ''} — original kept in the book.`;
                          })}>Uncategorize (posts a reversal)</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="space-y-5">
          <section aria-label="Add statement line" className={cardCls}>
            <h2 className="font-serif text-lg font-bold">Add a statement line</h2>
            <p className="mt-1 text-xs text-[#5b6a8c]">Signed amount: money in positive, money out negative. Source is recorded as manual import — not claimed as a bank sync.</p>
            <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); act('Adding statement line', async () => {
              const r = await run('bank-feeds-import', { description: form.description, amount: Number(form.amount), date: form.date, bankRef: form.bankRef, source: 'manual-import' });
              if (!r.count) throw new Error(r.rejected?.[0]?.reason || 'Line was not imported (duplicate?)');
              setForm({ description: '', amount: '', date: today(), bankRef: '' });
              return 'Statement line added — server confirmed.';
            }); }}>
              <div><label className={labelCls} htmlFor="db-stmt-desc">Description</label>
                <input id="db-stmt-desc" required className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-2">
                <div><label className={labelCls} htmlFor="db-stmt-amt">Signed amount</label>
                  <input id="db-stmt-amt" required type="number" step="0.01" inputMode="decimal" className={`${inputCls} text-right font-mono`} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
                <div><label className={labelCls} htmlFor="db-stmt-date">Date</label>
                  <input id="db-stmt-date" required type="date" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
              </div>
              <div><label className={labelCls} htmlFor="db-stmt-ref">Bank reference (optional, dedupes)</label>
                <input id="db-stmt-ref" className={inputCls} value={form.bankRef} onChange={(e) => setForm({ ...form, bankRef: e.target.value })} /></div>
              <button type="submit" disabled={!!busy} className={ghostCls}>Add line</button>
            </form>
          </section>
          <section aria-label="Paste statement CSV" className={cardCls}>
            <h2 className="font-serif text-lg font-bold">Paste statement CSV</h2>
            <p className="mt-1 text-xs text-[#5b6a8c]">One row per line: <span className="font-mono">date,description,amount,reference</span>. Duplicates skip, bad rows are reported — never silently dropped.</p>
            <label className={labelCls} htmlFor="db-csv">CSV rows</label>
            <textarea id="db-csv" rows={6} className={`${inputCls} font-mono text-xs`} value={csv} onChange={(e) => setCsv(e.target.value)}
              placeholder={'YYYY-MM-DD,description,signed amount,bank reference'} />
            <button type="button" disabled={!!busy || !csv.trim()} className={`${ghostCls} mt-2`}
              onClick={() => act('Importing statement CSV', async () => {
                const txns = csv.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
                  const parts = line.split(',');
                  const amount = Number(parts[parts.length - (parts.length > 3 ? 2 : 1)]);
                  const bankRef = parts.length > 3 ? parts[parts.length - 1].trim() : '';
                  return { date: parts[0]?.trim(), description: parts.slice(1, parts.length > 3 ? -2 : -1).join(',').trim(), amount, bankRef };
                });
                const r = await run('bank-feeds-import', { txns, source: 'statement-import' });
                setCsv('');
                return `Imported ${r.count}, duplicates skipped ${r.deduped}, rejected ${r.rejected.length}${r.rejected.length ? ` (${r.rejected.map((x: Any) => `row ${x.index + 1}: ${x.reason}`).join('; ')})` : ''}.`;
              })}>Import CSV rows</button>
          </section>
        </div>
      </div>
    </div>
  );
}

function ReportsRoom({ report, range, setRange, fmt, act, busy, balanceSheet, setBalanceSheet, run, currency }: Any) {
  const tiles = report ? [
    { label: 'Money in (cash)', value: report.moneyIn },
    { label: 'Money out (cash)', value: report.moneyOut },
    { label: "What's left", value: report.whatsLeft },
    { label: 'Closing cash', value: report.closingCash },
    { label: 'Revenue', value: report.revenue },
    { label: 'Expenses + COGS', value: (report.expenses || 0) + (report.cogs || 0) },
    { label: 'Net income', value: report.netIncome },
  ] : [];
  return (
    <div className="space-y-5">
      <section aria-label="Report period" className={cardCls}>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <h2 className="font-serif text-xl font-bold">Reports</h2>
            <p className="mt-1 max-w-xl text-xs text-[#5b6a8c]">{report?.basis || 'Computed from posted journal entries only.'}
              {currency ? ` Currency ${currency} from your book settings.` : ' Currency not set — plain amounts.'}</p>
          </div>
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <div><label className={labelCls} htmlFor="db-rep-start">From</label>
              <input id="db-rep-start" type="date" className={inputCls} value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} /></div>
            <div><label className={labelCls} htmlFor="db-rep-end">To</label>
              <input id="db-rep-end" type="date" className={inputCls} value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} /></div>
            <button type="button" disabled={!!busy} className={ghostCls}
              onClick={() => act('Loading balance sheet', async () => {
                setBalanceSheet(await run('balance-sheet-compute', { asOf: range.end }));
                return `Balance sheet as of ${range.end} loaded from the journal.`;
              })}>Balance sheet</button>
          </div>
        </div>
        {report && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
              {tiles.map((t) => (
                <div key={t.label} className="rounded-lg bg-white/60 px-3 py-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5b6a8c]">{t.label}</div>
                  <div className={`mt-0.5 font-mono text-lg tabular-nums ${t.value < 0 ? 'text-red-900' : ''}`}>{fmt(t.value)}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm">
              Opening cash {fmt(report.openingCash)} + money in {fmt(report.moneyIn)} − money out {fmt(report.moneyOut)} = closing cash <strong>{fmt(report.closingCash)}</strong>.
              {' '}{report.entryCount} entr{report.entryCount === 1 ? 'y' : 'ies'} dated in period.
              {' '}Expenses are {report.expensePctOfRevenue == null ? 'not shown as a % — revenue is not positive in this period' : `${report.expensePctOfRevenue}% of revenue`};
              net margin {report.netMarginPct == null ? 'not shown for the same reason' : `${report.netMarginPct}%`}.
            </p>
          </>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-label="Account activity" className={cardCls}>
          <h2 className="font-serif text-lg font-bold">Account activity in period</h2>
          {!report?.lines?.length ? <div className="mt-3"><Empty>No journal activity dated in this period. The report is honestly zero — nothing is estimated.</Empty></div> : (
            <table className="mt-3 w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-[#5b6a8c]">
                <th className="py-1 pr-2">Account</th><th className="w-28 py-1 pr-2 text-right">Debit</th>
                <th className="w-28 py-1 pr-2 text-right">Credit</th><th className="w-28 py-1 text-right">Balance</th></tr></thead>
              <tbody>
                {report.lines.map((l: Any) => (
                  <tr key={l.id} className="border-t border-[#efe6cc]">
                    <td className="py-1.5 pr-2"><span className="font-mono text-xs text-[#5b6a8c]">{l.code}</span> {l.name}</td>
                    <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{fmt(l.debit)}</td>
                    <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{fmt(l.credit)}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{fmt(l.balance)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-double border-[#1d2a4a] font-semibold">
                  <td className="py-1.5 pr-2 text-xs uppercase tracking-wide">Totals</td>
                  <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{fmt(report.lines.reduce((n: number, l: Any) => n + l.debit, 0))}</td>
                  <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{fmt(report.lines.reduce((n: number, l: Any) => n + l.credit, 0))}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{fmt(report.lines.reduce((n: number, l: Any) => n + l.balance, 0))}</td>
                </tr>
              </tbody>
            </table>
          )}
        </section>
        <section aria-label="Balance sheet" className={cardCls}>
          <h2 className="font-serif text-lg font-bold">Balance sheet</h2>
          {!balanceSheet ? <p className="mt-2 text-sm text-[#5b6a8c]">Load it for the period end date above. Assets must equal liabilities + equity from the journal — if they do not, the difference is named, never plugged.</p> : (
            <div className="mt-3 space-y-3 text-sm">
              {(['assets', 'liabilities', 'equity'] as const).map((k) => (
                <div key={k}>
                  <div className="flex justify-between border-b border-[#1d2a4a]/40 pb-1">
                    <span className="text-xs font-bold uppercase tracking-wider">{k}</span>
                    <span className="font-mono tabular-nums">{fmt(balanceSheet.totals[k])}</span>
                  </div>
                  <ul className="divide-y divide-[#efe6cc]">
                    {(balanceSheet[k] || []).map((a: Any) => (
                      <li key={a.id} className="flex justify-between py-1.5">
                        <span><span className="font-mono text-xs text-[#5b6a8c]">{a.code}</span> {a.name}</span>
                        <span className="font-mono tabular-nums">{fmt(a.balance)}</span>
                      </li>
                    ))}
                    {(balanceSheet[k] || []).length === 0 && <li className="py-1.5 text-[#5b6a8c]">None recorded.</li>}
                  </ul>
                </div>
              ))}
              <p className={balanceSheet.balanced ? 'text-emerald-900' : 'font-semibold text-red-900'} role="status">
                {balanceSheet.balanced
                  ? `Balanced as of ${balanceSheet.asOf}: assets = liabilities + equity.`
                  : `Out of balance as of ${balanceSheet.asOf} by ${fmt(Math.abs(balanceSheet.imbalance))} — shown plainly, not plugged.`}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function TaxPackRoom({ taxPack, taxYear, setTaxYear, fmt, act, busy, taxCodes }: Any) {
  const [code, setCode] = useState({ name: '', rate: '' });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const years = Array.from({ length: 6 }, (_, i) => new Date().getUTCFullYear() - i);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
      <section aria-label="Tax pack checklist" className={cardCls}>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <h2 className="font-serif text-xl font-bold">Tax Pack</h2>
            <p className="mt-1 max-w-xl text-xs text-[#5b6a8c]">{taxPack?.disclaimer}</p>
          </div>
          <div className="ml-auto">
            <label className={labelCls} htmlFor="db-tax-year">Year</label>
            <select aria-label="Tax pack year" id="db-tax-year" className={inputCls} value={taxYear} onChange={(e) => setTaxYear(Number(e.target.value))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        </div>
        {taxPack && (
          <>
            <p className="mt-3 text-sm"><strong>{taxPack.gathered} gathered · {taxPack.missing} missing</strong>
              {taxPack.taxLabel ? ` · Your tax label: ${taxPack.taxLabel}` : ' · No tax label set in Books — no regime assumed'}
              {' '}· Recorded sales-tax payable (account 2100): <span className="font-mono tabular-nums">{fmt(taxPack.recordedSalesTaxPayable)}</span></p>
            <ul className="mt-3 divide-y divide-[#e7dcbc]">
              {taxPack.items.map((i: Any) => (
                <li key={i.key} className="py-3 text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    {i.status === 'gathered'
                      ? <Check aria-label="Gathered" className="h-4 w-4 shrink-0 self-center text-emerald-800" />
                      : <span aria-hidden className="inline-block h-4 w-4 shrink-0 self-center rounded-full border border-[#b9a978]" />}
                    <span className="font-medium">{i.label}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${i.status === 'gathered' ? 'bg-emerald-100 text-emerald-900' : 'bg-[#e7dcbc]'}`}>{i.status}</span>
                    <span className="text-xs text-[#5b6a8c]">{i.detail}{i.note ? ` · Your note: ${i.note}` : ''}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 pl-7">
                    <input aria-label={`Note for ${i.label}`} className={`${inputCls} max-w-xs`} placeholder="Note (optional, e.g. folder name)"
                      value={notes[i.key] || ''} onChange={(e) => setNotes({ ...notes, [i.key]: e.target.value })} />
                    <button type="button" disabled={!!busy} className={ghostCls}
                      onClick={() => act('Marking tax pack item', async () => {
                        await run('tax-pack-mark', { year: taxYear, key: i.key, status: i.status === 'gathered' ? 'missing' : 'gathered', note: notes[i.key] || '' });
                        return `${i.label} marked ${i.status === 'gathered' ? 'missing' : 'gathered'} for ${taxYear} — your mark, recorded.`;
                      })}>
                      Mark {i.status === 'gathered' ? 'missing' : 'gathered'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-label="Your tax codes" className={`${cardCls} h-fit`}>
        <h2 className="font-serif text-lg font-bold">Your tax codes</h2>
        <p className="mt-1 text-xs text-[#5b6a8c]">Codes and rates you define for your own records. Concord supplies no rates and assumes no tax regime.</p>
        {taxCodes.length === 0
          ? <div className="mt-3"><Empty>No tax codes defined. Add one only if it matches how you actually record tax.</Empty></div>
          : (
            <ul className="mt-3 divide-y divide-[#e7dcbc] text-sm">
              {taxCodes.map((t: Any) => (
                <li key={t.id} className="flex min-h-10 items-center gap-3 py-1.5">
                  <span className="flex-1">{t.name}</span>
                  <span className="font-mono tabular-nums">{t.rate}%</span>
                  <button type="button" disabled={!!busy} className="rounded px-2 py-1 text-xs underline-offset-2 hover:underline disabled:opacity-45"
                    onClick={() => act('Deleting tax code', async () => {
                      await run('tax-code-delete', { id: t.id });
                      return `Tax code ${t.name} deleted. Posted entries are unchanged.`;
                    })}>Delete</button>
                </li>
              ))}
            </ul>
          )}
        <form className="mt-4 grid gap-2 border-t border-[#d8cba3] pt-4" onSubmit={(e) => { e.preventDefault(); act('Adding tax code', async () => {
          await run('tax-code-create', { name: code.name, rate: Number(code.rate) });
          setCode({ name: '', rate: '' });
          return `Tax code ${code.name} at ${code.rate}% recorded as you stated it.`;
        }); }}>
          <div><label className={labelCls} htmlFor="db-taxcode-name">Name</label>
            <input id="db-taxcode-name" required className={inputCls} value={code.name} onChange={(e) => setCode({ ...code, name: e.target.value })} placeholder="As it appears on your records" /></div>
          <div><label className={labelCls} htmlFor="db-taxcode-rate">Rate % (your figure)</label>
            <input id="db-taxcode-rate" required type="number" min="0" max="100" step="0.001" inputMode="decimal" className={`${inputCls} text-right font-mono`}
              value={code.rate} onChange={(e) => setCode({ ...code, rate: e.target.value })} /></div>
          <button type="submit" disabled={!!busy} className={ghostCls}>Add tax code</button>
        </form>
        <p className="mt-4 text-xs text-[#5b6a8c]">Deadlines live in <Link className="underline underline-offset-2" href="/lenses/calendar">Calendar</Link> — set them from your own notices; Concord invents no filing dates.</p>
      </section>
    </div>
  );
}
