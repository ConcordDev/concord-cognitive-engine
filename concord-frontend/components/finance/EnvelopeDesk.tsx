'use client';

/**
 * Finance — The Envelope Desk (approved look, Ramaj 2026-12-22).
 *
 * Money is OFF. No money moves here: bills are recorded as paid, goal
 * contributions are records, subscriptions are marked for review (Concord
 * cancels nothing with a merchant), holdings are records (no buy/sell/trade),
 * accounts are manual records or read-only Plaid-linked accounts (bank
 * passwords go to Plaid, never Concord; access tokens stay server-side,
 * encrypted, and are never returned to this client). An envelope fills only
 * from recorded transactions — a typed plan moves nothing. Estimates are
 * labelled with their assumptions and are not financial advice.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  LayoutDashboard, Mail, Receipt, Target, PieChart, Repeat, Calculator,
  Search, Plus, Trash2, Download, CalendarDays, Wallet, FolderOpen,
  BookOpen, Loader2, AlertTriangle, Check, Link2, RefreshCw, ShieldCheck,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'overview' | 'budgets' | 'bills' | 'goals' | 'investments' | 'subscriptions' | 'estimates';
const ROOMS: { id: Room; label: string; icon: typeof Mail }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'budgets', label: 'Budgets', icon: Mail },
  { id: 'bills', label: 'Bills', icon: Receipt },
  { id: 'goals', label: 'Goals', icon: Target },
  { id: 'investments', label: 'Investments', icon: PieChart },
  { id: 'subscriptions', label: 'Subscriptions', icon: Repeat },
  { id: 'estimates', label: 'Estimates', icon: Calculator },
];

const GREEN = '#14532d';
const INK = '#2b2118';
const CREAM = '#f7efe0';
const PAPER = '#fffaf0';
const BRASS = '#a87f35';
const WALNUT = '#3a2a1c';

type Rec = Record<string, any>;
const money = (n: unknown) => {
  const v = Number(n) || 0;
  return `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const pct = (n: unknown) => `${(Number(n) || 0).toFixed(1)}%`;

async function run<T = any>(action: string, input: Rec = {}): Promise<T> {
  const res = await lensRun<T>('finance', action, input);
  const d = res.data as any;
  // Dispatch puts the machine code in `error` and the human sentence in
  // `message` (e.g. FX_UNAVAILABLE) — always show the human words.
  if (!d?.ok) throw new Error(d?.message || d?.error || `${action} failed`);
  return d.result as T;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide" style={{ color: '#6b5636' }}>{label}</span>
      {children}
    </label>
  );
}
const inputCls = 'w-full min-w-0 rounded-lg border border-[#d8c9a8] bg-white px-3 py-2 text-sm text-[#2b2118] outline-none transition-shadow focus:border-[#14532d] focus:ring-2 focus:ring-[#14532d]/20';
const btnGreen = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-[#f7efe0] shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnWalnut = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-[#f7efe0] shadow-sm transition hover:brightness-125 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-[#d8c9a8] px-2.5 py-1.5 text-xs font-medium text-[#2b2118] bg-white transition hover:bg-[#f7efe0] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';

function Card({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border border-[#e3d5b8] p-4 shadow-[0_1px_2px_rgba(58,42,28,0.06),0_10px_30px_-18px_rgba(58,42,28,0.35)]" style={{ background: PAPER }}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold" style={{ color: INK }}>{title}</h2>
          {sub && <p className="mt-0.5 text-xs" style={{ color: '#6b5636' }}>{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#d8c9a8] bg-[#f7efe0] px-3 py-4 text-sm" style={{ color: '#6b5636' }}>{children}</p>;
}
function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const w = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#e8dcc0]" role="img" aria-label={label}>
      <div className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${w}%`, background: value > max && max > 0 ? '#b45309' : GREEN }} />
    </div>
  );
}

export default function EnvelopeDesk() {
  const [room, setRoom] = useState<Room>('overview');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [accounts, setAccounts] = useState<Rec[]>([]);
  const [acctTotals, setAcctTotals] = useState<Rec>({ totalAssets: 0, totalLiabilities: 0, netWorth: 0, count: 0 });
  const [envelopes, setEnvelopes] = useState<Rec[]>([]);
  const [envMonth, setEnvMonth] = useState('');
  const [monthlyIncome, setMonthlyIncome] = useState(0);
  const [bills, setBills] = useState<Rec[]>([]);
  const [reminders, setReminders] = useState<Rec[]>([]);
  const [goals, setGoals] = useState<Rec[]>([]);
  const [holdings, setHoldings] = useState<Rec[]>([]);
  const [holdingsTotal, setHoldingsTotal] = useState(0);
  const [txns, setTxns] = useState<Rec[]>([]);
  const [snapshots, setSnapshots] = useState<Rec[]>([]);
  const [subs, setSubs] = useState<Rec[] | null>(null);
  const [keptSubs, setKeptSubs] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [plaid, setPlaid] = useState<Rec | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const calls: [string, Rec][] = [
      ['accounts-list', {}], ['envelopes-list', {}], ['bills-list', {}],
      ['bill-reminders', { leadDays: 14 }], ['goals-list', {}], ['holdings-list', {}],
      ['transactions-list', { limit: 200 }], ['net-worth-history', { range: '5Y' }], ['plaid-status', {}],
    ];
    const settled = await Promise.allSettled(calls.map(([a, i]) => run(a, i)));
    const get = (i: number) => (settled[i].status === 'fulfilled' ? (settled[i] as any).value : null);
    const a = get(0); if (a) { setAccounts(a.accounts || []); setAcctTotals(a); }
    const e = get(1); if (e) { setEnvelopes(e.envelopes || []); setEnvMonth(e.month || ''); setMonthlyIncome(e.monthlyIncome || 0); }
    const b = get(2); if (b) setBills(b.bills || []);
    const r = get(3); if (r) setReminders(r.reminders || []);
    const g = get(4); if (g) setGoals(g.goals || []);
    const h = get(5); if (h) { setHoldings(h.holdings || []); setHoldingsTotal(h.totalValue || 0); }
    const t = get(6); if (t) setTxns(t.transactions || []);
    const s = get(7); if (s) setSnapshots(s.snapshots || []);
    const pl = get(8); if (pl) setPlaid(pl);
    const failed = settled.filter((x) => x.status === 'rejected');
    if (failed.length === calls.length) setError('Finance records could not be loaded. Check you are signed in, then reload.');
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = useCallback(async (fn: () => Promise<string>) => {
    setError(''); setNotice(''); setBusy(true);
    try { const msg = await fn(); await load(); if (msg) setNotice(msg); }
    catch (err: any) { setError(String(err?.message || err)); }
    finally { setBusy(false); }
  }, [load]);

  const groupedAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = accounts.filter((a) => !q || `${a.institution} ${a.name} ${a.kind}`.toLowerCase().includes(q));
    const groups: Record<string, Rec[]> = { Checking: [], Savings: [], Cards: [], Investments: [], Loans: [], Other: [] };
    for (const a of rows) {
      const k = a.kind === 'checking' ? 'Checking' : a.kind === 'savings' ? 'Savings'
        : a.kind === 'credit' ? 'Cards' : a.kind === 'investment' || a.kind === 'crypto' ? 'Investments'
        : a.kind === 'loan' || a.kind === 'mortgage' ? 'Loans' : 'Other';
      groups[k].push(a);
    }
    return groups;
  }, [accounts, search]);

  const allocation = useMemo(() => {
    const by: Record<string, number> = {};
    for (const h of holdings) by[h.assetClass || 'other'] = (by[h.assetClass || 'other'] || 0) + (Number(h.value) || 0);
    return Object.entries(by).sort((x, y) => y[1] - x[1])
      .map(([k, v]) => ({ k, v, share: holdingsTotal > 0 ? (v / holdingsTotal) * 100 : 0 }));
  }, [holdings, holdingsTotal]);

  const exportRecords = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      provenance: 'Finance Envelope Desk records you entered in Concord, plus read-only Plaid-linked records where labelled. No credentials, account masks, Plaid identifiers or tokens are included.',
      accounts: accounts.map(({ mask, plaidAccountId, plaidItemLocalId, accessTokenEnc, ...rest }: Rec) => rest),
      envelopes, bills, goals, holdings,
      transactions: txns.map(({ externalId, plaidTransactionId, plaidAccountId, accessTokenEnc, ...rest }: Rec) => rest),
      snapshots,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `finance-records-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      '# Finance Envelope Desk transaction export — records you entered or linked via Plaid. Account masks and tokens excluded.',
      `# Exported ${new Date().toISOString()}`,
      'date,description,amount,category,pending,source,account_id',
      ...txns.map((t) => [t.date, t.description, t.amount, t.category, t.pending ? 'pending' : 'posted', t.sourceLabel || t.source || 'manual record', t.accountId || ''].map(esc).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `finance-transactions-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-full w-full" style={{ background: 'linear-gradient(180deg, #f3e9d2 0, #efe3cb 180px, #f7efe0 100%)', color: INK }}>
      <style>{`
        @keyframes desk-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
        .desk-room { animation: desk-in 220ms ease-out; }
        .desk-nav button:focus-visible, .desk-room button:focus-visible, .desk-room a:focus-visible, .desk-room summary:focus-visible {
          outline: 2px solid #14532d; outline-offset: 2px;
        }
        @media (prefers-reduced-motion: reduce) { .desk-room { animation: none; } }
      `}</style>
      <div className="mx-auto w-full max-w-[1500px] px-3 pb-10 pt-4 sm:px-5">
        {/* honesty line + next step */}
        <div className="mb-3 flex flex-col items-start justify-between gap-3 rounded-2xl border border-[#e3d5b8] border-l-4 border-l-[#14532d] px-4 py-3 shadow-sm sm:flex-row sm:items-center" style={{ background: PAPER }}>
          <p className="min-w-0 flex-1 text-sm">
            <strong>No money moves here.</strong>{' '}
            Estimates only — tax and retirement figures are estimates from your inputs, not financial advice.
            Manual accounts are records you enter; linked accounts are read-only via Plaid when configured. Concord never sees your bank password.
          </p>
          <button type="button" className={`${btnGreen} shrink-0`} style={{ background: GREEN }} onClick={() => setRoom('budgets')} >
            Review this month
          </button>
        </div>

        {/* rooms once */}
        <nav aria-label="Finance rooms" className="desk-nav sticky top-2 z-20 mb-4 flex gap-1.5 overflow-x-auto rounded-full border border-[#e3d5b8] bg-[#fffaf0]/90 p-1 shadow-sm backdrop-blur">
          {ROOMS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={room === id} aria-current={room === id ? 'page' : undefined} onClick={() => setRoom(id)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold transition hover:bg-[#f1e6cd] motion-reduce:transition-none"
              style={room === id
                ? { background: GREEN, color: CREAM }
                : { background: 'transparent', color: INK }}>
              <Icon size={15} /> {label}
            </button>
          ))}
        </nav>

        {notice && <p role="status" aria-live="polite" className="mb-3 flex items-center gap-2 rounded-xl bg-[#e7f0e4] px-3 py-2 text-sm" style={{ color: GREEN }}><Check size={15} /> {notice}</p>}
        {error && <p role="alert" className="mb-3 flex items-center gap-2 rounded-xl bg-[#fbe9e7] px-3 py-2 text-sm text-[#8c2f1b]"><AlertTriangle size={15} /> {error}</p>}
        {busy && <p role="status" className="mb-3 flex items-center gap-2 text-xs" style={{ color: '#6b5636' }}><Loader2 className="animate-spin" size={13} /> Working — nothing is shown as saved until the server confirms.</p>}
        {loading ? (
          <div aria-label="Loading your desk" className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_340px]">
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse rounded-2xl border border-[#e3d5b8] p-4 motion-reduce:animate-none" style={{ background: PAPER }}>
                <div className="h-4 w-1/3 rounded bg-[#e8dcc0]" /><div className="mt-3 h-24 rounded-xl bg-[#f1e6cd]" /><div className="mt-3 h-3 w-2/3 rounded bg-[#e8dcc0]" />
              </div>
            ))}
          </div>
        ) : (
          <div key={room} className="desk-room">
            {room === 'overview' && (
              <Overview
                accounts={accounts} grouped={groupedAccounts} totals={acctTotals} search={search} setSearch={setSearch}
                envelopes={envelopes} envMonth={envMonth} bills={bills} reminders={reminders} goals={goals}
                snapshots={snapshots} act={act} go={setRoom} exportRecords={exportRecords} plaid={plaid} txns={txns}
              />
            )}
            {room === 'budgets' && (
              <Budgets envelopes={envelopes} envMonth={envMonth} monthlyIncome={monthlyIncome} txns={txns} accounts={accounts} act={act} />
            )}
            {room === 'bills' && <Bills bills={bills} reminders={reminders} monthlyIncome={monthlyIncome} act={act} />}
            {room === 'goals' && <Goals goals={goals} act={act} />}
            {room === 'investments' && (
              <Investments holdings={holdings} total={holdingsTotal} allocation={allocation} act={act} />
            )}
            {room === 'subscriptions' && (
              <Subscriptions subs={subs} setSubs={setSubs} kept={keptSubs} setKept={setKeptSubs} act={act} setError={setError} />
            )}
            {room === 'estimates' && <Estimates act={act} />}
          </div>
        )}

        {/* ecosystem */}
        <footer className="mt-5 flex flex-wrap gap-2 text-sm">
          {[
            ['/lenses/calendar', CalendarDays, 'Calendar — bill due dates'],
            ['/lenses/wallet', Wallet, 'Wallet record'],
            ['/lenses/docs', FolderOpen, 'Files — statements in Docs'],
            ['/lenses/accounting', BookOpen, 'Accounting'],
          ].map(([href, Icon, label]: any) => (
            <Link key={href} href={href} className="inline-flex items-center gap-1.5 rounded-full border border-[#d8c9a8] bg-[#fffaf0] px-3 py-1.5 font-medium">
              <Icon size={14} /> {label}
            </Link>
          ))}
          <button type="button" onClick={exportRecords} className={btnGhost}><Download size={13} /> Export records JSON</button>
          <button type="button" onClick={exportCsv} className={btnGhost}><Download size={13} /> Export transactions CSV</button>
        </footer>
      </div>
    </div>
  );
}

