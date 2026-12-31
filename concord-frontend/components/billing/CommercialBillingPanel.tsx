'use client';

/**
 * Commercial billing: Box/org invoicing wired to the real billing
 * macros (commercial-*), which wrap server/economy/commercial-invoicing.
 * Money OFF is named, never faked: no payment button exists here;
 * invoices reconcile against recorded payments only.
 */
import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

type Org = { id: string; name: string; kind: string; billingMode: string; role: string };
type Quote = { id: string; status: string; totalCents: number; kind?: string };
type Invoice = { id: string; status: string; totalCents: number; amountPaidCents: number; milestone?: number | null };
type Agreement = { id: string; status: string; currentPeriod?: string; endPeriod?: string; availableMinutes?: number; bankCapMinutes?: number };
type Overview = {
  org?: Org; quotes: Quote[]; invoices: Invoice[]; serviceAgreements: Agreement[];
  moneyLive: boolean; merchantOfRecord?: string; chargeType?: string; csv?: string;
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const btn = 'min-h-[44px] rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 disabled:opacity-50';
const input = 'min-h-[44px] w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100';
const card = 'rounded-xl border border-zinc-800 bg-zinc-950/60 p-4';

export function CommercialBillingPanel() {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [orgId, setOrgId] = useState<string>('');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [mode, setMode] = useState('concord_direct');
  const [install, setInstall] = useState(true);
  const [node, setNode] = useState(false);
  const [months, setMonths] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const loadOrgs = useCallback(async () => {
    const r = await lensRun('billing', 'commercial-org-list', {});
    if (!r.data.ok) { setError(r.data.error || 'Could not load organizations'); setOrgs([]); return; }
    const list = (r.data.result?.orgs || []) as Org[];
    setOrgs(list);
    if (list.length && !orgId) setOrgId(list[0].id);
  }, [orgId]);

  const loadOverview = useCallback(async (id: string) => {
    if (!id) { setOverview(null); return; }
    const r = await lensRun('billing', 'commercial-overview', { orgId: id });
    if (!r.data.ok) { setError(r.data.error || 'Could not load commercial records'); return; }
    setOverview(r.data.result as Overview);
  }, []);

  useEffect(() => { void loadOrgs(); }, [loadOrgs]);
  useEffect(() => { void loadOverview(orgId); }, [orgId, loadOverview]);

  const act = async (action: string, input: Record<string, unknown>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await lensRun('billing', action, input);
      if (!r.data.ok) { setError(r.data.error || 'Action refused'); return null; }
      setNotice(done);
      await loadOrgs();
      if (orgId) await loadOverview(orgId);
      return r.data.result;
    } finally { setBusy(false); }
  };

  if (orgs === null) return <p className="p-4 text-sm text-zinc-400">Loading organizations…</p>;

  return (
    <section aria-label="Commercial billing" className="space-y-4 p-2 sm:p-4">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold text-zinc-100">Box &amp; organization invoicing</h2>
        <p className="text-sm text-zinc-400">
          Quotes, milestone invoices, maintenance agreements and records export for
          businesses and organizations. Individuals are free — there is no Concord subscription.
        </p>
        {overview && !overview.moneyLive && (
          <p role="status" className="rounded-lg border border-amber-800 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
            Money is OFF: payment collection is not configured/live yet. Quotes and invoices
            are real records; nothing here charges a card.
          </p>
        )}
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-2 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-800 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">{notice}</p>}

      {orgs.length === 0 ? (
        <div className={card}>
          <h3 className="font-medium text-zinc-100">No organization yet</h3>
          <p className="mt-1 text-sm text-zinc-400">Create one to quote a Concord Box, invoice milestones, and keep exportable records.</p>
          <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act('commercial-org-create', { name, kind: 'business', billingMode: mode }, 'Organization created.'); }}>
            <label className="text-sm text-zinc-300">Business name
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} required placeholder="Acme Trades" />
            </label>
            <label className="text-sm text-zinc-300">Billing mode
              <select className={input} value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="concord_direct">Concord direct</option>
                <option value="independent_stripe">Independent Stripe (you are merchant of record)</option>
                <option value="marketplace_connect">Marketplace Connect</option>
              </select>
            </label>
            <button className={btn} disabled={busy || !name.trim()} type="submit">Create organization</button>
          </form>
        </div>
      ) : (
        <>
          <label className="block max-w-md text-sm text-zinc-300">Organization
            <select className={input} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.billingMode})</option>)}
            </select>
          </label>

          <div className={card}>
            <h3 className="font-medium text-zinc-100">New Concord Box quote</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="flex min-h-[44px] items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={install} onChange={(e) => setInstall(e.target.checked)} /> Install ($500)
              </label>
              <label className="flex min-h-[44px] items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={node} onChange={(e) => setNode(e.target.checked)} /> Personalized node ($1,000)
              </label>
              <label className="text-sm text-zinc-300">Maintenance months ($200/mo)
                <input className={input} type="number" min={0} max={36} value={months}
                  onChange={(e) => setMonths(Math.max(0, Math.min(36, Number(e.target.value) || 0)))} />
              </label>
            </div>
            <p className="mt-2 text-xs text-lattice-muted">Hardware is customer-owned and excluded from the Concord total (named pass-through on the quote).</p>
            <button className={`${btn} mt-3`} disabled={busy}
              onClick={() => void act('commercial-box-quote', { orgId, includeInstall: install, includeNode: node, maintenanceMonths: months }, 'Box quote created.')}>
              Create quote
            </button>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className={card}>
              <h3 className="font-medium text-zinc-100">Quotes</h3>
              {!overview || overview.quotes.length === 0
                ? <p className="mt-2 text-sm text-zinc-400">No quotes yet.</p>
                : <ul className="mt-2 space-y-3">{overview.quotes.map((q) => (
                  <li key={q.id} className="rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{q.kind || 'quote'} · {q.status}</span><strong>{money(q.totalCents)}</strong>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {q.status !== 'accepted' && (
                        <button className={btn} disabled={busy} onClick={() => void act('commercial-quote-accept', { quoteId: q.id }, 'Quote accepted.')}>Accept</button>
                      )}
                      <button className={btn} disabled={busy} onClick={() => void act('commercial-invoice-from-quote', { quoteId: q.id, milestone: 1 }, 'Milestone 1 invoice created.')}>Invoice milestone 1</button>
                      <button className={btn} disabled={busy} onClick={() => void act('commercial-invoice-from-quote', { quoteId: q.id, milestone: 2 }, 'Milestone 2 invoice created.')}>Invoice milestone 2</button>
                    </div>
                  </li>))}</ul>}
            </div>
            <div className={card}>
              <h3 className="font-medium text-zinc-100">Invoices</h3>
              {!overview || overview.invoices.length === 0
                ? <p className="mt-2 text-sm text-zinc-400">No invoices yet. Accept a quote, then invoice a milestone.</p>
                : <ul className="mt-2 space-y-3">{overview.invoices.map((inv) => (
                  <li key={inv.id} className="rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{inv.status}{inv.milestone ? ` · milestone ${inv.milestone}` : ''}</span>
                      <strong>{money(inv.amountPaidCents)} / {money(inv.totalCents)}</strong>
                    </div>
                    <button className={`${btn} mt-2`} disabled={busy}
                      onClick={() => void act('commercial-invoice-reconcile', { invoiceId: inv.id }, 'Invoice reconciled against recorded payments.')}>
                      Reconcile
                    </button>
                  </li>))}</ul>}
            </div>
          </div>

          <div className={card}>
            <h3 className="font-medium text-zinc-100">Maintenance agreements</h3>
            {!overview || overview.serviceAgreements.length === 0
              ? <p className="mt-2 text-sm text-zinc-400">No maintenance agreement. Quote maintenance months and accept to start one; elapsed periods roll over automatically inside the paid term.</p>
              : <ul className="mt-2 space-y-2 text-sm text-zinc-300">{overview.serviceAgreements.map((a) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 rounded-lg border border-zinc-800 p-3">
                  <span>{a.status} · period {a.currentPeriod || '—'} → {a.endPeriod || '—'}</span>
                  <span>{a.availableMinutes ?? 0} / {a.bankCapMinutes ?? 0} banked minutes</span>
                </li>))}</ul>}
          </div>
        </>
      )}
    </section>
  );
}