/* ───────────────────────── Overview ───────────────────────── */
function Overview(p: any) {
  const [form, setForm] = useState({ institution: '', name: '', kind: 'checking', balance: '', mask: '' });
  const [snap, setSnap] = useState({ cash: '', investments: '', realEstate: '', crypto: '', liabilities: '', date: '' });
  const [balances, setBalances] = useState<Record<string, string>>({});
  const assets = Number(p.totals.totalAssets) || 0;
  const debts = Number(p.totals.totalLiabilities) || 0;
  const net = Number(p.totals.netWorth) || 0;
  const snapVals = p.snapshots.map((s: Rec) => Number(s.total) || 0);
  const snapMin = Math.min(...snapVals, 0); const snapMax = Math.max(...snapVals, 1);
  const points = p.snapshots.map((s: Rec, i: number) => {
    const x = p.snapshots.length > 1 ? (i / (p.snapshots.length - 1)) * 100 : 50;
    const y = 36 - (((Number(s.total) || 0) - snapMin) / Math.max(1, snapMax - snapMin)) * 32;
    return `${x},${y}`;
  }).join(' ');

  return (
    <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-[320px_minmax(0,1fr)_320px]">
      <div className="grid content-start gap-4">
        <Card title="Accounts" sub={`${p.totals.count ?? p.accounts.length} account record(s) — provenance in words on each row; no credentials, masks last-4 only when linked.`}
          right={<span className="relative"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
            <input aria-label="Search accounts" value={p.search} onChange={(e) => p.setSearch(e.target.value)} placeholder="Search to narrow" className={`${inputCls} pl-7`} /></span>}>
          {p.accounts.length === 0 ? (
            <Empty>No accounts yet. Link read-only via Plaid when this server is configured, or add a manual record below with a balance you state.</Empty>
          ) : Object.entries(p.grouped).filter(([, rows]: any) => rows.length).map(([group, rows]: any) => (
            <div key={group} className="mb-3">
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wider" style={{ color: BRASS }}>{group} · {rows.length}</h3>
              <ul className="grid gap-2">
                {rows.map((a: Rec) => (
                  <li key={a.id} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold">{a.name}</span>
                      <span className="font-mono text-sm">{money(a.balance)}</span>
                    </div>
                    <p className="text-xs" style={{ color: '#6b5636' }}>
                      {a.institution}{a.mask ? ` · ····${a.mask} (digits you typed)` : ''} ·{' '}
                      {a.provider === 'plaid'
                        ? `Linked account via Plaid${a.balanceAsOf ? ` · balance as of ${String(a.balanceAsOf).slice(0, 10)}` : ''}${a.availableBalance != null ? ` · available ${money(a.availableBalance)}` : ''}${a.creditLimit ? ` · limit ${money(a.creditLimit)}` : ''}`
                        : a.provider === 'manual-import'
                        ? (a.lastImportedAt || a.lastSyncedAt ? `Manual import — last imported ${String(a.lastImportedAt || a.lastSyncedAt).slice(0, 10)} (rows you supplied, not a bank sync)` : 'Manual import — nothing imported yet')
                        : a.convertedFromPlaidAt ? 'Manual record (kept after Plaid disconnect)' : 'Manual record'}
                      {Number(a.balance) < 0 ? ' · Needs attention: balance below zero' : ''}
                    </p>
                    {a.provider === 'plaid' ? (
                      <p className="mt-1.5 text-[11px]" style={{ color: '#6b5636' }}>Read-only linked balance — sync or disconnect in “Link your accounts”.</p>
                    ) : (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <input aria-label={`New balance for ${a.name}`} inputMode="decimal" placeholder="Update balance"
                        value={balances[a.id] || ''} onChange={(e) => setBalances({ ...balances, [a.id]: e.target.value })}
                        className="w-32 rounded-lg border border-[#d8c9a8] bg-white px-2 py-1 text-xs text-[#2b2118] outline-none focus:border-[#14532d]" />
                      <button type="button" className={btnGhost} disabled={!balances[a.id]}
                        onClick={() => p.act(async () => { await run('accounts-update-balance', { id: a.id, balance: Number(balances[a.id]) }); return `Balance for ${a.name} updated from your entry.`; })}>
                        Save balance
                      </button>
                      <button type="button" className={btnGhost} aria-label={`Remove ${a.name}`}
                        onClick={() => p.act(async () => { await run('accounts-unlink', { id: a.id }); return `${a.name} record removed.`; })}>
                        <Trash2 size={12} /> Remove
                      </button>
                    </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-semibold" style={{ color: GREEN }}>Add a manual account record</summary>
          <form className="mt-2 grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            await run('accounts-link', { institution: form.institution, name: form.name, kind: form.kind, balance: Number(form.balance), mask: form.mask || undefined });
            setForm({ institution: '', name: '', kind: 'checking', balance: '', mask: '' });
            return 'Account recorded manually — nothing was synced from a bank.';
          }); }}>
            <Field label="Institution"><input required value={form.institution} onChange={(e) => setForm({ ...form, institution: e.target.value })} className={inputCls} placeholder="Where the account lives" /></Field>
            <Field label="Account name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} placeholder="Everyday, Card, Savings…" /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Kind">
                <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={inputCls}>
                  {['checking', 'savings', 'credit', 'investment', 'loan', 'mortgage', 'crypto'].map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </Field>
              <Field label="Balance you state"><input required inputMode="decimal" value={form.balance} onChange={(e) => setForm({ ...form, balance: e.target.value })} className={inputCls} placeholder="Negative for a card/loan" /></Field>
            </div>
            <Field label="Last digits (optional, only if you type them)"><input inputMode="numeric" maxLength={4} value={form.mask} onChange={(e) => setForm({ ...form, mask: e.target.value })} className={inputCls} placeholder="Never enter a full account number" /></Field>
            <button type="submit" className={btnWalnut} style={{ background: WALNUT }}><Plus size={14} /> Add manual account record</button>
          </form>
          </details>
        </Card>
      </div>

      <div className="grid content-start gap-4">
        <Card title="Net worth from recorded accounts" sub="Assets − Debts = Net worth, from the account records on the left (manual, imported, or Plaid-linked as labelled). Holdings are recorded separately in Investments and are not added again here.">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[['Assets', assets], ['Debts', debts], ['Net worth', net]].map(([label, v]: any, i) => (
              <div key={label} className="rounded-xl px-2 py-3" style={{ background: i === 2 ? GREEN : '#f1e6cd', color: i === 2 ? CREAM : INK }}>
                <div className="text-[11px] font-bold uppercase tracking-wider">{label}</div>
                <div className="font-mono text-lg font-bold sm:text-2xl">{money(v)}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-center font-mono text-xs" style={{ color: '#6b5636' }}>{money(assets)} − {money(debts)} = {money(net)}</p>
          {p.snapshots.length > 0 ? (
            <div className="mt-3">
              {p.snapshots.length === 1
                ? <p className="rounded-xl bg-[#f7efe0] px-3 py-2 text-xs" style={{ color: '#6b5636' }}>One snapshot recorded — the history line draws itself from two or more snapshots you record. Nothing is interpolated.</p>
                : (
              <svg viewBox="0 0 100 40" className="h-24 w-full" role="img" aria-label="Net worth snapshot history">
                <polyline points={points} fill="none" stroke={GREEN} strokeWidth="1.6" />
                {p.snapshots.map((s: Rec, i: number) => {
                  const x = p.snapshots.length > 1 ? (i / (p.snapshots.length - 1)) * 100 : 50;
                  const y = 36 - (((Number(s.total) || 0) - snapMin) / Math.max(1, snapMax - snapMin)) * 32;
                  return <circle key={s.date} cx={x} cy={y} r="1.6" fill={BRASS} />;
                })}
              </svg>
                )}
              <p className="mt-1 text-xs" style={{ color: '#6b5636' }}>
                Snapshot history you recorded: {p.snapshots[0].date} → {p.snapshots[p.snapshots.length - 1].date} · {p.snapshots.length} snapshot(s), latest {money(p.snapshots[p.snapshots.length - 1].total)}.
              </p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {p.snapshots.slice(-6).map((s: Rec) => (
                  <li key={s.date} className="rounded-full bg-[#f1e6cd] px-2 py-0.5 font-mono text-[11px]">
                    {s.date} {money(s.total)}
                    <button type="button" aria-label={`Delete snapshot ${s.date}`} className="ml-1"
                      onClick={() => p.act(async () => { await run('net-worth-snapshot-delete', { date: s.date }); return `Snapshot ${s.date} deleted.`; })}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : <Empty>No net-worth snapshots recorded yet. Record one below — the line is drawn only from snapshots you enter.</Empty>}
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold" style={{ color: '#6b5636' }}>Record a snapshot from values you state</summary>
          <form className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            const input: Rec = {};
            for (const k of ['cash', 'investments', 'realEstate', 'crypto', 'liabilities']) if ((snap as any)[k] !== '') input[k] = Number((snap as any)[k]);
            if (snap.date) input.date = snap.date;
            await run('net-worth-snapshot', input);
            setSnap({ cash: '', investments: '', realEstate: '', crypto: '', liabilities: '', date: '' });
            return 'Snapshot recorded from the values you entered.';
          }); }}>
            {([['cash', 'Cash'], ['investments', 'Investments'], ['realEstate', 'Real estate'], ['crypto', 'Crypto'], ['liabilities', 'Liabilities']] as const).map(([k, label]) => (
              <Field key={k} label={label}><input inputMode="decimal" value={(snap as any)[k]} onChange={(e) => setSnap({ ...snap, [k]: e.target.value })} className={inputCls} placeholder="Leave blank if none" /></Field>
            ))}
            <Field label="Snapshot date"><input type="date" value={snap.date} onChange={(e) => setSnap({ ...snap, date: e.target.value })} className={inputCls} /></Field>
            <button type="submit" className={`${btnWalnut} col-span-2 sm:col-span-3`} style={{ background: WALNUT }}>Record snapshot</button>
          </form>
          </details>
        </Card>

        <Card title={`Envelopes${p.envMonth ? ` — ${p.envMonth}` : ''}`} sub="An envelope fills only from recorded transactions — a typed plan moves nothing."
          right={<button type="button" className={btnGhost} onClick={() => p.go('budgets')}>Open Budgets</button>}>
          <EnvelopeGrid envelopes={p.envelopes} txns={p.txns} envMonth={p.envMonth} />
        </Card>
      </div>

      <div className="grid content-start gap-4">
        <PlaidCard plaid={p.plaid} act={p.act} />
        <InsightsCard act={p.act} />
        <Card title="Bills coming due" sub="Recorded bills only. Recording one paid here sends no payment."
          right={<button type="button" className={btnGhost} onClick={() => p.go('bills')}>Open Bills</button>}>
          {p.reminders.length === 0 ? <Empty>No bills due in the next 14 days from your recorded bills.</Empty> : (
            <ul className="grid gap-2">{p.reminders.map((r: Rec) => (
              <li key={r.billId} className="flex flex-wrap justify-between gap-2 rounded-xl border border-[#e0d2b2] bg-white px-3 py-2 text-sm">
                <span><strong>{r.name}</strong> · due {r.dueDate}</span>
                <span className="font-mono">{money(r.amount)}</span>
                <span className="w-full text-xs" style={{ color: '#6b5636' }}>{r.status === 'paid' ? 'Recorded paid this cycle' : r.status === 'overdue' ? `Overdue by ${Math.abs(r.daysUntil)} day(s) on the recorded due day` : `Due in ${r.daysUntil} day(s)`}{r.autopay ? ' · autopay noted on the record' : ''}</span>
              </li>))}</ul>
          )}
        </Card>
        <Card title="Goals" sub="Saved is recorded contributions. A typed monthly plan is a plan, not progress."
          right={<button type="button" className={btnGhost} onClick={() => p.go('goals')}>Open Goals</button>}>
          {p.goals.length === 0 ? <Empty>No goals recorded yet.</Empty> : (
            <ul className="grid gap-3">{p.goals.slice(0, 5).map((g: Rec) => (
              <li key={g.id}>
                <div className="flex justify-between gap-2 text-sm"><strong>{g.name}</strong><span className="font-mono">{money(g.saved)} / {money(g.target)}</span></div>
                <Bar value={Number(g.saved) || 0} max={Number(g.target) || 0} label={`${g.name} progress`} />
                <p className="mt-1 text-xs" style={{ color: '#6b5636' }}>{goalStatus(g)}</p>
              </li>))}</ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function goalStatus(g: Rec) {
  if (Number(g.saved) >= Number(g.target) && Number(g.target) > 0) return 'Target reached on recorded contributions.';
  if (!g.contributionCount) return 'No contributions recorded yet — the monthly amount is only a typed plan.';
  if (g.onTrack === true) return `On track from recorded contributions (last ${String(g.lastContributionAt || '').slice(0, 10)}).`;
  if (g.onTrack === false) return `Behind the pace your target date needs, from recorded contributions (last ${String(g.lastContributionAt || '').slice(0, 10)}).`;
  return `${g.contributionCount} contribution(s) recorded, last ${String(g.lastContributionAt || '').slice(0, 10)}. No target date, so no on-track claim.`;
}

function EnvelopeGrid({ envelopes, txns = [], envMonth = '' }: { envelopes: Rec[]; txns?: Rec[]; envMonth?: string }) {
  if (!envelopes.length) return <Empty>No envelopes yet. Create one in Budgets, then record transactions — spending appears here only from those records.</Empty>;
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
      {envelopes.map((e) => {
        const planned = Number(e.planned ?? e.monthlyTarget) || 0;
        const spent = Number(e.spentThisMonth) || 0;
        const remaining = Number(e.remaining ?? planned - spent) || 0;
        return (
          <article key={e.id} className="relative overflow-hidden rounded-xl border border-[#d8c9a8] bg-[#fffdf6] px-3 pb-3 pt-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0">
            <div className="absolute inset-x-0 top-0 h-3" style={{ background: `linear-gradient(90deg, ${BRASS}, #d8c9a8)` }} />
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-3 h-8 opacity-60"
              style={{ background: 'linear-gradient(180deg, rgba(216,201,168,0.55), rgba(216,201,168,0))', clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }} />
            <div className="relative flex items-start justify-between gap-2">
              <h3 className="font-bold tracking-wide">{e.category}</h3>
              <p className="text-right">
                <span className="block font-mono text-lg font-bold leading-none">{money(remaining)}</span>
                <span className="text-[11px]" style={{ color: '#6b5636' }}>remaining{planned > 0 ? ` · ${Math.round((spent / planned) * 100)}% spent` : ''}</span>
              </p>
            </div>
            <dl className="mt-1 grid grid-cols-2 gap-1 font-mono text-xs">
              <div><dt style={{ color: '#6b5636' }}>Planned</dt><dd>{money(planned)}</dd></div>
              <div><dt style={{ color: '#6b5636' }}>Spent</dt><dd>{money(spent)}</dd></div>
            </dl>
            <div className="mt-2"><Bar value={spent} max={planned} label={`${e.category} spent of planned`} /></div>
            <p className="mt-1 text-[11px]" style={{ color: '#6b5636' }}>
              {spent > planned && planned >= 0 ? 'Over the planned amount on recorded transactions. ' : ''}
              Spent from {e.spentBasis || 'recorded transactions'}.
            </p>
            {(() => {
              const rows = txns.filter((t) => Number(t.amount) < 0
                && (!envMonth || String(t.date).slice(0, 7) === envMonth)
                && String(t.category || '').trim().toLowerCase() === String(e.category).trim().toLowerCase());
              return (
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-xs font-semibold" style={{ color: GREEN }}>
                    {rows.length} recorded transaction(s) in this envelope
                  </summary>
                  {rows.length === 0
                    ? <p className="mt-1 text-xs" style={{ color: '#6b5636' }}>None yet — a typed plan moves nothing.</p>
                    : <ul className="mt-1 grid max-h-44 gap-1 overflow-auto text-xs">
                        {rows.map((t) => (
                          <li key={t.id} className="flex justify-between gap-2 rounded bg-white px-2 py-1">
                            <span className="min-w-0 truncate">{t.date} · {t.description}{t.pending ? ' · pending' : ''}</span>
                            <span className="font-mono">{money(t.amount)}</span>
                          </li>
                        ))}
                      </ul>}
                </details>
              );
            })()}
          </article>
        );
      })}
    </div>
  );
}

/* ───────────────────────── Budgets ───────────────────────── */
function Budgets(p: any) {
  const [env, setEnv] = useState({ category: '', monthlyTarget: '' });
  const [income, setIncome] = useState('');
  const [tx, setTx] = useState({ description: '', amount: '', kind: 'spent', category: '', date: '' });
  const [rule, setRule] = useState({ matchText: '', category: '' });
  const [rules, setRules] = useState<Rec[]>([]);
  const [insights, setInsights] = useState<Rec | null>(null);
  const [household, setHousehold] = useState<Rec | null>(null);
  const [hh, setHh] = useState({ name: '', category: '', monthlyTarget: '', spend: '', budgetId: '' });
  const [memberId, setMemberId] = useState('');
  const [txQuery, setTxQuery] = useState('');
  const [txFilter, setTxFilter] = useState('all');
  const [txSort, setTxSort] = useState('newest');
  const [suggestion, setSuggestion] = useState('');
  const [recat, setRecat] = useState<Record<string, string>>({});
  const shownTxns = p.txns
    .filter((t: Rec) => (!txQuery || `${t.description} ${t.category} ${t.date}`.toLowerCase().includes(txQuery.toLowerCase()))
      && (txFilter === 'all' || (txFilter === 'spent' && t.amount < 0) || (txFilter === 'income' && t.amount > 0)
        || (txFilter === 'pending' && t.pending) || (txFilter === 'linked' && t.source === 'linked-plaid')
        || (txFilter === 'manual' && t.source !== 'linked-plaid')))
    .sort((a: Rec, b: Rec) => txSort === 'largest' ? Math.abs(b.amount) - Math.abs(a.amount)
      : txSort === 'oldest' ? String(a.date).localeCompare(String(b.date))
      : String(b.date).localeCompare(String(a.date)));
  useEffect(() => {
    run('rules-list').then((r: any) => setRules(r.rules || [])).catch(() => {});
    run('spending-insights').then(setInsights).catch(() => {});
    run('household-get').then((r: any) => setHousehold(r.household)).catch(() => {});
  }, [p.txns.length]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid content-start gap-4">
        <Card title={`Envelope budgets${p.envMonth ? ` — ${p.envMonth}` : ''}`}
          sub={`An envelope fills only from recorded transactions — a typed plan moves nothing. Recorded monthly income: ${money(p.monthlyIncome)}.`}>
          <EnvelopeGrid envelopes={p.envelopes} txns={p.txns} envMonth={p.envMonth} />
          {p.envelopes.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {p.envelopes.map((e: Rec) => (
                <li key={e.id} className="inline-flex items-center gap-1 rounded-full bg-[#f1e6cd] px-2 py-0.5 text-xs">
                  {e.category}
                  <button type="button" aria-label={`Delete envelope ${e.category}`}
                    onClick={() => p.act(async () => { await run('envelopes-delete', { id: e.id }); return `${e.category} envelope deleted. Recorded transactions stay in the ledger.`; })}>×</button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
              await run('envelopes-create', { category: env.category, monthlyTarget: Number(env.monthlyTarget) });
              setEnv({ category: '', monthlyTarget: '' });
              return 'Envelope plan recorded. It fills only when matching transactions are recorded.';
            }); }}>
              <Field label="Envelope category"><input required value={env.category} onChange={(e) => setEnv({ ...env, category: e.target.value })} className={inputCls} placeholder="Groceries, Rent, Transport…" /></Field>
              <Field label="Planned amount"><input required inputMode="decimal" value={env.monthlyTarget} onChange={(e) => setEnv({ ...env, monthlyTarget: e.target.value })} className={inputCls} /></Field>
              <button type="submit" className={btnWalnut} style={{ background: WALNUT }}><Plus size={14} /> Add envelope plan</button>
            </form>
            <form className="grid content-start gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
              await run('monthly-income-set', { monthlyIncome: Number(income) }); setIncome('');
              return 'Monthly income recorded from your entry.';
            }); }}>
              <Field label="Recorded monthly income"><input required inputMode="decimal" value={income} onChange={(e) => setIncome(e.target.value)} className={inputCls} placeholder={String(p.monthlyIncome || '')} /></Field>
              <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Save income record</button>
              <button type="button" className={btnGhost} onClick={() => p.act(async () => {
                const r: any = await run('rollover-apply');
                return `Rollover applied to ${r.envelopesProcessed} envelope(s) from recorded spending.`;
              })}>Apply rollover from recorded spending</button>
            </form>
          </div>
        </Card>

        <Card title="Recorded transactions" sub="These records are what fill envelopes and feed subscription detection. Amounts are as you enter them; nothing is pulled from a bank.">
          <form className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            const amt = Math.abs(Number(tx.amount));
            await run('transactions-ingest', {
              description: tx.description, amount: tx.kind === 'spent' ? -amt : amt,
              category: tx.category || undefined, date: tx.date || undefined,
            });
            setTx({ description: '', amount: '', kind: 'spent', category: '', date: '' });
            return 'Transaction recorded. Matching envelopes now include it.';
          }); }}>
            <Field label="Description"><input required value={tx.description} onChange={(e) => setTx({ ...tx, description: e.target.value })} className={inputCls} placeholder="Merchant or note" /></Field>
            <Field label="Amount"><input required inputMode="decimal" value={tx.amount} onChange={(e) => setTx({ ...tx, amount: e.target.value })} className={inputCls} /></Field>
            <Field label="Kind">
              <select value={tx.kind} onChange={(e) => setTx({ ...tx, kind: e.target.value })} className={inputCls}>
                <option value="spent">Spent</option><option value="income">Income</option>
              </select>
            </Field>
            <Field label="Category (envelope name fills it)">
              <input value={tx.category} onChange={(e) => setTx({ ...tx, category: e.target.value })} className={inputCls} list="env-cats" placeholder="Blank = rule-based guess, labelled" />
              <datalist id="env-cats">{p.envelopes.map((e: Rec) => <option key={e.id} value={e.category} />)}</datalist>
            </Field>
            <Field label="Date"><input type="date" value={tx.date} onChange={(e) => setTx({ ...tx, date: e.target.value })} className={inputCls} /></Field>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-5">
              <button type="submit" className={btnGreen} style={{ background: GREEN }}><Plus size={14} /> Record transaction</button>
              <button type="button" className={btnGhost} disabled={!tx.description.trim()} onClick={() => p.act(async () => {
                const r: any = await run('categorize-transaction', { description: tx.description, amount: Number(tx.amount) || 0 });
                setTx({ ...tx, category: r.category });
                setSuggestion(`Suggested “${r.category}” (${r.source}${r.confidence != null ? `, model-reported confidence ${Math.round(r.confidence * 100)}%` : ', no confidence claimed'}) — suggestion only, edit before recording if wrong.`);
                return 'Category suggestion filled in — nothing recorded yet.';
              })}>Suggest category</button>
              {suggestion && <span className="text-xs" style={{ color: '#6b5636' }}>{suggestion}</span>}
            </div>
          </form>
          <div className="mb-3 flex flex-wrap gap-2">
            <span className="relative min-w-44 flex-1"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
              <input aria-label="Search transactions" value={txQuery} onChange={(e) => setTxQuery(e.target.value)} placeholder="Search transactions" className={`${inputCls} pl-7`} /></span>
            <select aria-label="Filter transactions" value={txFilter} onChange={(e) => setTxFilter(e.target.value)} className={`${inputCls} w-auto`}>
              <option value="all">All</option><option value="spent">Spent</option><option value="income">Income</option>
              <option value="pending">Pending</option><option value="linked">Linked via Plaid</option><option value="manual">Manual / import</option>
            </select>
            <select aria-label="Sort transactions" value={txSort} onChange={(e) => setTxSort(e.target.value)} className={`${inputCls} w-auto`}>
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="largest">Largest first</option>
            </select>
            <span className="self-center text-xs" style={{ color: '#6b5636' }}>{shownTxns.length} of {p.txns.length} shown</span>
          </div>
          {p.txns.length === 0 ? <Empty>No transactions recorded yet.</Empty>
          : shownTxns.length === 0 ? <Empty>No recorded transactions match that search/filter.</Empty> : (
            <ul className="grid max-h-96 gap-1.5 overflow-auto pr-1">
              {shownTxns.slice(0, 80).map((t: Rec) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e0d2b2] bg-white px-3 py-1.5 text-sm">
                  <span className="min-w-0"><strong>{t.description}</strong> <span style={{ color: '#6b5636' }}>· {t.date} · {t.category}{t.autoCategorised ? ' (auto-categorised)' : ''}{t.pending ? ' · pending' : ''} · {t.sourceLabel || (t.source === 'linked-plaid' ? 'Linked account via Plaid' : t.source === 'manual-import' ? 'Manual import' : 'Manual record')}</span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      <input aria-label={`New category for ${t.description}`} placeholder="Recategorise to…" value={recat[t.id] || ''}
                        onChange={(e) => setRecat({ ...recat, [t.id]: e.target.value })} list="env-cats"
                        className="w-40 rounded-lg border border-[#d8c9a8] bg-white px-2 py-1 text-xs outline-none focus:border-[#14532d]" />
                      <button type="button" className={btnGhost} disabled={!recat[t.id]} onClick={() => p.act(async () => {
                        await run('transactions-recategorise', { id: t.id, category: recat[t.id] });
                        return `Recategorised to ${recat[t.id]} — envelopes recomputed from records.`;
                      })}>Apply category</button>
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono">{money(t.amount)}</span>
                    <button type="button" className={btnGhost} aria-label={`Delete transaction ${t.description}`}
                      onClick={() => p.act(async () => { await run('transactions-delete', { id: t.id }); return 'Transaction record deleted; envelopes recomputed from what remains.'; })}>
                      <Trash2 size={12} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {insights && insights.trends?.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-bold">Spending by category — {insights.latestMonth} vs {insights.priorMonth || 'prior month'}</h3>
              <ul className="mt-1 grid gap-1 text-sm">
                {insights.trends.slice(0, 6).map((t: Rec) => (
                  <li key={t.category} className="flex justify-between gap-2">
                    <span>{t.category}{t.anomaly ? ' · large change on recorded amounts' : ''}</span>
                    <span className="font-mono">{money(t.current)} ({t.delta >= 0 ? '+' : '−'}{money(Math.abs(t.delta))})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <div className="grid content-start gap-4">
        <CashflowCard txns={p.txns} act={p.act} />
        <Card title="Categorisation rules" sub="Your rules run before the built-in merchant guesses. Auto-categorised rows say so.">
          {rules.length === 0 ? <Empty>No rules yet.</Empty> : (
            <ul className="grid gap-1.5">{rules.map((r) => (
              <li key={r.id} className="flex justify-between gap-2 rounded-lg bg-white px-3 py-1.5 text-sm">
                <span>“{r.matchText}” → {r.category}</span>
                <button type="button" aria-label={`Delete rule ${r.matchText}`}
                  onClick={() => p.act(async () => { await run('rules-delete', { id: r.id }); setRules(rules.filter((x) => x.id !== r.id)); return 'Rule deleted.'; })}>×</button>
              </li>))}</ul>
          )}
          <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            const r: any = await run('rules-create', rule); setRules([...rules, r.rule]); setRule({ matchText: '', category: '' });
            return 'Rule recorded for future transaction records.';
          }); }}>
            <Field label="Description contains"><input required value={rule.matchText} onChange={(e) => setRule({ ...rule, matchText: e.target.value })} className={inputCls} /></Field>
            <Field label="Category"><input required value={rule.category} onChange={(e) => setRule({ ...rule, category: e.target.value })} className={inputCls} /></Field>
            <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Add rule</button>
          </form>
        </Card>

        <Card title="Household shared budgets" sub="Shared targets and recorded spend. Recording spend here moves no money.">
          {!household ? (
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
              const r: any = await run('household-create', { name: hh.name }); setHousehold(r.household);
              return 'Household record created.';
            }); }}>
              <Field label="Household name"><input required value={hh.name} onChange={(e) => setHh({ ...hh, name: e.target.value })} className={inputCls} /></Field>
              <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Create household record</button>
            </form>
          ) : (
            <div className="grid gap-3">
              <p className="text-sm"><strong>{household.name}</strong> · {household.members?.length || 1} member record(s)</p>
              <ul className="grid gap-1 text-sm">
                {(household.members || []).map((m: Rec) => (
                  <li key={m.userId} className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-1.5">
                    <span className="min-w-0 truncate">{m.userId}{m.userId === household.ownerId ? ' · owner' : ''}</span>
                    {m.userId !== household.ownerId && (
                      <button type="button" className={btnGhost} aria-label={`Remove member ${m.userId}`} onClick={() => p.act(async () => {
                        const r: any = await run('household-remove-member', { memberId: m.userId }); setHousehold(r.household);
                        return 'Member record removed from the household.';
                      })}>Remove</button>
                    )}
                  </li>
                ))}
              </ul>
              <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
                const r: any = await run('household-add-member', { memberId: memberId.trim() }); setHousehold(r.household); setMemberId('');
                return 'Member record added by the user ID you entered.';
              }); }}>
                <input aria-label="Member user ID" required value={memberId} onChange={(e) => setMemberId(e.target.value)}
                  placeholder="Member's Concord user ID" className={`${inputCls} min-w-44 flex-1`} />
                <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Add member</button>
              </form>
              {(household.sharedBudgets || []).map((b: Rec) => (
                <div key={b.id}>
                  <div className="flex justify-between text-sm"><strong>{b.category}</strong><span className="font-mono">{money(b.spent)} / {money(b.monthlyTarget)}</span></div>
                  <Bar value={Number(b.spent) || 0} max={Number(b.monthlyTarget) || 0} label={`${b.category} shared budget`} />
                </div>
              ))}
              <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
                await run('household-budget-create', { category: hh.category, monthlyTarget: Number(hh.monthlyTarget) });
                const r: any = await run('household-get'); setHousehold(r.household);
                return 'Shared budget recorded.';
              }); }}>
                <Field label="Shared category"><input required value={hh.category} onChange={(e) => setHh({ ...hh, category: e.target.value })} className={inputCls} /></Field>
                <Field label="Monthly target"><input required inputMode="decimal" value={hh.monthlyTarget} onChange={(e) => setHh({ ...hh, monthlyTarget: e.target.value })} className={inputCls} /></Field>
                <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Add shared budget</button>
              </form>
              {(household.sharedBudgets || []).length > 0 && (
                <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
                  await run('household-budget-spend', { budgetId: hh.budgetId || household.sharedBudgets[0].id, amount: Number(hh.spend) });
                  const r: any = await run('household-get'); setHousehold(r.household); setHh({ ...hh, spend: '' });
                  return 'Shared spend recorded — no money moved.';
                }); }}>
                  <Field label="Record spend against">
                    <select value={hh.budgetId} onChange={(e) => setHh({ ...hh, budgetId: e.target.value })} className={inputCls}>
                      {household.sharedBudgets.map((b: Rec) => <option key={b.id} value={b.id}>{b.category}</option>)}
                    </select>
                  </Field>
                  <Field label="Spend amount"><input required inputMode="decimal" value={hh.spend} onChange={(e) => setHh({ ...hh, spend: e.target.value })} className={inputCls} /></Field>
                  <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Record shared spend</button>
                </form>
              )}
            </div>
          )}
        </Card>
        <RolloverCard envelopes={p.envelopes} act={p.act} />
        <ReceiptsCard act={p.act} />
        <ManualImportCard accounts={p.accounts || []} act={p.act} />
      </div>
    </div>
  );
}

/* ───────────────────────── Bills ───────────────────────── */
function Bills(p: any) {
  const [form, setForm] = useState({ name: '', amount: '', dueDay: '', cadence: 'monthly', autopay: false });
  const [fc, setFc] = useState({ startBalance: '', horizonDays: '60', incomeDay: '' });
  const [forecast, setForecast] = useState<Rec | null>(null);
  const [billQuery, setBillQuery] = useState('');
  const [billSort, setBillSort] = useState('due');
  const nextDue = (b: Rec) => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const due = new Date(today.getFullYear(), today.getMonth(), Math.min(Number(b.dueDay) || 1, 28));
    if (due < today) due.setMonth(due.getMonth() + 1);
    return due;
  };
  const shownBills = p.bills
    .filter((b: Rec) => !billQuery || String(b.name).toLowerCase().includes(billQuery.toLowerCase()))
    .sort((a: Rec, b: Rec) => billSort === 'amount' ? b.amount - a.amount
      : billSort === 'name' ? String(a.name).localeCompare(String(b.name))
      : nextDue(a).getTime() - nextDue(b).getTime());
  const strip = p.bills.filter((b: Rec) => !b.paidThisCycle && (b.cadence === 'monthly' || b.cadence === 'annual'))
    .map((b: Rec) => ({ ...b, due: nextDue(b) }))
    .filter((b: Rec) => (b.due.getTime() - Date.now()) / 86400000 <= 30)
    .sort((a: Rec, b: Rec) => a.due - b.due);
  const monthlyTotal = p.bills.reduce((s: number, b: Rec) => s + (b.cadence === 'monthly' ? Number(b.amount) : b.cadence === 'annual' ? Number(b.amount) / 12 : b.cadence === 'weekly' ? Number(b.amount) * 52 / 12 : Number(b.amount) * 26 / 12), 0);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
      <Card title="Bills" sub={`Recorded bills total about ${money(monthlyTotal)} a month across cadences. “Record paid” writes a record here — it sends no payment.`}>
        {strip.length > 0 && (
          <div className="mb-3">
            <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider" style={{ color: BRASS }}>Next 30 days on recorded due days</h3>
            <ol className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Bills calendar strip">
              {strip.map((b: Rec) => (
                <li key={b.id} className="min-w-24 shrink-0 rounded-xl border border-[#e0d2b2] bg-white px-2.5 py-2 text-center">
                  <span className="block text-[11px] font-bold uppercase" style={{ color: BRASS }}>{b.due.toLocaleDateString(undefined, { month: 'short' })}</span>
                  <span className="block font-mono text-lg font-bold leading-none">{b.due.getDate()}</span>
                  <span className="mt-1 block truncate text-xs font-semibold">{b.name}</span>
                  <span className="block font-mono text-xs">{money(b.amount)}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className="mb-3 flex flex-wrap gap-2">
          <span className="relative min-w-44 flex-1"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
            <input aria-label="Search bills" value={billQuery} onChange={(e) => setBillQuery(e.target.value)} placeholder="Search bills" className={`${inputCls} pl-7`} /></span>
          <select aria-label="Sort bills" value={billSort} onChange={(e) => setBillSort(e.target.value)} className={`${inputCls} w-auto`}>
            <option value="due">Next due first</option><option value="amount">Largest first</option><option value="name">Name</option>
          </select>
        </div>
        {p.bills.length === 0 ? <Empty>No bills recorded yet. Add one with the due day you know — status comes from that recorded day.</Empty>
        : shownBills.length === 0 ? <Empty>No recorded bills match that search.</Empty> : (
          <ul className="grid gap-2">
            {shownBills.map((b: Rec) => {
              const rem = p.reminders.find((r: Rec) => r.billId === b.id);
              return (
                <li key={b.id} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <strong>{b.name}</strong><span className="font-mono">{money(b.amount)} · {b.cadence} · due day {b.dueDay}</span>
                  </div>
                  <p className="mt-0.5 text-xs" style={{ color: '#6b5636' }}>
                    {b.paidThisCycle
                      ? `Recorded paid this cycle${b.lastPaidAt ? ` on ${String(b.lastPaidAt).slice(0, 10)}` : ''} — no payment was sent from Concord.`
                      : rem ? rem.message : 'Scheduled on the recorded due day.'}
                    {b.autopay ? ' Autopay is noted on your record; Concord does not run it.' : ''}
                    {b.snoozedUntil && new Date(b.snoozedUntil) > new Date() ? ` Reminder snoozed until ${String(b.snoozedUntil).slice(0, 10)}.` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {!b.paidThisCycle && (
                      <button type="button" className={btnGreen} style={{ background: GREEN }}
                        onClick={() => p.act(async () => { const r: any = await run('bills-pay', { id: b.id }); return r.note; })}>
                        Record paid
                      </button>
                    )}
                    <button type="button" className={btnGhost}
                      onClick={() => p.act(async () => { await run('bill-reminder-snooze', { id: b.id, days: 3 }); return `Reminder for ${b.name} snoozed 3 days.`; })}>
                      Snooze reminder 3 days
                    </button>
                    <button type="button" className={btnGhost} aria-label={`Delete bill ${b.name}`}
                      onClick={() => p.act(async () => { await run('bills-delete', { id: b.id }); return `${b.name} bill record deleted.`; })}>
                      <Trash2 size={12} /> Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
          await run('bills-add', { name: form.name, amount: Number(form.amount), dueDay: Number(form.dueDay), cadence: form.cadence, autopay: form.autopay });
          setForm({ name: '', amount: '', dueDay: '', cadence: 'monthly', autopay: false });
          return 'Bill recorded. Concord will not pay it — record it paid after you pay the biller.';
        }); }}>
          <Field label="Bill name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} /></Field>
          <Field label="Amount"><input required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={inputCls} /></Field>
          <Field label="Due day of month"><input required inputMode="numeric" min={1} max={31} value={form.dueDay} onChange={(e) => setForm({ ...form, dueDay: e.target.value })} className={inputCls} /></Field>
          <Field label="Cadence">
            <select value={form.cadence} onChange={(e) => setForm({ ...form, cadence: e.target.value })} className={inputCls}>
              {['monthly', 'biweekly', 'weekly', 'annual'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.autopay} onChange={(e) => setForm({ ...form, autopay: e.target.checked })} />
            Autopay is set up with the biller (note only)
          </label>
          <button type="submit" className={btnWalnut} style={{ background: WALNUT }}><Plus size={14} /> Record bill</button>
        </form>
      </Card>

      <Card title="Cash-flow forecast — Estimate" sub="Built only from the starting balance you enter, recorded bills, detected subscriptions, and income on a pay day you state. No pay day stated means income is left out, not assumed.">
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
          const input: Rec = { startBalance: Number(fc.startBalance), horizonDays: Number(fc.horizonDays) };
          if (fc.incomeDay) input.incomeDay = Number(fc.incomeDay);
          setForecast(await run('cashflow-forecast', input));
          return 'Forecast estimate computed from the basis shown.';
        }); }}>
          <Field label="Starting balance you state"><input required inputMode="decimal" value={fc.startBalance} onChange={(e) => setFc({ ...fc, startBalance: e.target.value })} className={inputCls} /></Field>
          <Field label="Horizon days"><input required inputMode="numeric" value={fc.horizonDays} onChange={(e) => setFc({ ...fc, horizonDays: e.target.value })} className={inputCls} /></Field>
          <Field label={`Pay day of month (recorded income ${money(p.monthlyIncome)}; blank = excluded)`}>
            <input inputMode="numeric" min={1} max={31} value={fc.incomeDay} onChange={(e) => setFc({ ...fc, incomeDay: e.target.value })} className={inputCls} placeholder="e.g. 15" />
          </Field>
          <button type="submit" className={btnGreen} style={{ background: GREEN }}>Run estimate</button>
        </form>
        {forecast && (
          <div className="mt-3 grid gap-2 text-sm">
            <p><strong>Estimate</strong> {forecast.range?.from} → {forecast.range?.to}: ends at <span className="font-mono">{money(forecast.finalBalance)}</span>,
              lowest <span className="font-mono">{money(forecast.lowestBalance)}</span> on {forecast.lowestDate}.</p>
            {forecast.alert && <p className="rounded-lg bg-[#fbe9e7] px-2 py-1 text-[#8c2f1b]">{forecast.alert} in this estimate.</p>}
            <div className="flex h-20 items-end gap-px" role="img" aria-label="Forecast balance by day">
              {forecast.series.filter((_: Rec, i: number) => i % Math.ceil(forecast.series.length / 60) === 0).map((d: Rec) => {
                const max = Math.max(...forecast.series.map((x: Rec) => Math.abs(x.balance)), 1);
                return <div key={d.date} title={`${d.date} ${money(d.balance)}`} className="min-w-[3px] flex-1 rounded-t"
                  style={{ height: `${Math.max(4, (Math.abs(d.balance) / max) * 100)}%`, background: d.balance < 0 ? '#b45309' : GREEN }} />;
              })}
            </div>
            <ul className="list-disc pl-5 text-xs" style={{ color: '#6b5636' }}>
              {(forecast.basis || []).map((b: string) => <li key={b}>{b}</li>)}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ───────────────────────── Goals ───────────────────────── */
function Goals(p: any) {
  const [form, setForm] = useState({ name: '', target: '', monthlyContribution: '', targetDate: '' });
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [goalQuery, setGoalQuery] = useState('');
  const [goalSort, setGoalSort] = useState('progress');
  const shownGoals = p.goals
    .filter((g: Rec) => !goalQuery || String(g.name).toLowerCase().includes(goalQuery.toLowerCase()))
    .sort((a: Rec, b: Rec) => goalSort === 'target' ? b.target - a.target
      : goalSort === 'name' ? String(a.name).localeCompare(String(b.name))
      : (b.progressPct || 0) - (a.progressPct || 0));
  return (
    <Card title="Goals" sub="Saved grows only from contributions you record here — recording one moves no money. On-track is claimed only from recorded contributions against a target date you set.">
      <div className="mb-3 flex flex-wrap gap-2">
        <span className="relative min-w-44 flex-1"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
          <input aria-label="Search goals" value={goalQuery} onChange={(e) => setGoalQuery(e.target.value)} placeholder="Search goals" className={`${inputCls} pl-7`} /></span>
        <select aria-label="Sort goals" value={goalSort} onChange={(e) => setGoalSort(e.target.value)} className={`${inputCls} w-auto`}>
          <option value="progress">Progress first</option><option value="target">Largest target</option><option value="name">Name</option>
        </select>
      </div>
      {p.goals.length === 0 ? <Empty>No goals recorded yet.</Empty>
      : shownGoals.length === 0 ? <Empty>No recorded goals match that search.</Empty> : (
        <div className="grid gap-3 md:grid-cols-2">
          {shownGoals.map((g: Rec) => (
            <article key={g.id} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-3">
              <div className="flex flex-wrap justify-between gap-2"><strong>{g.name}</strong>
                <span className="font-mono text-sm">{money(g.saved)} / {money(g.target)} · {pct(g.progressPct)}</span></div>
              <div className="mt-2"><Bar value={Number(g.saved) || 0} max={Number(g.target) || 0} label={`${g.name} progress`} /></div>
              <p className="mt-1.5 text-xs" style={{ color: '#6b5636' }}>
                {goalStatus(g)}
                {g.monthlyContribution > 0 && g.remaining > 0
                  ? ` At the typed plan of ${money(g.monthlyContribution)}/mo the arithmetic reaches the target in about ${g.monthsAtRate} month(s) — an estimate from the plan, not a promise.`
                  : ''}
                {g.targetDate ? ` Target date you set: ${g.targetDate}.` : ''}
              </p>
              {(g.contributions || []).length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-semibold" style={{ color: GREEN }}>
                    Contribution history — {(g.contributions || []).length} recorded, totalling {money((g.contributions || []).reduce((s: number, c: Rec) => s + (Number(c.amount) || 0), 0))}
                  </summary>
                  <ul className="mt-1 grid max-h-40 gap-1 overflow-auto text-xs">
                    {[...(g.contributions || [])].reverse().map((c: Rec, i: number) => (
                      <li key={`${c.at}-${i}`} className="flex justify-between rounded bg-[#f7efe0] px-2 py-1">
                        <span>{String(c.at).slice(0, 10)} · recorded contribution (no money moved by Concord)</span>
                        <span className="font-mono">{money(c.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <input aria-label={`Contribution amount for ${g.name}`} inputMode="decimal" placeholder="Contribution recorded"
                  value={amounts[g.id] || ''} onChange={(e) => setAmounts({ ...amounts, [g.id]: e.target.value })}
                  className="w-44 rounded-lg border border-[#d8c9a8] bg-white px-2 py-1.5 text-sm text-[#2b2118] outline-none focus:border-[#14532d]" />
                <button type="button" className={btnWalnut} style={{ background: WALNUT }} disabled={!amounts[g.id]}
                  onClick={() => p.act(async () => { const r: any = await run('goals-contribute', { id: g.id, amount: Number(amounts[g.id]) }); setAmounts({ ...amounts, [g.id]: '' }); return r.note; })}>
                  Record contribution
                </button>
                <button type="button" className={btnGhost} aria-label={`Delete goal ${g.name}`}
                  onClick={() => p.act(async () => { await run('goals-delete', { id: g.id }); return `${g.name} goal record deleted.`; })}>
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      <form className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
        await run('goals-create', {
          name: form.name, target: Number(form.target),
          monthlyContribution: form.monthlyContribution ? Number(form.monthlyContribution) : 0,
          targetDate: form.targetDate || undefined,
        });
        setForm({ name: '', target: '', monthlyContribution: '', targetDate: '' });
        return 'Goal recorded. Progress starts when you record contributions.';
      }); }}>
        <Field label="Goal name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} /></Field>
        <Field label="Target amount"><input required inputMode="decimal" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} className={inputCls} /></Field>
        <Field label="Typed monthly plan (optional)"><input inputMode="decimal" value={form.monthlyContribution} onChange={(e) => setForm({ ...form, monthlyContribution: e.target.value })} className={inputCls} /></Field>
        <Field label="Target date (optional)"><input type="date" value={form.targetDate} onChange={(e) => setForm({ ...form, targetDate: e.target.value })} className={inputCls} /></Field>
        <button type="submit" className={`${btnWalnut} sm:col-span-2 lg:col-span-4`} style={{ background: WALNUT }}><Plus size={14} /> Record goal</button>
      </form>
    </Card>
  );
}

/* ───────────────────────── Investments ───────────────────────── */
function Investments(p: any) {
  const [form, setForm] = useState({ symbol: '', name: '', shares: '', price: '', assetClass: 'equity_us', sector: '' });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [checkup, setCheckup] = useState<Rec | null>(null);
  const [dividends, setDividends] = useState<Rec | null>(null);
  const [cal, setCal] = useState<Rec | null>(null);
  const [loss, setLoss] = useState<Rec | null>(null);
  const [taxRate, setTaxRate] = useState('');
  const [plans, setPlans] = useState<Rec[]>([]);
  const [plan, setPlan] = useState({ symbol: '', amount: '', cadence: 'monthly' });
  const [query, setQuery] = useState('');
  useEffect(() => { run('recurring-list').then((r: any) => setPlans(r.plans || [])).catch(() => {}); }, [p.holdings.length]);
  const rows = p.holdings.filter((h: Rec) => !query || `${h.symbol} ${h.name} ${h.assetClass} ${h.sector}`.toLowerCase().includes(query.toLowerCase()));
  const allocSum = p.allocation.reduce((s: number, a: Rec) => s + a.share, 0);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
      <Card title="Recorded holdings" sub="Records only — no buy, sell or trade happens here, and prices are the ones you record, not a live feed."
        right={<span className="relative"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
          <input aria-label="Search holdings" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search to narrow" className={`${inputCls} pl-7`} /></span>}>
        <p className="mb-3 text-sm">Recorded holdings value <strong className="font-mono">{money(p.total)}</strong> across {p.holdings.length} record(s).</p>
        {p.allocation.length > 0 && (
          <div className="mb-4 grid gap-1.5">
            {p.allocation.map((a: Rec) => (
              <div key={a.k} className="grid grid-cols-[110px_minmax(0,1fr)_90px] items-center gap-2 text-sm">
                <span className="truncate">{a.k}</span>
                <Bar value={a.share} max={100} label={`${a.k} allocation`} />
                <span className="text-right font-mono text-xs">{pct(a.share)} · {money(a.v)}</span>
              </div>
            ))}
            <p className="text-xs" style={{ color: '#6b5636' }}>Allocation shares sum to {allocSum.toFixed(1)}% of recorded holdings value.</p>
          </div>
        )}
        {rows.length === 0 ? <Empty>{p.holdings.length ? 'No recorded holdings match that search.' : 'No holdings recorded yet. Record one below with a price you state — no price is assumed or fetched.'}</Empty> : (
          <ul className="grid gap-2">
            {rows.map((h: Rec) => (
              <li key={h.id} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-2.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{h.symbol}</strong>
                  <span className="font-mono text-sm">{h.shares} × {money(h.price)} = {money(h.value)}</span>
                </div>
                <p className="text-xs" style={{ color: '#6b5636' }}>
                  {h.name} · {h.assetClass}{h.sector ? ` · ${h.sector}` : ''} · recorded cost basis {money(h.costBasis)}/share
                  {h.dividendYield ? ` · recorded yield ${pct(Number(h.dividendYield) * 100)}` : ''}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <input aria-label={`New recorded price for ${h.symbol}`} inputMode="decimal" placeholder="Update recorded price"
                    value={prices[h.id] || ''} onChange={(e) => setPrices({ ...prices, [h.id]: e.target.value })}
                    className="w-44 rounded-lg border border-[#d8c9a8] bg-white px-2 py-1 text-xs text-[#2b2118] outline-none focus:border-[#14532d]" />
                  <button type="button" className={btnGhost} disabled={!prices[h.id]}
                    onClick={() => p.act(async () => { await run('holdings-update-price', { id: h.id, price: Number(prices[h.id]) }); return `${h.symbol} recorded price updated from your entry.`; })}>
                    Save recorded price
                  </button>
                  <button type="button" className={btnGhost} aria-label={`Remove holding ${h.symbol}`}
                    onClick={() => p.act(async () => { await run('holdings-remove', { id: h.id }); return `${h.symbol} holding record removed. Nothing was sold.`; })}>
                    <Trash2 size={12} /> Remove record
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
          await run('holdings-add', { symbol: form.symbol, name: form.name || undefined, shares: Number(form.shares), price: Number(form.price), assetClass: form.assetClass, sector: form.sector || undefined });
          setForm({ symbol: '', name: '', shares: '', price: '', assetClass: 'equity_us', sector: '' });
          return 'Holding recorded at the price you stated. Nothing was bought.';
        }); }}>
          <Field label="Symbol"><input required value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} className={inputCls} /></Field>
          <Field label="Name (optional)"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} /></Field>
          <Field label="Shares recorded"><input required inputMode="decimal" value={form.shares} onChange={(e) => setForm({ ...form, shares: e.target.value })} className={inputCls} /></Field>
          <Field label="Recorded price per share"><input required inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className={inputCls} /></Field>
          <Field label="Asset class">
            <select value={form.assetClass} onChange={(e) => setForm({ ...form, assetClass: e.target.value })} className={inputCls}>
              {['equity_us', 'equity_intl', 'bonds', 'reits', 'cash', 'crypto', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </Field>
          <Field label="Sector (optional)"><input value={form.sector} onChange={(e) => setForm({ ...form, sector: e.target.value })} className={inputCls} /></Field>
          <button type="submit" className={`${btnWalnut} sm:col-span-2 lg:col-span-3`} style={{ background: WALNUT }}><Plus size={14} /> Record holding</button>
        </form>
      </Card>

      <div className="grid content-start gap-4">
        <Card title="Checkup — recorded facts" sub="Comparison against an example target compiled in the macro. Observations only, not advice.">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={btnWalnut} style={{ background: WALNUT }} disabled={!p.holdings.length}
              onClick={() => p.act(async () => { setCheckup(await run('investment-checkup')); return 'Checkup computed from recorded holdings.'; })}>
              Run checkup
            </button>
            <button type="button" className={btnGhost} onClick={() => p.act(async () => {
              setDividends(await run('dividends-summary'));
              const dc: any = await run('dividends-calendar', { days: 90 });
              const ec: any = await run('earnings-calendar', { days: 90 });
              setCal({ dividends: dc, earnings: ec });
              return 'Dividend and earnings records loaded from holding fields you recorded.';
            })}>Dividends & dates</button>
          </div>
          {checkup && (
            <div className="mt-3 grid gap-2 text-sm">
              <ul className="grid gap-1">
                {checkup.allocation.map((a: Rec) => (
                  <li key={a.assetClass} className="flex justify-between gap-2">
                    <span>{a.assetClass}</span>
                    <span className="font-mono text-xs">{pct(a.current)}{a.target != null ? ` vs example ${a.target}% (${a.rebalanceAction})` : ' · no example target'}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs" style={{ color: '#6b5636' }}>{checkup.targetBasis}</p>
              {(checkup.recommendations || []).map((r: string) => <p key={r} className="rounded-lg bg-[#f1e6cd] px-2 py-1">{r}</p>)}
              <p className="text-xs" style={{ color: '#6b5636' }}>{checkup.disclaimer}</p>
            </div>
          )}
          {dividends && (
            <p className="mt-3 text-sm">Recorded-yield dividends: <span className="font-mono">{money(dividends.totalAnnual)}/yr</span> arithmetic from yields on your holding records
              {dividends.perHolding?.length ? ` (${dividends.perHolding.map((d: Rec) => `${d.symbol} ${money(d.annualDividend)}`).join(', ')})` : ' — no yields recorded'}.
              {cal?.dividends?.unavailable ? ` Dividend dates: ${cal.dividends.unavailable}.` : ''}
              {cal?.earnings?.unavailable ? ` Earnings dates: ${cal.earnings.unavailable}.` : ''}
              {(cal?.dividends?.events || []).map((e: Rec) => <span key={`${e.symbol}${e.date}`} className="block text-xs">{e.date} · {e.symbol} · {money(e.amount)} from recorded yield and pay dates</span>)}
              {(cal?.earnings?.events || []).map((e: Rec) => <span key={`${e.symbol}${e.date}`} className="block text-xs">{e.date} · {e.symbol} earnings date on your record</span>)}
            </p>
          )}
          <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            setLoss(await run('tax-loss-candidates', taxRate ? { taxRate: Number(taxRate) / 100 } : {}));
            return 'Recorded losses listed. Nothing is sold here.';
          }); }}>
            <Field label="Your stated tax rate % (blank = no benefit estimated)">
              <input inputMode="decimal" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} className={inputCls} placeholder="e.g. 22" />
            </Field>
            <button type="submit" className={btnGhost}>List recorded losses</button>
          </form>
          {loss && (
            <div className="mt-2 text-sm">
              {loss.candidates.length === 0 ? <Empty>No recorded holdings are below their recorded cost basis by the threshold.</Empty> : (
                <ul className="grid gap-1">{loss.candidates.map((c: Rec) => (
                  <li key={c.id} className="flex justify-between"><span>{c.symbol} · held {c.heldDays} day(s)</span><span className="font-mono">{money(c.unrealisedLoss)}</span></li>
                ))}</ul>
              )}
              <p className="mt-1">Total recorded loss <span className="font-mono">{money(loss.totalHarvestableLoss)}</span>
                {loss.estimatedTaxBenefit != null ? <> · estimate at your stated rate <span className="font-mono">{money(loss.estimatedTaxBenefit)}</span></> : ' · no benefit estimated without your rate'}.</p>
              <p className="text-xs" style={{ color: '#6b5636' }}>{loss.disclaimer}</p>
            </div>
          )}
        </Card>

        <Card title="Recurring plan records" sub="A plan record only — Concord places no orders and invests nothing.">
          {plans.length === 0 ? <Empty>No recurring plan records.</Empty> : (
            <ul className="grid gap-2">{plans.map((pl) => (
              <li key={pl.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm">
                <span><strong>{pl.symbol}</strong> · {money(pl.amount)} · {pl.cadence} · {pl.status} (record)</span>
                <span className="flex gap-1.5">
                  <button type="button" className={btnGhost} onClick={() => p.act(async () => {
                    const r: any = await run('recurring-pause', { id: pl.id });
                    setPlans(plans.map((x) => x.id === pl.id ? r.plan : x));
                    return `Plan record ${r.plan.status}. No order exists to pause — this is a record.`;
                  })}>{pl.status === 'active' ? 'Pause record' : 'Resume record'}</button>
                  <button type="button" className={btnGhost} aria-label={`Delete plan ${pl.symbol}`}
                    onClick={() => p.act(async () => { await run('recurring-cancel', { id: pl.id }); setPlans(plans.filter((x) => x.id !== pl.id)); return 'Plan record deleted.'; })}>
                    <Trash2 size={12} />
                  </button>
                </span>
              </li>))}</ul>
          )}
          <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            const r: any = await run('recurring-create', { symbol: plan.symbol, amount: Number(plan.amount), cadence: plan.cadence });
            setPlans([...plans, r.plan]); setPlan({ symbol: '', amount: '', cadence: 'monthly' });
            return 'Recurring plan recorded. No order was placed.';
          }); }}>
            <Field label="Symbol"><input required value={plan.symbol} onChange={(e) => setPlan({ ...plan, symbol: e.target.value })} className={inputCls} /></Field>
            <Field label="Planned amount"><input required inputMode="decimal" value={plan.amount} onChange={(e) => setPlan({ ...plan, amount: e.target.value })} className={inputCls} /></Field>
            <Field label="Cadence">
              <select value={plan.cadence} onChange={(e) => setPlan({ ...plan, cadence: e.target.value })} className={inputCls}>
                {['weekly', 'biweekly', 'monthly'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Record plan</button>
          </form>
        </Card>
      </div>
    </div>
  );
}

/* ───────────────────────── Subscriptions ───────────────────────── */
function Subscriptions(p: any) {
  const [query, setQuery] = useState('');
  const [subSort, setSubSort] = useState('monthly');
  const detect = () => p.act(async () => {
    const r: any = await run('subscriptions-detect');
    p.setSubs(r.subscriptions || []);
    return r.subscriptions?.length
      ? `Detected ${r.subscriptions.length} recurring pattern(s) from recorded transactions.`
      : 'No recurring patterns in recorded transactions yet — detection needs at least two similar charges from the same merchant.';
  });
  useEffect(() => { if (p.subs === null) detect(); /* first entry */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const subs: Rec[] = p.subs || [];
  const rows = subs.filter((s) => !query || String(s.merchant).toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => subSort === 'name' ? String(a.merchant).localeCompare(String(b.merchant))
      : subSort === 'evidence' ? (b.occurrences || 0) - (a.occurrences || 0)
      : (b.monthlyAmount || 0) - (a.monthlyAmount || 0));
  const active = subs.filter((s) => s.status !== 'cancelled');
  const monthlyTotal = active.reduce((sum, s) => sum + (Number(s.monthlyAmount) || 0), 0);
  return (
    <Card title="Subscriptions detected from recorded transactions"
      sub="Merchants come only from transactions you recorded — no brand list is seeded. “Review” marks a record here; Concord does not cancel anything with the merchant."
      right={<span className="flex gap-1.5">
        <span className="relative"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
          <input aria-label="Search subscriptions" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search to narrow" className={`${inputCls} pl-7`} /></span>
        <select aria-label="Sort subscriptions" value={subSort} onChange={(e) => setSubSort(e.target.value)} className={`${inputCls} w-auto`}>
          <option value="monthly">Monthly amount</option><option value="evidence">Most evidence</option><option value="name">Name</option>
        </select>
        <button type="button" className={btnWalnut} style={{ background: WALNUT }} onClick={detect}>Detect again</button>
      </span>}>
      <p className="mb-3 text-sm">
        {active.length} active pattern(s) · monthly total <strong className="font-mono">{money(monthlyTotal)}</strong>,
        summed from the rows below (annual/weekly charges converted to a monthly equivalent, labelled per row).
        {subs.length - active.length > 0 ? ` ${subs.length - active.length} marked for review here.` : ''}
      </p>
      {p.subs === null ? <Empty>Detecting from recorded transactions…</Empty>
        : rows.length === 0 ? <Empty>No recurring charges detected in recorded transactions. Record at least two similar charges from the same merchant (Budgets room) and detect again.</Empty>
        : (
          <ul className="grid gap-2 md:grid-cols-2">
            {rows.map((s) => (
              <li key={s.id} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-2.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong className="min-w-0 break-words">{s.merchant}</strong>
                  <span className="font-mono text-sm">{money(s.monthlyAmount)}/mo equivalent</span>
                </div>
                <p className="mt-0.5 text-xs" style={{ color: '#6b5636' }}>
                  {money(s.chargeAmount)} {s.cadence} · {s.occurrences} recorded charge(s) · last {String(s.lastChargedAt).slice(0, 10)} ·
                  next estimated {String(s.nextEstimated).slice(0, 10)} from that cadence · {s.category}
                  {s.status === 'cancelled' ? ' · Marked for review here — not cancelled with the merchant by Concord.' : p.kept.has(s.id) ? ' · Kept (your mark on this screen).' : ''}
                </p>
                {(s.evidence || []).length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-semibold" style={{ color: GREEN }}>
                      Evidence — {(s.evidence || []).length} recorded charge(s) this was detected from
                    </summary>
                    <ul className="mt-1 grid gap-1 text-xs">
                      {(s.evidence || []).map((e: Rec, i: number) => (
                        <li key={`${e.date}-${i}`} className="flex justify-between gap-2 rounded bg-[#f7efe0] px-2 py-1">
                          <span className="min-w-0 truncate">{e.date} · {e.description}</span>
                          <span className="font-mono">{money(e.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="mt-2 flex gap-1.5">
                  <button type="button" className={btnGhost} aria-pressed={p.kept.has(s.id)}
                    onClick={() => { const next = new Set(p.kept); if (next.has(s.id)) next.delete(s.id); else next.add(s.id); p.setKept(next); }}>
                    {p.kept.has(s.id) ? 'Kept' : 'Keep'}
                  </button>
                  {s.status !== 'cancelled' && (
                    <button type="button" className={btnGhost} onClick={() => p.act(async () => {
                      const r: any = await run('subscriptions-cancel', { id: s.id });
                      p.setSubs(subs.map((x) => x.id === s.id ? { ...x, status: 'cancelled' } : x));
                      return r.note;
                    })}>Review — mark here</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
    </Card>
  );
}

/* ───────────────────────── Estimates ───────────────────────── */
function Estimates(p: any) {
  const [tax, setTax] = useState({ wages: '', otherIncome: '', longTermGains: '', shortTermGains: '', deductions: '', withholding: '', filing: 'single' });
  const [taxOut, setTaxOut] = useState<Rec | null>(null);
  const [ret, setRet] = useState({ currentAge: '', retireAge: '', currentSavings: '', annualContribution: '', expectedReturnPct: '', volatilityPct: '', annualSpendInRetirement: '' });
  const [retOut, setRetOut] = useState<Rec | null>(null);
  const [grow, setGrow] = useState({ principal: '', annualRatePct: '', years: '', monthlyContribution: '' });
  const [growOut, setGrowOut] = useState<Rec | null>(null);
  const [debt, setDebt] = useState({ name: '', balance: '', ratePct: '', minimumPayment: '' });
  const [debtOut, setDebtOut] = useState<Rec | null>(null);
  const [credit, setCredit] = useState({ score: '', bureau: 'fico', date: '', utilisationPct: '' });
  const [creditOut, setCreditOut] = useState<Rec | null>(null);
  const [retB, setRetB] = useState({ annualContribution: '', expectedReturnPct: '', retireAge: '' });
  const [retOutB, setRetOutB] = useState<Rec | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  useEffect(() => { run('credit-score-report').then(setCreditOut).catch(() => {}); }, []);
  const num = (v: string) => (v === '' ? undefined : Number(v));

  return (
    <div className="grid gap-4">
      <p className="rounded-2xl px-4 py-3 text-sm" style={{ background: PAPER }}>
        <strong>Estimates only.</strong> Every figure below is arithmetic from inputs you type, with assumptions shown.
        Nothing is pre-filled, no return is guaranteed, and none of this is financial, tax or investment advice. No money moves here.
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Tax estimate — Estimate" sub="Compiled federal bracket table in the macro. Blank fields are treated as zero only where the form says so; enter what applies to you.">
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            setTaxOut(await run('tax-estimate', {
              wages: num(tax.wages) ?? 0, otherIncome: num(tax.otherIncome) ?? 0,
              longTermGains: num(tax.longTermGains) ?? 0, shortTermGains: num(tax.shortTermGains) ?? 0,
              deductions: num(tax.deductions) ?? 0, withholding: num(tax.withholding) ?? 0, filing: tax.filing,
            }));
            return 'Tax estimate computed from your inputs.';
          }); }}>
            {([['wages', 'Wages'], ['otherIncome', 'Other income'], ['longTermGains', 'Long-term gains'], ['shortTermGains', 'Short-term gains'], ['deductions', 'Itemized deductions (blank = standard)'], ['withholding', 'Withholding recorded']] as const).map(([k, label]) => (
              <Field key={k} label={label}><input inputMode="decimal" value={(tax as any)[k]} onChange={(e) => setTax({ ...tax, [k]: e.target.value })} className={inputCls} /></Field>
            ))}
            <Field label="Filing status">
              <select value={tax.filing} onChange={(e) => setTax({ ...tax, filing: e.target.value })} className={inputCls}>
                <option value="single">single</option><option value="married_jointly">married jointly</option>
                <option value="married_separately">married separately</option><option value="head_of_household">head of household</option>
              </select>
            </Field>
            <button type="submit" className={`${btnGreen} self-end`} style={{ background: WALNUT }}>Estimate tax</button>
          </form>
          {taxOut && (
            <div className="mt-3 grid gap-1 text-sm">
              <p>Estimated tax <strong className="font-mono">{money(taxOut.totalTax)}</strong> on taxable income <span className="font-mono">{money(taxOut.taxableIncome)}</span> ·
                effective {pct(Number(taxOut.effectiveRate) * 100)} · marginal {pct(Number(taxOut.marginalRate) * 100)}</p>
              <p>{taxOut.withholdingRecommendation}</p>
              <ul className="list-disc pl-5 text-xs" style={{ color: '#6b5636' }}>
                {(taxOut.assumptions || []).map((a: string) => <li key={a}>{a}</li>)}
              </ul>
              <p className="text-xs font-semibold">{taxOut.disclaimer}</p>
            </div>
          )}
        </Card>

        <Card title="Retirement outlook — Estimate" sub="Seeded simulation from the return and volatility you state. No default return, age or spending is assumed.">
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            const baseInput = {
              currentAge: Number(ret.currentAge), retireAge: Number(ret.retireAge),
              currentSavings: num(ret.currentSavings) ?? 0, annualContribution: num(ret.annualContribution) ?? 0,
              expectedReturn: Number(ret.expectedReturnPct) / 100, volatility: Number(ret.volatilityPct) / 100,
              annualSpendInRetirement: Number(ret.annualSpendInRetirement), paths: 1000,
            };
            setRetOut(await run('retirement-monte-carlo', baseInput));
            if (retB.annualContribution || retB.expectedReturnPct || retB.retireAge) {
              setRetOutB(await run('retirement-monte-carlo', {
                ...baseInput,
                annualContribution: retB.annualContribution ? Number(retB.annualContribution) : baseInput.annualContribution,
                expectedReturn: retB.expectedReturnPct ? Number(retB.expectedReturnPct) / 100 : baseInput.expectedReturn,
                retireAge: retB.retireAge ? Number(retB.retireAge) : baseInput.retireAge,
              }));
              return 'Scenarios A and B computed from your stated assumptions.';
            }
            setRetOutB(null);
            return 'Retirement estimate computed from your stated assumptions.';
          }); }}>
            {([['currentAge', 'Current age'], ['retireAge', 'Retire age'], ['currentSavings', 'Current savings'], ['annualContribution', 'Annual contribution'],
              ['expectedReturnPct', 'Expected return % / yr (you state it)'], ['volatilityPct', 'Volatility % (you state it)'], ['annualSpendInRetirement', 'Annual spend in retirement']] as const).map(([k, label]) => (
              <Field key={k} label={label}><input required={['currentAge', 'retireAge', 'expectedReturnPct', 'volatilityPct', 'annualSpendInRetirement'].includes(k)}
                inputMode="decimal" value={(ret as any)[k]} onChange={(e) => setRet({ ...ret, [k]: e.target.value })} className={inputCls} /></Field>
            ))}
            <div className="grid gap-2 rounded-xl border border-dashed border-[#d8c9a8] p-3 sm:col-span-2">
              <p className="text-xs font-bold uppercase tracking-wide" style={{ color: BRASS }}>Scenario B — compare (optional, same other inputs)</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="B: Annual contribution"><input inputMode="decimal" value={retB.annualContribution} onChange={(e) => setRetB({ ...retB, annualContribution: e.target.value })} className={inputCls} placeholder="Blank = same as A" /></Field>
                <Field label="B: Expected return %"><input inputMode="decimal" value={retB.expectedReturnPct} onChange={(e) => setRetB({ ...retB, expectedReturnPct: e.target.value })} className={inputCls} placeholder="Blank = same as A" /></Field>
                <Field label="B: Retire age"><input inputMode="numeric" value={retB.retireAge} onChange={(e) => setRetB({ ...retB, retireAge: e.target.value })} className={inputCls} placeholder="Blank = same as A" /></Field>
              </div>
            </div>
            <button type="submit" className={`${btnGreen} self-end`} style={{ background: WALNUT }}>Run estimate</button>
          </form>
          {retOut && retOutB && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="pb-1 text-left text-xs" style={{ color: '#6b5636' }}>
                  Scenario compare — same seed and other inputs; only the B fields you changed differ. Estimates, not advice, no outcome guaranteed.
                </caption>
                <thead><tr className="border-b border-[#e0d2b2] text-xs uppercase" style={{ color: BRASS }}>
                  <th className="py-1 pr-2">Scenario</th><th className="py-1 pr-2">Lasted to {retOut.assumptions?.livesTo}</th>
                  <th className="py-1 pr-2">Median final</th><th className="py-1">10th–90th</th></tr></thead>
                <tbody className="font-mono text-xs">
                  {[['A', retOut], ['B', retOutB]].map(([label, o]: any) => (
                    <tr key={label} className="border-b border-[#f1e6cd]">
                      <td className="py-1.5 pr-2 font-sans font-bold">{label}</td>
                      <td className="py-1.5 pr-2">{pct(Number(o.successProbability) * 100)} of paths</td>
                      <td className="py-1.5 pr-2">{money(o.medianFinalBalance)}</td>
                      <td className="py-1.5">{money(o.p10Final)} – {money(o.p90Final)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-xs" style={{ color: '#6b5636' }}>
                A assumptions: save {money(retOut.assumptions?.annualContribution)}/yr, return {pct(Number(retOut.assumptions?.expectedReturn) * 100)}/yr, retire {retOut.assumptions?.retireAge}.
                B assumptions: save {money(retOutB.assumptions?.annualContribution)}/yr, return {pct(Number(retOutB.assumptions?.expectedReturn) * 100)}/yr, retire {retOutB.assumptions?.retireAge}.
              </p>
            </div>
          )}
          {retOut && (
            <div className="mt-3 grid gap-1 text-sm">
              <p>In <strong>{pct(Number(retOut.successProbability) * 100)}</strong> of {retOut.paths} simulated paths the balance lasted to age {retOut.assumptions?.livesTo}.</p>
              <p className="font-mono text-xs">Final balance percentiles — 10th {money(retOut.p10Final)} · median {money(retOut.medianFinalBalance)} · 90th {money(retOut.p90Final)}</p>
              <p className="text-xs" style={{ color: '#6b5636' }}>
                Assumptions you stated: return {pct(Number(retOut.assumptions?.expectedReturn) * 100)}/yr, volatility {pct(Number(retOut.assumptions?.volatility) * 100)},
                save {money(retOut.assumptions?.annualContribution)}/yr to age {retOut.assumptions?.retireAge}, spend {money(retOut.assumptions?.annualSpendInRetirement)}/yr after.
                Same seed replays the same paths.
              </p>
              <p className="text-xs font-semibold">{retOut.disclaimer}</p>
            </div>
          )}
        </Card>

        <Card title="Growth arithmetic — Estimate" sub="Monthly compounding at a rate you state. Arithmetic, not a forecast or guarantee.">
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            setGrowOut(await run('compoundInterest', {
              principal: Number(grow.principal), annualRate: Number(grow.annualRatePct) / 100,
              years: Number(grow.years), monthlyContribution: num(grow.monthlyContribution) ?? 0,
            }));
            return 'Growth arithmetic computed.';
          }); }}>
            {([['principal', 'Principal'], ['annualRatePct', 'Annual rate % (you state it)'], ['years', 'Years'], ['monthlyContribution', 'Monthly contribution']] as const).map(([k, label]) => (
              <Field key={k} label={label}><input required={k !== 'monthlyContribution'} inputMode="decimal" value={(grow as any)[k]} onChange={(e) => setGrow({ ...grow, [k]: e.target.value })} className={inputCls} /></Field>
            ))}
            <button type="submit" className={`${btnWalnut} sm:col-span-2`} style={{ background: WALNUT }}>Compute</button>
          </form>
          {growOut && <p className="mt-3 text-sm">At {growOut.annualRate} for {growOut.years} year(s): <strong className="font-mono">{money(growOut.finalBalance)}</strong>,
            of which contributed <span className="font-mono">{money(growOut.totalContributed)}</span> and arithmetic growth <span className="font-mono">{money(growOut.totalInterest)}</span>. Estimate only — not advice, no return guaranteed.</p>}
        </Card>

        <Card title="Debt payoff arithmetic — Estimate" sub="One debt at the rate and minimum you state. Ordering debts is arithmetic, not advice.">
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            setDebtOut(await run('debtPayoff', { debts: [{ name: debt.name || 'Debt', balance: Number(debt.balance), rate: Number(debt.ratePct) / 100, minimumPayment: Number(debt.minimumPayment) }] }));
            return 'Payoff arithmetic computed.';
          }); }}>
            {([['name', 'Debt name'], ['balance', 'Balance'], ['ratePct', 'Rate % / yr'], ['minimumPayment', 'Monthly payment']] as const).map(([k, label]) => (
              <Field key={k} label={label}><input required={k !== 'name'} inputMode={k === 'name' ? 'text' : 'decimal'} value={(debt as any)[k]} onChange={(e) => setDebt({ ...debt, [k]: e.target.value })} className={inputCls} /></Field>
            ))}
            <button type="submit" className={`${btnWalnut} sm:col-span-2`} style={{ background: WALNUT }}>Compute</button>
          </form>
          {debtOut?.debts?.[0] && (
            <p className="mt-3 text-sm">{debtOut.debts[0].status === 'NOT_COMPUTED'
              ? `Not computed — missing: ${(debtOut.debts[0].missingInputs || []).join(', ')}.`
              : <>Paying <span className="font-mono">{money(debtOut.debts[0].minimumPayment)}/mo</span> at {debtOut.debts[0].rate} clears it in about {debtOut.debts[0].monthsToPayoff} month(s), with about <span className="font-mono">{money(debtOut.debts[0].totalInterest)}</span> interest in this arithmetic. Estimate only — not advice.</>}</p>
          )}
        </Card>

        <Card title="Credit score — reported by you" sub="Concord does not pull credit reports. Log a score from your bureau or issuer and the trend is drawn from your entries.">
          {creditOut?.latest ? (
            <div className="mb-3 text-sm">
              <p>Latest reported <strong className="font-mono">{creditOut.latest.score}</strong> ({creditOut.band}) on {creditOut.latest.date}
                {creditOut.history?.length > 1 ? ` · ${creditOut.delta >= 0 ? '+' : ''}${creditOut.delta} since first entry` : ''}.</p>
              <p className="text-xs" style={{ color: '#6b5636' }}>{creditOut.source}</p>
              {(creditOut.advice || []).map((a: string) => <p key={a} className="mt-1 rounded-lg bg-[#f1e6cd] px-2 py-1">{a}</p>)}
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {creditOut.history.map((h: Rec) => (
                  <li key={h.id} className="rounded-full bg-[#f1e6cd] px-2 py-0.5 font-mono text-[11px]">{h.date} · {h.score} · {h.bureau}
                    <button type="button" aria-label={`Delete score ${h.date}`} className="ml-1"
                      onClick={() => p.act(async () => { await run('credit-score-delete', { id: h.id }); setCreditOut(await run('credit-score-report')); return 'Score entry deleted.'; })}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : <Empty>No credit-score readings logged yet.</Empty>}
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            await run('credit-score-record', {
              score: Number(credit.score), bureau: credit.bureau,
              date: credit.date || undefined, utilisationPct: num(credit.utilisationPct),
            });
            setCreditOut(await run('credit-score-report'));
            setCredit({ score: '', bureau: 'fico', date: '', utilisationPct: '' });
            return 'Score recorded as reported by you.';
          }); }}>
            <Field label="Score you were given (300–850)"><input required inputMode="numeric" value={credit.score} onChange={(e) => setCredit({ ...credit, score: e.target.value })} className={inputCls} /></Field>
            <Field label="Source">
              <select value={credit.bureau} onChange={(e) => setCredit({ ...credit, bureau: e.target.value })} className={inputCls}>
                {['fico', 'equifax', 'experian', 'transunion', 'vantagescore'].map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </Field>
            <Field label="Date"><input type="date" value={credit.date} onChange={(e) => setCredit({ ...credit, date: e.target.value })} className={inputCls} /></Field>
            <Field label="Utilisation % (optional, as reported)"><input inputMode="decimal" value={credit.utilisationPct} onChange={(e) => setCredit({ ...credit, utilisationPct: e.target.value })} className={inputCls} /></Field>
            <button type="submit" className={`${btnWalnut} sm:col-span-2`} style={{ background: WALNUT }}>Record reported score</button>
          </form>
        </Card>

        <FxCard act={p.act} />
        <Card title="Ask about your recorded numbers" sub="The assistant describes records in this lens only. It does not give financial advice or recommendations.">
          <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); p.act(async () => {
            const r: any = await run('assistant-ask', { question });
            setAnswer(r.answer || '');
            return 'Answer computed from recorded context.';
          }); }}>
            <Field label="Question"><input required value={question} onChange={(e) => setQuestion(e.target.value)} className={inputCls} placeholder="What do my recorded bills add up to each month?" /></Field>
            <button type="submit" className={btnGreen} style={{ background: GREEN }}>Ask</button>
          </form>
          {answer && <p className="mt-3 whitespace-pre-wrap rounded-xl bg-[#f1e6cd] px-3 py-2 text-sm">{answer}</p>}
        </Card>
      </div>
    </div>
  );
}

/* ───────────────────────── Plaid linking (read-only) ───────────────────────── */

function loadPlaidScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = window as any;
    if (w.Plaid) { resolve(); return; }
    const existing = document.querySelector('script[data-plaid-link]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Plaid Link script failed to load.')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    script.async = true;
    script.dataset.plaidLink = '1';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Plaid Link script failed to load — check your connection and try again. Nothing was linked.'));
    document.head.appendChild(script);
  });
}

function PlaidCard({ plaid, act }: { plaid: Rec | null; act: any }) {
  const [linkError, setLinkError] = useState('');
  const [armed, setArmed] = useState('');
  const [deleteChoice, setDeleteChoice] = useState<Record<string, string>>({});
  const [deleteAllText, setDeleteAllText] = useState('');

  if (!plaid) {
    return (
      <Card title="Link your accounts" sub="Read-only balances and transactions via Plaid.">
        <p className="flex items-center gap-2 text-sm"><Loader2 className="animate-spin" size={14} /> Checking whether account linking is set up on this server…</p>
      </Card>
    );
  }

  const connect = () => act(async () => {
    setLinkError('');
    const tokenRes: any = await run('plaid-link-token');
    await loadPlaidScript();
    const w = window as any;
    if (!w.Plaid?.create) throw new Error('Plaid Link did not initialise. Nothing was linked.');
    return await new Promise<string>((resolve, reject) => {
      const handler = w.Plaid.create({
        token: tokenRes.linkToken,
        onSuccess: async (publicToken: string, metadata: any) => {
          try {
            const exchanged: any = await run('plaid-exchange', {
              publicToken,
              institution: {
                name: metadata?.institution?.name,
                institutionId: metadata?.institution?.institution_id,
              },
            });
            const synced: any = await run('plaid-sync', { itemId: exchanged.item.id });
            resolve(`${exchanged.note} Synced ${synced.added} transaction(s); balances are as of ${String(synced.syncedAt).slice(0, 10)}.`);
          } catch (err: any) { reject(err); }
        },
        onExit: (err: any) => {
          if (err) setLinkError(`Plaid Link closed with an error (${err.error_code || 'unknown'}). Nothing was linked — your bank password was never sent to Concord.`);
          else setLinkError('Plaid Link closed before finishing. Nothing was linked.');
          resolve('Linking cancelled — nothing was linked.');
        },
      });
      handler.open();
    });
  });

  return (
    <Card title="Link your accounts — read-only" sub="Balances and transactions via Plaid. Concord cannot move money, pay bills, or trade.">
      <p className="flex gap-2 rounded-xl bg-[#e7f0e4] px-3 py-2 text-xs leading-relaxed" style={{ color: '#23402a' }}>
        <ShieldCheck size={15} className="mt-0.5 shrink-0" />
        <span>{plaid.consent}</span>
      </p>
      {plaid.sandbox && (
        <p className="mt-2 rounded-xl bg-[#fdf3d7] px-3 py-2 text-xs font-semibold text-[#7a5b12]">
          Sandbox mode: this server is configured for Plaid test institutions and test data only — not a real bank, and nothing here is real money.
        </p>
      )}
      {!plaid.configured ? (
        <div className="mt-3 grid gap-2 break-words text-sm">
          <p><strong>Account linking is not set up on this server yet.</strong> No connect button is shown because there is nothing real to connect to — manual records and manual import below still work fully.</p>
          <p className="text-xs" style={{ color: '#6b5636' }}>
            Operator setup owed: create a Plaid account, enable the Transactions product, then set these server environment variables
            (names only — values never go in chat or the repo): {(plaid.missing || []).map((m: string) => <code key={m} className="mr-1 inline-block max-w-full break-all rounded bg-[#f1e6cd] px-1 py-0.5 font-mono text-[11px]">{m}</code>)}
            Start with <code className="inline-block max-w-full break-all rounded bg-[#f1e6cd] px-1 py-0.5 font-mono text-[11px]">PLAID_ENV=sandbox</code> to walk a test institution first.
          </p>
        </div>
      ) : (
        <div className="mt-3 grid gap-3">
          <button type="button" className={btnGreen} style={{ background: GREEN }} onClick={connect}>
            <Link2 size={14} /> Connect a bank with Plaid{plaid.sandbox ? ' (sandbox test institution)' : ''}
          </button>
          {linkError && <p role="alert" className="rounded-xl bg-[#fbe9e7] px-3 py-2 text-sm text-[#8c2f1b]">{linkError}</p>}
          {(plaid.items || []).length === 0
            ? <Empty>No institutions linked yet. Linking reads balances and transactions only; you can disconnect and delete the imported data at any time.</Empty>
            : (
              <ul className="grid gap-3">
                {plaid.items.map((item: Rec) => (
                  <li key={item.id} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <strong className="text-sm">{item.institutionName}</strong>
                      <span className="text-xs" style={{ color: '#6b5636' }}>
                        {item.environment === 'sandbox' ? 'Sandbox test institution · ' : ''}
                        {item.status === 'needs_reauth' ? 'Needs you to sign in again at Plaid'
                          : item.status === 'sync_error' ? 'Last sync failed'
                          : item.lastSyncAt ? `Synced ${String(item.lastSyncAt).slice(0, 10)}` : 'Linked, not synced yet'}
                      </span>
                    </div>
                    {item.lastError && <p className="mt-1 text-xs text-[#8c2f1b]">{item.lastError}</p>}
                    <ul className="mt-2 grid gap-1 text-sm">
                      {(item.accounts || []).map((a: Rec) => (
                        <li key={a.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-[#f7efe0] px-2.5 py-1.5">
                          <span className="min-w-0">
                            <strong>{a.name}</strong>{a.mask ? ` ····${a.mask}` : ''}
                            <span className="block text-[11px]" style={{ color: '#6b5636' }}>
                              {a.accountType || a.kind}{a.accountSubtype ? ` · ${a.accountSubtype}` : ''} · Linked account via Plaid
                              {a.balanceAsOf ? ` · balance as of ${String(a.balanceAsOf).slice(0, 10)}` : ''}
                              {a.availableBalance != null ? ` · available ${money(a.availableBalance)}` : ''}
                              {a.creditLimit ? ` · limit ${money(a.creditLimit)}` : ''}
                            </span>
                          </span>
                          <span className="font-mono font-semibold">{money(a.balance)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button type="button" className={btnGhost} onClick={() => act(async () => {
                        const r: any = await run('plaid-sync', { itemId: item.id });
                        return `Synced ${item.institutionName}: ${r.added} added, ${r.modified} updated, ${r.removed} removed. Balances as of ${String(r.syncedAt).slice(0, 10)}.`;
                      })}><RefreshCw size={12} /> Sync now</button>
                      <select aria-label={`Disconnect choice for ${item.institutionName}`}
                        value={deleteChoice[item.id] || 'keep'}
                        onChange={(e) => { setDeleteChoice({ ...deleteChoice, [item.id]: e.target.value }); setArmed(''); }}
                        className="rounded-lg border border-[#d8c9a8] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#14532d]">
                        <option value="keep">On disconnect: keep imported records as manual</option>
                        <option value="delete">On disconnect: delete imported records</option>
                      </select>
                      <button type="button" className={btnGhost} onClick={() => {
                        if (armed !== item.id) { setArmed(item.id); return; }
                        setArmed('');
                        act(async () => {
                          const r: any = await run('plaid-disconnect', { itemId: item.id, deleteImported: deleteChoice[item.id] === 'delete' });
                          return r.note;
                        });
                      }}>
                        {armed === item.id ? 'Tap again to confirm disconnect' : 'Disconnect institution'}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          <details className="rounded-xl border border-[#e8cfc8] bg-[#fff8f5] px-3 py-2">
            <summary className="cursor-pointer text-sm font-semibold text-[#8c2f1b]">Delete my linked financial data</summary>
            <p className="mt-1 text-xs leading-relaxed">
              Disconnects every linked institution at Plaid, deletes the encrypted access tokens, and deletes the linked accounts and
              imported transactions. Manual records you typed are untouched. Type DELETE to confirm.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input aria-label="Type DELETE to confirm" value={deleteAllText} onChange={(e) => setDeleteAllText(e.target.value)}
                placeholder="DELETE" className={`${inputCls} w-36`} />
              <button type="button" className={btnGhost} disabled={deleteAllText !== 'DELETE'} onClick={() => act(async () => {
                const r: any = await run('plaid-delete-all-data', { confirm: 'DELETE' });
                setDeleteAllText('');
                return r.note;
              })}>Delete linked data</button>
            </div>
          </details>
        </div>
      )}
      {(plaid.audit || []).length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold" style={{ color: GREEN }}>
            Link activity log — {(plaid.audit || []).length} event(s), no secrets stored
          </summary>
          <ul className="mt-1 grid gap-1 text-xs" style={{ color: '#6b5636' }}>
            {[...(plaid.audit || [])].reverse().slice(0, 12).map((e: Rec, i: number) => (
              <li key={`${e.at}-${i}`}>{String(e.at).slice(0, 10)} · {e.event}{e.institutionName ? ` · ${e.institutionName}` : ''}
                {e.added != null ? ` · ${e.added} added / ${e.modified} updated / ${e.removed} removed` : ''}
                {e.environment === 'sandbox' ? ' · sandbox' : ''}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-2 text-[11px]" style={{ color: '#6b5636' }}>{plaid.webhooks}</p>
    </Card>
  );
}

/* ───────────────────────── Insights from records ───────────────────────── */

function InsightsCard({ act }: { act: any }) {
  const [out, setOut] = useState<Rec | null>(null);
  const [low, setLow] = useState('');
  const [large, setLarge] = useState('');
  const [warnPct, setWarnPct] = useState('90');
  useEffect(() => { run('finance-insights').then(setOut).catch(() => {}); }, []);
  return (
    <Card title="Worth a look — from your records" sub="Computed only from recorded and linked data below. Each line names the records behind it.">
      <form className="mb-3 grid grid-cols-3 gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => {
        setOut(await run('finance-insights', {
          lowBalanceThreshold: low === '' ? undefined : Number(low),
          largeTransactionThreshold: large === '' ? undefined : Number(large),
          envelopeWarnPct: warnPct === '' ? undefined : Number(warnPct),
        }));
        return 'Insights recomputed from your records with your thresholds.';
      }); }}>
        <Field label="Low balance under $"><input inputMode="decimal" value={low} onChange={(e) => setLow(e.target.value)} placeholder="You set it" className={inputCls} /></Field>
        <Field label="Flag over $"><input inputMode="decimal" value={large} onChange={(e) => setLarge(e.target.value)} placeholder="You set it" className={inputCls} /></Field>
        <Field label="Envelope warn %"><input inputMode="numeric" value={warnPct} onChange={(e) => setWarnPct(e.target.value)} className={inputCls} /></Field>
        <button type="submit" className={`${btnWalnut} col-span-3`} style={{ background: WALNUT }}><RefreshCw size={13} /> Recompute with my thresholds</button>
      </form>
      {!out ? <Empty>Computing from your records…</Empty>
        : (out.insights || []).length === 0
          ? <Empty>Nothing to flag in the recorded data right now — no bills due soon against balances, no envelope over, no duplicates detected. Link an account or record more and this fills from real records.</Empty>
          : (
            <ul className="grid gap-2">
              {out.insights.map((i: Rec, idx: number) => (
                <li key={`${i.kind}-${idx}`} className="rounded-xl border border-[#e0d2b2] bg-white px-3 py-2">
                  <p className="text-sm"><strong>{i.title}</strong></p>
                  <p className="text-sm" style={{ color: '#4a3826' }}>{i.detail}</p>
                  <p className="mt-0.5 text-[11px]" style={{ color: '#6b5636' }}>Basis: {i.basis} · {Array.isArray(i.records) ? i.records.length : i.records} record(s) behind this</p>
                </li>
              ))}
            </ul>
          )}
      {out?.disclaimer && <p className="mt-2 text-[11px] font-semibold" style={{ color: '#6b5636' }}>{out.disclaimer}</p>}
    </Card>
  );
}

/* ───────────────────────── Cashflow / trend / weekly ───────────────────────── */

function CashflowCard({ txns, act }: { txns: Rec[]; act: any }) {
  const [flow, setFlow] = useState<Rec | null>(null);
  const [trend, setTrend] = useState<Rec | null>(null);
  const [weekly, setWeekly] = useState<Rec | null>(null);
  useEffect(() => {
    run('cashflow-sankey').then(setFlow).catch(() => {});
    run('monthly-trend', { months: 6 }).then(setTrend).catch(() => {});
    run('weekly-commentary').then(setWeekly).catch(() => {});
  }, [txns.length]);
  const cats = (flow?.links || [])
    .filter((l: Rec) => String(l.target).startsWith('cat:'))
    .map((l: Rec) => ({ id: l.target, label: String(l.target).slice(4), value: l.value }));
  const maxCat = Math.max(1, ...cats.map((c: Rec) => c.value || 0));
  return (
    <Card title="Cashflow from recorded transactions" sub="Where recorded income went, by recorded category. Nothing here moves money.">
      {!flow || flow.transactionCount === 0
        ? <Empty>No recorded transactions yet — cashflow draws itself once income and spending are recorded or linked.</Empty>
        : (
          <div className="grid gap-3 text-sm">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#e7f0e4] px-2 py-2"><p className="text-[11px] font-bold uppercase" style={{ color: GREEN }}>Income recorded</p><p className="font-mono font-bold">{money(flow.income)}</p></div>
              <div className="rounded-xl bg-[#f7efe0] px-2 py-2"><p className="text-[11px] font-bold uppercase" style={{ color: BRASS }}>Spending recorded</p><p className="font-mono font-bold">{money(flow.totalSpend)}</p></div>
              <div className="rounded-xl bg-[#f7efe0] px-2 py-2">
                <p className="text-[11px] font-bold uppercase" style={{ color: BRASS }}>{flow.shortfall > 0 ? 'Beyond income recorded' : 'Left over'}</p>
                <p className="font-mono font-bold">{money(flow.shortfall > 0 ? flow.shortfall : flow.netCashFlow)}</p>
              </div>
            </div>
            {flow.shortfall > 0 && <p className="text-xs" style={{ color: '#8c2f1b' }}>Recorded spending is {money(flow.shortfall)} beyond recorded income in this set — shown as a shortfall source so the flows add up, not hidden.</p>}
            <ul className="grid gap-1.5">
              {cats.map((c: Rec) => (
                <li key={c.id}>
                  <div className="flex justify-between text-xs"><span className="font-semibold">{c.label}</span><span className="font-mono">{money(c.value)}</span></div>
                  <div className="mt-0.5 h-2 overflow-hidden rounded-full bg-[#efe3cb]" role="img" aria-label={`${c.label} ${money(c.value)}`}>
                    <div className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.round((c.value / maxCat) * 100)}%`, background: GREEN }} />
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-[11px]" style={{ color: '#6b5636' }}>{flow.basis} · {flow.transactionCount} transaction(s)</p>
          </div>
        )}
      {weekly && (
        <div className="mt-3 rounded-xl bg-[#f7efe0] px-3 py-2 text-sm">
          <p className="text-xs font-bold uppercase tracking-wide" style={{ color: BRASS }}>Last 7 days, recorded only</p>
          <p className="mt-0.5">{weekly.text}</p>
          <p className="text-[11px]" style={{ color: '#6b5636' }}>{weekly.startDate} → {weekly.endDate} · {weekly.basis}</p>
        </div>
      )}
      {trend && (trend.series || []).some((m: Rec) => m.income || m.spend) && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <caption className="pb-1 text-left font-bold uppercase tracking-wide" style={{ color: BRASS }}>Monthly trend — recorded</caption>
            <thead><tr className="border-b border-[#e0d2b2] uppercase" style={{ color: '#6b5636' }}>
              <th className="py-1 pr-2">Month</th><th className="py-1 pr-2">Income</th><th className="py-1 pr-2">Spent</th><th className="py-1 pr-2">Net</th><th className="py-1">Kept</th></tr></thead>
            <tbody className="font-mono">
              {trend.series.map((m: Rec) => (
                <tr key={m.month} className="border-b border-[#f1e6cd]">
                  <td className="whitespace-nowrap py-1 pr-2 font-sans font-semibold">{m.month}</td>
                  <td className="py-1 pr-2">{money(m.income)}</td><td className="py-1 pr-2">{money(m.spend)}</td>
                  <td className="py-1 pr-2">{money(m.net)}</td>
                  <td className="py-1">{m.savingsRate == null ? <span className="whitespace-nowrap font-sans" style={{ color: '#6b5636' }}>no recorded income</span> : pct(m.savingsRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" className={`${btnGhost} mt-3`} onClick={() => act(async () => {
        setFlow(await run('cashflow-sankey'));
        setTrend(await run('monthly-trend', { months: 6 }));
        setWeekly(await run('weekly-commentary'));
        return 'Cashflow recomputed from recorded transactions.';
      })}><RefreshCw size={12} /> Recompute</button>
    </Card>
  );
}

/* ───────────────────────── Rollover rules ───────────────────────── */

function RolloverCard({ envelopes, act }: { envelopes: Rec[]; act: any }) {
  const [rules, setRules] = useState<Rec[]>([]);
  const [form, setForm] = useState({ envelopeId: '', mode: 'full', cap: '', goalTarget: '' });
  const loadRules = () => run('rollover-rules-list').then((r: any) => setRules(r.rules || [])).catch(() => {});
  useEffect(() => { loadRules(); }, []);
  return (
    <Card title="Envelope rollover rules" sub="What happens to unspent envelope money at month end. Applying a rule records the carry — it moves no money, and each envelope applies once per month.">
      {rules.length === 0 ? <Empty>No rollover rules set.</Empty> : (
        <ul className="mb-3 grid gap-1.5 text-sm">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2">
              <span><strong>{envelopes.find((e) => e.id === r.envelopeId)?.category || r.envelopeId}</strong>
                <span style={{ color: '#6b5636' }}> · {r.mode === 'capped' ? 'carry up to cap' : r.mode === 'reset' ? 'reset' : 'carry full'}{r.cap ? ` · cap ${money(r.cap)}` : ''}{r.goalTarget ? ` · goal ${money(r.goalTarget)}` : ''}</span></span>
              <span className="flex gap-1.5">
                <button type="button" className={btnGhost} onClick={() => act(async () => {
                  const out: any = await run('rollover-apply');
                  const mine = (out.applied || []).find((a: Rec) => a.envelopeId === r.envelopeId);
                  if (!mine) return 'Rollover applied from recorded spending.';
                  return mine.skipped ? 'Already applied this month — nothing carried twice.'
                    : `Carried ${money(mine.carried)} on the record${mine.toGoal ? `, ${money(mine.toGoal)} toward the goal record` : ''}.`;
                })}>Apply</button>
                <button type="button" className={btnGhost} aria-label="Delete rollover rule" onClick={() => act(async () => {
                  await run('rollover-rule-delete', { id: r.id }); await loadRules(); return 'Rollover rule deleted.';
                })}><Trash2 size={12} /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => {
        await run('rollover-rule-set', {
          envelopeId: form.envelopeId || envelopes[0]?.id, mode: form.mode,
          cap: form.cap === '' ? undefined : Number(form.cap),
          goalTarget: form.goalTarget === '' ? undefined : Number(form.goalTarget),
        });
        await loadRules();
        return 'Rollover rule recorded.';
      }); }}>
        <Field label="Envelope">
          <select required value={form.envelopeId} onChange={(e) => setForm({ ...form, envelopeId: e.target.value })} className={inputCls}>
            <option value="">Choose an envelope</option>
            {envelopes.map((e) => <option key={e.id} value={e.id}>{e.category}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Field label="Mode">
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className={inputCls}>
              <option value="full">Carry full leftover</option><option value="capped">Carry up to cap, rest to goal</option>
              <option value="reset">Reset (carry nothing)</option>
            </select>
          </Field>
          <Field label="Cap $"><input inputMode="decimal" value={form.cap} onChange={(e) => setForm({ ...form, cap: e.target.value })} className={inputCls} /></Field>
          <Field label="Goal target $"><input inputMode="decimal" value={form.goalTarget} onChange={(e) => setForm({ ...form, goalTarget: e.target.value })} className={inputCls} /></Field>
        </div>
        <button type="submit" className={btnWalnut} style={{ background: WALNUT }} disabled={envelopes.length === 0}>Set rollover rule</button>
      </form>
    </Card>
  );
}

/* ───────────────────────── Receipts ───────────────────────── */

function ReceiptsCard({ act }: { act: any }) {
  const [receipts, setReceipts] = useState<Rec[]>([]);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState({ citedDtuId: '', amount: '', source: 'wallet-request', batchId: '', sourceId: '', counterparty: '', note: '' });
  const loadReceipts = () => run('receipt-list', { limit: 100 }).then((r: any) => setReceipts(r.receipts || [])).catch(() => {});
  useEffect(() => { loadReceipts(); }, []);
  const rows = receipts.filter((r) => !query || `${r.citedDtuId} ${r.counterparty} ${r.note} ${r.source}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <Card title="Receipts" sub="Paper trail for a wallet/marketplace transfer the ledger already accepted. Recording a receipt moves no coin and no money again.">
      <span className="relative mb-3 block"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
        <input aria-label="Search receipts" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search receipts" className={`${inputCls} pl-7`} /></span>
      {rows.length === 0 ? <Empty>{receipts.length === 0 ? 'No receipts recorded yet.' : 'No receipts match that search.'}</Empty> : (
        <ul className="mb-3 grid max-h-64 gap-1.5 overflow-auto text-sm">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg bg-white px-3 py-2">
              <span className="flex justify-between gap-2"><strong className="min-w-0 truncate">{r.citedDtuId}</strong><span className="font-mono">{money(r.amount)}</span></span>
              <span className="text-xs" style={{ color: '#6b5636' }}>
                {String(r.recordedAt || r.at || '').slice(0, 10)} · {r.source}{r.batchId ? ` · batch ${r.batchId}` : ''}{r.counterparty ? ` · ${r.counterparty}` : ''}{r.note ? ` · ${r.note}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary className="cursor-pointer text-sm font-semibold" style={{ color: GREEN }}>Record a receipt</summary>
        <form className="mt-2 grid gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => {
          await run('receipt-record', {
            citedDtuId: form.citedDtuId.trim(), amount: Number(form.amount), source: form.source,
            batchId: form.batchId.trim(), sourceId: form.sourceId.trim(),
            counterparty: form.counterparty || undefined, note: form.note || undefined,
          });
          setForm({ citedDtuId: '', amount: '', source: 'wallet-request', batchId: '', sourceId: '', counterparty: '', note: '' });
          await loadReceipts();
          return 'Receipt recorded. No coin or money moved.';
        }); }}>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Cited DTU / work ID"><input required value={form.citedDtuId} onChange={(e) => setForm({ ...form, citedDtuId: e.target.value })} className={inputCls} /></Field>
            <Field label="Amount"><input required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={inputCls} /></Field>
            <Field label="Source">
              <select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} className={inputCls}>
                <option value="wallet-request">Wallet request</option>
                <option value="wallet-schedule">Wallet schedule</option>
                <option value="wallet-split">Wallet split</option>
                <option value="marketplace-order">Marketplace order</option>
              </select>
            </Field>
            <Field label="Batch ID"><input required value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })} className={inputCls} placeholder="From the wallet/marketplace record" /></Field>
            <Field label="Source record ID"><input required value={form.sourceId} onChange={(e) => setForm({ ...form, sourceId: e.target.value })} className={inputCls} placeholder="Request / order ID" /></Field>
            <Field label="Counterparty"><input placeholder="Optional" value={form.counterparty} onChange={(e) => setForm({ ...form, counterparty: e.target.value })} className={inputCls} /></Field>
          </div>
          <Field label="Note"><input placeholder="Optional" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputCls} /></Field>
          <button type="submit" className={btnWalnut} style={{ background: WALNUT }}><Receipt size={14} /> Record receipt</button>
        </form>
      </details>
    </Card>
  );
}

/* ───────────────────────── Manual import (not a bank sync) ───────────────────────── */

function ManualImportCard({ accounts, act }: { accounts: Rec[]; act: any }) {
  const importAccounts = accounts.filter((a) => a.provider === 'manual-import');
  const [accountId, setAccountId] = useState('');
  const [create, setCreate] = useState({ name: '', institution: '', balance: '' });
  const [rows, setRows] = useState('');
  const [result, setResult] = useState<Rec | null>(null);
  const parseRows = () => rows.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split(',').map((x) => x.trim());
    if (parts.length < 3) return { date: '', description: line, amount: NaN };
    const amount = Number(parts[parts.length - 1].replace(/[$ ]/g, ''));
    const maybeCat = parts.length >= 4 && Number.isNaN(Number(parts[parts.length - 1].replace(/[$ ]/g, '')));
    return {
      date: parts[0],
      description: parts.slice(1, maybeCat ? -2 : -1).join(', '),
      amount: maybeCat ? Number(parts[parts.length - 2].replace(/[$ ]/g, '')) : amount,
      category: maybeCat ? parts[parts.length - 1] : undefined,
    };
  });
  return (
    <Card title="Manual import" sub="Paste rows from a statement you downloaded. This is not a bank sync and asks for no credentials — rows are labelled manual import, duplicates are skipped, bad rows are reported.">
      <div className="grid gap-2">
        <Field label="Import into">
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
            <option value="">Create a new manual-import account below</option>
            {importAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.institution ? ` · ${a.institution}` : ''}</option>)}
          </select>
        </Field>
        {!accountId && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Field label="Account name"><input value={create.name} onChange={(e) => setCreate({ ...create, name: e.target.value })} placeholder="Checking" className={inputCls} /></Field>
            <Field label="Institution"><input value={create.institution} onChange={(e) => setCreate({ ...create, institution: e.target.value })} className={inputCls} /></Field>
            <Field label="Balance you state"><input inputMode="decimal" value={create.balance} onChange={(e) => setCreate({ ...create, balance: e.target.value })} className={inputCls} /></Field>
          </div>
        )}
        <Field label="Rows — one per line: date, description, amount[, category]  (spending negative)">
          <textarea value={rows} onChange={(e) => setRows(e.target.value)} rows={5}
            placeholder={'2026-12-01, Groceries, -54.20, Groceries\n2026-12-02, Paycheck, 1200, Income'}
            className={`${inputCls} font-mono text-xs`} />
        </Field>
        <button type="button" className={btnGreen} style={{ background: GREEN }} disabled={!rows.trim() || (!accountId && !create.name.trim())}
          onClick={() => act(async () => {
            let id = accountId;
            if (!id) {
              const linked: any = await run('accounts-sync-link', {
                name: create.name.trim(), institution: create.institution.trim() || undefined,
                balance: create.balance === '' ? undefined : Number(create.balance),
              });
              id = linked.account.id;
              setAccountId(id);
            }
            const out: any = await run('accounts-sync-pull', { accountId: id, transactions: parseRows() });
            setResult(out);
            return `Manual import: ${out.added} added, ${out.deduped} duplicate(s) skipped, ${out.rejected} rejected.`;
          })}>Import these rows</button>
        {result && (
          <div className="rounded-xl bg-[#f7efe0] px-3 py-2 text-sm">
            <p><strong>{result.added}</strong> added · <strong>{result.deduped}</strong> duplicates skipped · <strong>{result.rejected}</strong> rejected</p>
            {(result.rejectedReasons || []).map((r: string) => <p key={r} className="text-xs text-[#8c2f1b]">{r}</p>)}
            <p className="text-[11px]" style={{ color: '#6b5636' }}>{result.note}</p>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ───────────────────────── FX reference rates ───────────────────────── */

function FxCard({ act }: { act: any }) {
  const [fx, setFx] = useState<Rec | null>(null);
  const [query, setQuery] = useState('');
  const [base, setBase] = useState('USD');
  const rates = fx ? Object.entries(fx.rates || {}).filter(([code]) => !query || code.toLowerCase().includes(query.toLowerCase())) : [];
  return (
    <Card title="Currency reference rates" sub="ECB daily reference rates via Frankfurter, read-only. A reference rate is not a quote — no conversion or transfer happens here.">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => {
        setFx(await run('fx-rates', { base }));
        return 'Reference rates loaded with their source date.';
      }); }}>
        <input aria-label="Base currency" value={base} onChange={(e) => setBase(e.target.value.toUpperCase().slice(0, 3))}
          className={`${inputCls} w-24 font-mono uppercase`} placeholder="USD" />
        <button type="submit" className={btnWalnut} style={{ background: WALNUT }}>Load rates</button>
        {fx && (
          <span className="relative min-w-36 flex-1"><Search size={14} className="absolute left-2 top-2.5" style={{ color: BRASS }} />
            <input aria-label="Search currencies" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search EUR, GBP…" className={`${inputCls} pl-7`} /></span>
        )}
      </form>
      {!fx ? <p className="mt-2"><Empty>No rates loaded. If the source is unreachable this says so — no stale or invented rate is shown.</Empty></p> : (
        <div className="mt-3">
          <p className="text-xs" style={{ color: '#6b5636' }}>
            Base {fx.base} · ECB reference date {fx.date} · retrieved {String(fx.retrievedAt).slice(0, 16).replace('T', ' ')} UTC · {fx.source}
          </p>
          <ul className="mt-2 grid max-h-56 grid-cols-2 gap-1 overflow-auto text-sm sm:grid-cols-3">
            {rates.map(([code, rate]: any) => (
              <li key={code} className="flex justify-between rounded-lg bg-white px-2.5 py-1.5">
                <strong>{code}</strong><span className="font-mono">{Number(rate).toLocaleString(undefined, { maximumFractionDigits: 6 })}</span>
              </li>
            ))}
          </ul>
          {rates.length === 0 && <Empty>No currency matches that search.</Empty>}
        </div>
      )}
    </Card>
  );
}
