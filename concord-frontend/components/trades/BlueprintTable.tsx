'use client';
/**
 * Trades — The Blueprint Table (approved look, Ramaj 2026-12-22).
 * Cyanotype sheet hero, numbered takeoff pins linked to quote lines with
 * source tags, plain 5-step flow, Next line, sole amber action, APPROVED
 * stamp only after server-confirmed customer acceptance. Rooms:
 * Jobs · Quote · Schedule · On Site · Invoice · Kits. Money off:
 * invoices are records, payments are not open.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase, FileText, CalendarDays, HardHat, Receipt, LayoutGrid,
  Send, Check, Plus, Clock, Camera, FolderOpen, ShoppingCart, Wallet,
  Ruler, Calendar, Loader2,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

export type Room = 'jobs' | 'quote' | 'schedule' | 'onsite' | 'invoice' | 'kits';
const ROOMS: { id: Room; label: string; icon: typeof Briefcase }[] = [
  { id: 'jobs', label: 'Jobs', icon: Briefcase },
  { id: 'quote', label: 'Quote', icon: FileText },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'onsite', label: 'On site', icon: HardHat },
  { id: 'invoice', label: 'Invoice', icon: Receipt },
  { id: 'kits', label: 'Kits', icon: LayoutGrid },
];
const KITS = ['carpentry', 'plumbing', 'electrical', 'hvac', 'welding', 'masonry', 'construction', 'landscaping'];
const SOURCES = ['Price book', 'Marketplace', 'ConKay design', 'Supplier list', 'Incl. labour'];

interface Line { desc: string; qty: number; unitPrice: number | null; source?: string; priceKnown?: boolean }
interface Quote { id: string; customerId: string; title: string; lineItems: Line[]; subtotal: number; taxRate: number; tax: number; total: number; status: string; jobId?: string; sourceLink?: { product: string; id: string; version: number } | null; warnings?: string[]; designVerdict?: string }
interface Job { id: string; number: string; customerId: string; customerName: string; description: string; status: string; scheduledFor: string | null; assignedTech: string | null; quoteId?: string; lineItems?: Line[]; estimateTotal?: number; invoiceId?: string; sourceLink?: { product: string; id: string; version: number } | null; warnings?: string[] }
interface Invoice { id: string; number: string; customerName: string; jobId: string | null; lineItems: Line[]; subtotal: number; taxRate: number; tax: number; total: number; amountPaid: number; status: string; warnings?: string[] }
interface Customer { id: string; name: string }
interface Tech { id: string; name: string; status?: string }
interface ChangeOrder { id: string; jobId: string; desc: string; amount: number; status: string }

const money = (n: number) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export function stageFor(quote: Quote | null, job: Job | null, invoice: Invoice | null): number {
  if (invoice) return 5;
  if (job && (job.status === 'on-site' || job.status === 'completed' || job.status === 'invoiced')) return 4;
  if (job && job.scheduledFor) return 3;
  if (quote?.status === 'accepted') return 3;
  if (quote?.status === 'sent') return 2;
  return 1;
}
const STEPS = ['Quote', 'Customer approves', 'Schedule', 'Do the work', 'Invoice'];
const PIN_POS = [[36, 63], [58, 66], [58, 46], [45, 33], [72, 33], [27, 40], [45, 82], [76, 70]];

export default function BlueprintTable() {
  const [room, setRoom] = useState<Room>('quote');
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [techs, setTechs] = useState<Tech[]>([]);
  const [changeOrders, setChangeOrders] = useState<ChangeOrder[]>([]);
  const [pricebook, setPricebook] = useState<{ id: string; name: string; price: number }[]>([]);
  const [selQuote, setSelQuote] = useState<string>('');
  const [selJob, setSelJob] = useState<string>('');
  const [pin, setPin] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // forms
  const [custName, setCustName] = useState('');
  const [qForm, setQForm] = useState({ customerId: '', title: '', taxRate: '8' });
  const [lines, setLines] = useState<Line[]>([{ desc: '', qty: 1, unitPrice: 0, source: 'Price book' }]);
  const [sched, setSched] = useState({ date: '', slot: '9', tech: '' });
  const [coForm, setCoForm] = useState({ desc: '', amount: '' });
  const [clockTech, setClockTech] = useState('');
  const [techName, setTechName] = useState('');
  const [sheet, setSheet] = useState<any>(null);
  const [measure, setMeasure] = useState({ dimension: '', value: '', unit: 'mm' });
  const [diff, setDiff] = useState<any>(null);
  const [showNew, setShowNew] = useState(false);

  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get('room') as Room | null;
    if (r && ROOMS.some(x => x.id === r)) setRoom(r);
  }, []);
  const go = (r: Room) => {
    setRoom(r);
    const u = new URL(window.location.href); u.searchParams.set('room', r);
    window.history.replaceState(null, '', u);
    window.scrollTo({ top: 0 });
  };

  const refresh = useCallback(async () => {
    const [q, j, inv, c, t, pb] = await Promise.all([
      lensRun('trades', 'quotes-list', {}), lensRun('trades', 'job-list', {}),
      lensRun('trades', 'invoices-list', {}), lensRun('trades', 'customer-list', {}),
      lensRun('trades', 'technicians-list', {}), lensRun('trades', 'pricebook-list', {}),
    ]);
    const qs = (q.data?.result?.quotes || []) as Quote[];
    const js = (j.data?.result?.jobs || []) as Job[];
    setQuotes(qs); setJobs(js);
    setInvoices((inv.data?.result?.invoices || []) as Invoice[]);
    setCustomers((c.data?.result?.customers || []) as Customer[]);
    setTechs((t.data?.result?.technicians || []) as Tech[]);
    setPricebook((pb.data?.result?.items || pb.data?.result?.pricebook || []) as { id: string; name: string; price: number }[]);
    setSelQuote(prev => prev && qs.some(x => x.id === prev) ? prev : (qs[qs.length - 1]?.id || ''));
    setSelJob(prev => prev && js.some(x => x.id === prev) ? prev : (js[0]?.id || ''));
  }, []);
  useEffect(() => { refresh().catch(e => setError(String(e))); }, [refresh]);

  const quote = quotes.find(q => q.id === selQuote) || null;
  const job = jobs.find(j => j.id === (quote?.jobId || selJob)) || jobs.find(j => j.id === selJob) || null;
  const invoice = invoices.find(i => i.jobId === job?.id) || null;
  const stage = stageFor(quote, job, invoice);

  useEffect(() => {
    if (!job) { setChangeOrders([]); return; }
    lensRun('trades', 'change-order-list', { jobId: job.id })
      .then(r => setChangeOrders((r.data?.result?.changeOrders || []) as ChangeOrder[]))
      .catch(() => setChangeOrders([]));
  }, [job?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(action: string, input: Record<string, unknown>, done: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await lensRun('trades', action, input);
      if (!r.data?.ok) { setError(r.data?.error || 'That did not go through.'); return null; }
      setNotice(done);
      await refresh();
      if (job) { const co = await lensRun('trades', 'change-order-list', { jobId: job.id }).catch(() => null); if (co) setChangeOrders((co.data?.result?.changeOrders || []) as ChangeOrder[]); }
      return r.data.result;
    } catch (e) { setError(String(e)); return null; }
    finally { setBusy(false); }
  }

  const next = useMemo(() => {
    if (!quote && jobs.length === 0) return { text: 'Next: add a customer, then write the first quote.', label: 'Write a quote', run: () => { go('quote'); setShowNew(true); } };
    if (quote?.status === 'draft') return { text: 'Next: mark this quote sent, then share it with the customer. Nothing is delivered until a provider is connected.', label: 'Mark quote sent', run: () => act('quotes-send', { id: quote.id }, 'Quote marked sent. Nothing was delivered — share it from the customer portal.') };
    if (quote?.status === 'sent') return { text: 'Next: waiting on the customer. Record their acceptance here or in the portal.', label: 'Record customer acceptance', run: () => act('portal-quote-respond', { id: quote.id, decision: 'accept' }, 'Accepted — job created from the quote.') };
    if (job && !job.scheduledFor && !invoice) return { text: 'Next: schedule the job.', label: 'Schedule job', run: () => go('schedule') };
    if (job && job.scheduledFor && job.status !== 'on-site' && job.status !== 'completed' && !invoice) return { text: 'Next: head to site and clock in.', label: 'Go on site', run: () => go('onsite') };
    if (job && job.status === 'on-site') return { text: 'Next: finish the work, then mark it done.', label: 'Mark work done', run: () => act('job-update-status', { id: job.id, status: 'completed' }, 'Work marked done.') };
    if (job && job.status === 'completed' && !invoice) return { text: 'Next: invoice this job — quote lines plus approved change orders.', label: 'Invoice this job', run: () => act('invoices-from-job', { jobId: job.id }, 'Invoice created from the job. Payments are not open yet.') };
    if (invoice) return { text: `Next: ${invoice.number} is on record (${invoice.status}). Payments are not open yet — nothing to collect here.`, label: 'View invoice', run: () => go('invoice') };
    return { text: 'Next: pick a job or write a quote.', label: 'Write a quote', run: () => { go('quote'); setShowNew(true); } };
  }, [quote, job, invoice, jobs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const draftSubtotal = lines.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
  const draftTax = draftSubtotal * ((Number(qForm.taxRate) || 0) / 100);

  async function createQuote() {
    const valid = lines.filter(l => l.desc.trim() && Number(l.qty) > 0);
    if (!qForm.customerId || !qForm.title.trim() || valid.length === 0) { setError('Pick a customer, give the quote a title, and add at least one line.'); return; }
    const r = await act('quotes-create', { customerId: qForm.customerId, title: qForm.title, taxRate: Number(qForm.taxRate) || 0, lineItems: valid }, 'Quote saved as a draft.');
    if (r?.quote?.id) { setSelQuote(r.quote.id); setLines([{ desc: '', qty: 1, unitPrice: 0, source: 'Price book' }]); setQForm(f => ({ ...f, title: '' })); setShowNew(false); }
  }

  const sheetLines = quote?.lineItems?.length ? quote.lineItems : (job?.lineItems || []);

  return (
    <div className="min-h-full bg-[#eef3fa] text-[#12315e]">
      <div className="flex">
        {/* slim room rail — desktop */}
        <nav aria-label="Trades rooms" className="sticky top-0 hidden h-screen w-[92px] shrink-0 flex-col items-stretch gap-1 border-r border-[#d4e0f0] bg-white px-2 py-4 md:flex">
          {ROOMS.map(r => {
            const Icon = r.icon; const on = room === r.id;
            return (
              <button key={r.id} type="button" onClick={() => go(r.id)} aria-current={on ? 'page' : undefined}
                className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl text-[13px] font-medium ${on ? 'bg-[#e3edfb] text-[#0b3d91] shadow-[inset_3px_0_0_#f5a623]' : 'text-[#5b7299] hover:bg-[#f2f6fc]'}`}>
                <Icon className="h-5 w-5" />{r.label}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 px-3 pb-24 pt-2 sm:px-5 md:pb-3">
          {/* 5-step flow */}
          <section aria-label="Job flow" className="rounded-2xl bg-white p-2.5 shadow-sm sm:px-5 sm:py-2.5">
            <ol className="flex items-start">
              {STEPS.map((s, i) => {
                const n = i + 1; const cur = n === stage; const done = n < stage;
                return (
                  <li key={s} className="relative flex flex-1 flex-col items-center text-center">
                    {i > 0 && <span aria-hidden className={`absolute left-[-50%] top-[18px] h-0.5 w-full ${done || cur ? 'bg-[#0b3d91]' : 'bg-[#d4e0f0]'}`} />}
                    <span className={`relative z-10 flex h-9 w-9 items-center justify-center rounded-full text-[15px] font-bold ${cur ? 'bg-[#0b3d91] text-white ring-4 ring-[#cfe0f7]' : done ? 'bg-[#0b3d91] text-white' : 'bg-[#e3edfb] text-[#5b7299]'}`}>
                      {done ? <Check className="h-5 w-5" /> : n}
                    </span>
                    {cur && <span className="mt-1 rounded bg-[#e3edfb] px-1.5 text-[11px] font-semibold text-[#0b3d91]">Current</span>}
                    <span className={`mt-0.5 text-[13px] sm:text-sm ${cur ? 'font-bold text-[#0b3d91] underline decoration-[#f5a623] decoration-[3px] underline-offset-4' : 'text-[#5b7299]'}`}>{s}</span>
                  </li>
                );
              })}
            </ol>
            <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-[#e3edfb] pt-2">
              <p className="min-w-[220px] flex-1 text-[15px] font-medium">{next.text}</p>
              <button type="button" disabled={busy} onClick={next.run}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#f5a623] px-6 text-[15px] font-bold text-[#3a2703] shadow hover:bg-[#f7b23e] disabled:opacity-60">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{next.label}
              </button>
            </div>
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            {notice && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-sm text-emerald-900">{notice}</p>}
          </section>

          {room === 'quote' && (
            <div className="mt-2 grid gap-3 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
              <BlueprintSheet lines={sheetLines} pin={pin} setPin={setPin} approved={quote?.status === 'accepted'} title={quote?.title || job?.description || 'No quote selected'} designLink={quote?.sourceLink || job?.sourceLink || null} />
              <section className="min-w-0 rounded-2xl bg-white p-3 shadow-sm" aria-label="Quote">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Quote</h2>
                  <select aria-label="Choose quote" value={selQuote} onChange={e => setSelQuote(e.target.value)} className="min-h-[40px] max-w-[55%] rounded-lg border border-[#c9d8ee] px-2 text-sm">
                    <option value="">— quotes ({quotes.length}) —</option>
                    {quotes.map(q => <option key={q.id} value={q.id}>{q.title} · {q.status}</option>)}
                  </select>
                </div>
                {quote && !showNew ? (
                  <>
                    <p className="mt-1 text-sm text-[#5b7299]">{quote.title} · {customers.find(c => c.id === quote.customerId)?.name || 'Customer'} · {quote.status}</p>
                    {(quote.warnings || []).map((w, i) => <p key={i} role="alert" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{w}</p>)}
                    {quote.sourceLink && <p className="mt-2 text-[12px] text-[#5b7299]">Linked design: {quote.sourceLink.product} · {quote.sourceLink.id} · v{quote.sourceLink.version} — the design stays the original; changes show as “changed since”.</p>}
                    <ul className="mt-3 divide-y divide-[#e3edfb]">
                      {quote.lineItems.map((l, i) => (
                        <li key={i} className={`flex items-center gap-3 py-1 ${pin === i ? 'rounded-lg bg-[#fff4de] px-2' : ''}`}>
                          <button type="button" onClick={() => setPin(i)} aria-label={`Pin ${i + 1} ${l.desc}`} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f5a623] text-[13px] font-bold text-[#3a2703]">{i + 1}</button>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{l.desc}</span>
                            <span className="mt-0.5 inline-block rounded bg-[#e3edfb] px-1.5 py-0.5 text-[11px] font-medium text-[#0b3d91]">{l.source || 'Price book'}</span>
                            <span className="ml-2 text-[12px] text-[#5b7299]">{l.qty} × {l.unitPrice == null ? '—' : money(l.unitPrice)}</span>
                          </span>
                          <span className="font-mono font-semibold">{l.unitPrice == null ? 'price blank — not guessed' : money(l.qty * l.unitPrice)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-1.5 rounded-xl bg-[#eef3fa] p-2 text-sm">
                      <div className="flex justify-between"><span>Subtotal</span><span className="font-mono">{money(quote.subtotal)}</span></div>
                      <div className="flex justify-between"><span>Tax {quote.taxRate}%</span><span className="font-mono">{money(quote.tax)}</span></div>
                      <div className="mt-1 flex justify-between text-base font-bold"><span>Total</span><span className="font-mono">{money(quote.total)}</span></div>
                      <p className="mt-1 text-[12px] text-[#5b7299]">{quote.lineItems.length} item{quote.lineItems.length === 1 ? '' : 's'} · status {quote.status}{quote.jobId ? ' · job created' : ''}</p>
                    </div>
                  </>
                ) : !showNew ? <p className="mt-2 text-sm text-[#5b7299]">{quotes.length ? 'Pick a quote above, or write a new one.' : 'No quotes yet. Write the first one.'}</p> : null}
                {!showNew && (
                  <button type="button" onClick={() => setShowNew(true)} className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#0b3d91] px-4 text-sm font-bold text-[#0b3d91] hover:bg-[#e3edfb]">
                    <Plus className="h-4 w-4" />New quote
                  </button>
                )}

{quote?.sourceLink && (
                  <div className="mt-3">
                    <button type="button" disabled={busy} className="min-h-[44px] rounded-lg border border-[#0b3d91] px-3 text-sm font-semibold text-[#0b3d91]"
                      onClick={async () => { const r = await act('quote-design-diff', { quoteId: quote.id }, 'Design checked against this quote.'); if (r) setDiff(r); }}>
                      Check design for changes
                    </button>
                    {diff && <p className="mt-2 rounded-lg bg-[#eef3fa] px-3 py-2 text-sm">{diff.changedSince ? `Changed since v${diff.fromVersion} → v${diff.toVersion}: ${diff.differences.map((d: any) => d.desc).join(', ')}. ${diff.note}` : 'Design unchanged since this quote.'}</p>}
                  </div>
                )}
                {showNew && (
                <form className="mt-5 border-t border-[#e3edfb] pt-4" onSubmit={e => { e.preventDefault(); createQuote(); }}>
                  <div className="flex items-center justify-between"><h3 className="font-bold">New quote</h3>
                  <button type="button" onClick={() => setShowNew(false)} className="min-h-[40px] rounded-lg px-3 text-sm font-semibold text-[#5b7299] hover:bg-[#eef3fa]">Close</button></div>
                  <div className="mt-2 flex gap-2">
                    <input aria-label="New customer name" value={custName} onChange={e => setCustName(e.target.value)} placeholder="New customer name" className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                    <button type="button" className="min-h-[44px] rounded-lg border border-[#0b3d91] px-3 text-sm font-semibold text-[#0b3d91]"
                      onClick={async () => { if (!custName.trim()) return; const r = await act('customer-upsert', { name: custName.trim() }, 'Customer added.'); if (r?.customer?.id) { setQForm(f => ({ ...f, customerId: r.customer.id })); setCustName(''); } }}>
                      Add customer
                    </button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_90px]">
                    <select aria-label="Customer" value={qForm.customerId} onChange={e => setQForm({ ...qForm, customerId: e.target.value })} className="min-h-[44px] rounded-lg border border-[#c9d8ee] px-2 text-sm">
                      <option value="">— customer —</option>
                      {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <input aria-label="Quote title" value={qForm.title} onChange={e => setQForm({ ...qForm, title: e.target.value })} placeholder="Title, e.g. Kitchen refresh" className="min-h-[44px] rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                    <label className="flex items-center gap-1 text-sm">Tax %<input aria-label="Tax percent" type="number" value={qForm.taxRate} onChange={e => setQForm({ ...qForm, taxRate: e.target.value })} className="min-h-[44px] w-16 rounded-lg border border-[#c9d8ee] px-2 text-sm" /></label>
                  </div>
                  {lines.map((l, i) => (
                    <div key={i} className="mt-2 grid grid-cols-[28px_1fr_64px_96px] items-center gap-2 sm:grid-cols-[28px_1fr_70px_110px_130px]">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f5a623] text-[13px] font-bold text-[#3a2703]">{i + 1}</span>
                      <input aria-label={`Line ${i + 1} description`} value={l.desc} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, desc: e.target.value } : x))} placeholder="Description" className="min-h-[44px] min-w-0 rounded-lg border border-[#c9d8ee] px-2 text-sm" />
                      <input aria-label={`Line ${i + 1} quantity`} type="number" value={l.qty} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, qty: Number(e.target.value) } : x))} className="min-h-[44px] rounded-lg border border-[#c9d8ee] px-2 text-sm" />
                      <input aria-label={`Line ${i + 1} unit price`} type="number" value={l.unitPrice} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, unitPrice: Number(e.target.value) } : x))} className="min-h-[44px] rounded-lg border border-[#c9d8ee] px-2 text-sm" />
                      <select aria-label={`Line ${i + 1} source`} value={l.source} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, source: e.target.value } : x))} className="col-span-4 min-h-[40px] rounded-lg border border-[#c9d8ee] px-2 text-sm sm:col-span-1">
                        {SOURCES.map(s => <option key={s}>{s}</option>)}
                      </select>
                    </div>
                  ))}
                  {pricebook.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {pricebook.slice(0, 8).map(p => (
                        <button key={p.id} type="button" className="rounded-full bg-[#e3edfb] px-2.5 py-1.5 text-[12px] font-medium text-[#0b3d91]"
                          onClick={() => setLines([...lines.filter(l => l.desc.trim()), { desc: p.name, qty: 1, unitPrice: p.price, source: 'Price book' }])}>
                          + {p.name} {money(p.price)}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <button type="button" onClick={() => setLines([...lines, { desc: '', qty: 1, unitPrice: 0, source: 'Price book' }])} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#c9d8ee] px-3 text-sm font-semibold"><Plus className="h-4 w-4" />Add line</button>
                    <span className="text-sm">Total <strong className="font-mono">{money(draftSubtotal + draftTax)}</strong> <span className="text-[#5b7299]">(subtotal {money(draftSubtotal)} + tax {money(draftTax)})</span></span>
                    <button type="submit" disabled={busy} className="ml-auto min-h-[44px] rounded-lg bg-[#0b3d91] px-4 text-sm font-bold text-white disabled:opacity-60">Save draft quote</button>
                  </div>
                </form>
                )}
              </section>
            </div>
          )}

          {room === 'jobs' && (
            <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm sm:p-5" aria-label="Jobs">
              <h2 className="text-lg font-bold">Jobs <span className="text-sm font-medium text-[#5b7299]">({jobs.length} — one store, one status list)</span></h2>
              {jobs.length === 0 && <p className="mt-2 text-sm text-[#5b7299]">No jobs yet. A job appears here when a customer accepts a quote.</p>}
              <ul className="mt-3 grid gap-3 lg:grid-cols-2">
                {jobs.map(j => (
                  <li key={j.id} className={`rounded-xl border p-4 ${job?.id === j.id ? 'border-[#0b3d91] bg-[#f2f6fc]' : 'border-[#d4e0f0]'}`}>
                    <button type="button" className="w-full text-left" onClick={() => { setSelJob(j.id); if (j.quoteId) setSelQuote(j.quoteId); }}>
                      <span className="font-mono text-[12px] text-[#5b7299]">{j.number}</span>
                      <span className="block font-bold">{j.description}</span>
                      <span className="text-sm text-[#5b7299]">{j.customerName} · {j.status}{j.scheduledFor ? ` · ${new Date(j.scheduledFor).toLocaleString()}` : ' · not scheduled'}{j.estimateTotal != null ? ` · estimate ${money(j.estimateTotal)}` : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {room === 'schedule' && (
            <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm sm:p-5" aria-label="Schedule">
              <h2 className="text-lg font-bold">Schedule</h2>
              {!job && <p className="mt-2 text-sm text-[#5b7299]">No job to schedule yet — accept a quote first.</p>}
              {job && (
                <>
                  <p className="mt-1 text-sm">{job.number} · {job.description} · {job.scheduledFor ? `booked ${new Date(job.scheduledFor).toLocaleString()}` : 'not scheduled yet'}</p>
                  <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async e => { e.preventDefault(); if (!sched.date) { setError('Pick a date.'); return; } await act('schedule-set', { jobId: job.id, date: sched.date, slot: Number(sched.slot), tech: sched.tech || undefined }, 'Job scheduled.'); }}>
                    <label className="text-sm">Date<input aria-label="Schedule date" type="date" value={sched.date} onChange={e => setSched({ ...sched, date: e.target.value })} className="mt-1 block min-h-[44px] rounded-lg border border-[#c9d8ee] px-2" /></label>
                    <label className="text-sm">Start hour<input aria-label="Start hour" type="number" min={0} max={23} value={sched.slot} onChange={e => setSched({ ...sched, slot: e.target.value })} className="mt-1 block min-h-[44px] w-24 rounded-lg border border-[#c9d8ee] px-2" /></label>
                    <label className="text-sm">Technician
                      <select aria-label="Technician" value={sched.tech} onChange={e => setSched({ ...sched, tech: e.target.value })} className="mt-1 block min-h-[44px] rounded-lg border border-[#c9d8ee] px-2">
                        <option value="">— unassigned —</option>
                        {techs.map(t => <option key={t.id} value={t.name}>{t.name}</option>)}
                      </select>
                    </label>
                    <button type="submit" disabled={busy} className="min-h-[44px] rounded-lg bg-[#0b3d91] px-4 text-sm font-bold text-white disabled:opacity-60">Book it</button>
                  </form>
                  <ul className="mt-4 divide-y divide-[#e3edfb]">
                    {jobs.filter(j => j.scheduledFor).map(j => (
                      <li key={j.id} className="flex justify-between gap-3 py-2 text-sm"><span>{j.number} · {j.description}</span><span className="text-[#5b7299]">{new Date(j.scheduledFor!).toLocaleString()} · {j.status}</span></li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          {room === 'onsite' && (
            <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm sm:p-5" aria-label="On site">
              <h2 className="text-lg font-bold">On site</h2>
              {!job && <p className="mt-2 text-sm text-[#5b7299]">No job selected.</p>}
              {job && (
                <>
                  <p className="mt-1 text-sm">{job.number} · {job.description} · status <strong>{job.status}</strong></p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => act('job-update-status', { id: job.id, status: 'on-site' }, 'Marked on site.')} className="min-h-[48px] rounded-lg bg-[#0b3d91] px-4 text-sm font-bold text-white disabled:opacity-60">Arrived on site</button>
                    <button type="button" disabled={busy} onClick={() => act('job-update-status', { id: job.id, status: 'completed' }, 'Work marked done.')} className="min-h-[48px] rounded-lg border border-[#0b3d91] px-4 text-sm font-bold text-[#0b3d91] disabled:opacity-60">Work done</button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-end gap-2">
                    <label className="text-sm">Clock in/out as
                      <select aria-label="Clock technician" value={clockTech} onChange={e => setClockTech(e.target.value)} className="mt-1 block min-h-[44px] rounded-lg border border-[#c9d8ee] px-2">
                        <option value="">— technician —</option>
                        {techs.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </label>
                    <button type="button" disabled={busy || !clockTech} onClick={() => act('timesheets-clock-in', { technicianId: clockTech, jobId: job.id }, 'Clocked in on this job.')} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#c9d8ee] px-3 text-sm font-semibold disabled:opacity-50"><Clock className="h-4 w-4" />Clock in</button>
                    <button type="button" disabled={busy || !clockTech} onClick={() => act('timesheets-clock-out', { technicianId: clockTech }, 'Clocked out.')} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#c9d8ee] px-3 text-sm font-semibold disabled:opacity-50"><Clock className="h-4 w-4" />Clock out</button>
                    {techs.length === 0 && (
                      <span className="flex gap-2">
                        <input aria-label="New technician name" value={techName} onChange={e => setTechName(e.target.value)} placeholder="Technician name" className="min-h-[44px] rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                        <button type="button" disabled={busy || !techName.trim()} onClick={async () => { const r = await act('technicians-add', { name: techName.trim() }, 'Technician added.'); if (r?.technician?.id) { setClockTech(r.technician.id); setTechName(''); } }} className="min-h-[44px] rounded-lg border border-[#0b3d91] px-3 text-sm font-semibold text-[#0b3d91] disabled:opacity-50">Add technician</button>
                      </span>
                    )}
                  </div>
                  <form className="mt-5 border-t border-[#e3edfb] pt-4" onSubmit={async e => { e.preventDefault(); const r = await act('change-order-create', { jobId: job.id, desc: coForm.desc, amount: Number(coForm.amount) }, 'Change order saved — approve it to include it on the invoice.'); if (r) setCoForm({ desc: '', amount: '' }); }}>
                    <h3 className="font-bold">Change orders</h3>
                    <ul className="mt-2 divide-y divide-[#e3edfb]">
                      {changeOrders.map(co => (
                        <li key={co.id} className="flex items-center gap-3 py-2 text-sm">
                          <span className="flex-1">{co.desc} · <span className="font-mono">{money(co.amount)}</span> · {co.status}</span>
                          {co.status === 'pending' && <button type="button" disabled={busy} onClick={() => act('change-order-approve', { id: co.id }, 'Change order approved.')} className="min-h-[40px] rounded-lg border border-[#0b3d91] px-3 font-semibold text-[#0b3d91]">Approve</button>}
                        </li>
                      ))}
                      {changeOrders.length === 0 && <li className="py-2 text-sm text-[#5b7299]">None yet. Saved change orders survive reload and approved ones join the invoice.</li>}
                    </ul>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <input aria-label="Change order description" value={coForm.desc} onChange={e => setCoForm({ ...coForm, desc: e.target.value })} placeholder="Extra work, e.g. add outlet" className="min-h-[44px] min-w-[200px] flex-1 rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                      <input aria-label="Change order amount" type="number" value={coForm.amount} onChange={e => setCoForm({ ...coForm, amount: e.target.value })} placeholder="Amount" className="min-h-[44px] w-32 rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                      <button type="submit" disabled={busy} className="min-h-[44px] rounded-lg bg-[#0b3d91] px-4 text-sm font-bold text-white disabled:opacity-60">Save change order</button>
                    </div>
                  </form>
{(job.warnings || []).map((w, i) => <p key={i} className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{w}</p>)}
                  <div className="mt-5 border-t border-[#e3edfb] pt-4">
                    <button type="button" disabled={busy} className="min-h-[44px] rounded-lg border border-[#0b3d91] px-3 text-sm font-semibold text-[#0b3d91]"
                      onClick={async () => { const r = await act('job-build-sheet', { jobId: job.id }, 'Build sheet loaded from the quoted version.'); if (r) setSheet(r); }}>
                      Build sheet (cut list &amp; order)
                    </button>
                    {sheet && (
                      <div className="mt-1.5 rounded-xl bg-[#eef3fa] p-2 text-sm">
                        <p className="font-bold">Cut list</p>
                        <ul>{sheet.cutList.map((c: any) => <li key={c.step}>{c.step}. {c.desc} × {c.qty}</li>)}</ul>
                        <p className="mt-2 font-bold">Build order</p>
                        <ol className="list-decimal pl-5">{sheet.buildOrder.map((s: string, i: number) => <li key={i}>{s}</li>)}</ol>
                        <p className="mt-2">Load test verdict: <strong>{sheet.loadTest.verdict}</strong>{sheet.drawings ? ` · drawings: ${sheet.drawings.product} ${sheet.drawings.id} v${sheet.drawings.version}` : ''}</p>
                      </div>
                    )}
                    <form className="mt-4 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); const r = await act('site-measure', { jobId: job.id, dimension: measure.dimension, value: Number(measure.value), unit: measure.unit }, 'Measurement recorded as a proposed design change — the design is unchanged until ConKay re-solves it.'); if (r) setMeasure({ dimension: '', value: '', unit: 'mm' }); }}>
                      <input aria-label="Measured dimension" value={measure.dimension} onChange={e => setMeasure({ ...measure, dimension: e.target.value })} placeholder="Dimension, e.g. plate width" className="min-h-[44px] min-w-[180px] flex-1 rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                      <input aria-label="Measured value" type="number" value={measure.value} onChange={e => setMeasure({ ...measure, value: e.target.value })} placeholder="Value" className="min-h-[44px] w-28 rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                      <input aria-label="Measured unit" value={measure.unit} onChange={e => setMeasure({ ...measure, unit: e.target.value })} className="min-h-[44px] w-20 rounded-lg border border-[#c9d8ee] px-3 text-sm" />
                      <button type="submit" disabled={busy} className="min-h-[44px] rounded-lg bg-[#0b3d91] px-4 text-sm font-bold text-white disabled:opacity-60">Record site measure</button>
                    </form>
                  </div>
                  <p className="mt-4 flex items-center gap-2 text-sm text-[#5b7299]"><Camera className="h-4 w-4" />Job photos and files live in the job folder (Concord Local) — link below.</p>
                </>
              )}
            </section>
          )}

          {room === 'invoice' && (
            <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm sm:p-5" aria-label="Invoice">
              <h2 className="text-lg font-bold">Invoice</h2>
              <p className="mt-1 text-sm text-[#5b7299]">Invoices are records here. Payments are not open yet — no checkout link, no charge.</p>
              {job && !invoice && (
                <button type="button" disabled={busy} onClick={() => act('invoices-from-job', { jobId: job.id }, 'Invoice created from the job.')} className="mt-3 min-h-[48px] rounded-lg bg-[#0b3d91] px-4 text-sm font-bold text-white disabled:opacity-60">
                  Invoice {job.number} from its quote lines
                </button>
              )}
              <ul className="mt-4 grid gap-3 lg:grid-cols-2">
                {invoices.map(inv => (
                  <li key={inv.id} className="rounded-xl border border-[#d4e0f0] p-4">
                    <div className="flex justify-between"><span className="font-mono text-[12px] text-[#5b7299]">{inv.number}</span><span className="text-sm font-semibold">{inv.status}</span></div>
                    <p className="font-bold">{inv.customerName}</p>{(inv.warnings || []).map((w, i) => <p key={i} className="mt-1 rounded bg-amber-50 px-2 py-1 text-[12px] font-medium text-amber-900">{w}</p>)}
                    <ul className="mt-2 divide-y divide-[#e3edfb] text-sm">
                      {inv.lineItems.map((l, i) => <li key={i} className="flex justify-between py-1.5"><span>{l.desc} <span className="text-[#5b7299]">× {l.qty}</span></span><span className="font-mono">{l.unitPrice == null ? 'blank' : money(l.qty * l.unitPrice)}</span></li>)}
                    </ul>
                    <div className="mt-2 text-sm">
                      <div className="flex justify-between"><span>Subtotal</span><span className="font-mono">{money(inv.subtotal)}</span></div>
                      <div className="flex justify-between"><span>Tax {inv.taxRate}%</span><span className="font-mono">{money(inv.tax)}</span></div>
                      <div className="flex justify-between font-bold"><span>Total</span><span className="font-mono">{money(inv.total)}</span></div>
                    </div>
                  </li>
                ))}
                {invoices.length === 0 && <li className="text-sm text-[#5b7299]">No invoices yet.</li>}
              </ul>
            </section>
          )}

          {room === 'kits' && (
            <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm sm:p-5" aria-label="Kits">
              <h2 className="text-lg font-bold">Kits</h2>
              <p className="mt-1 text-sm text-[#5b7299]">Each trade&rsquo;s calculators and code references. Jobs, customers and invoices stay here in Trades — kits don&rsquo;t keep a second set.</p>
              <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {KITS.map(k => (
                  <Link key={k} href={`/lenses/${k}`} className="flex min-h-[76px] flex-col justify-center rounded-xl border border-[#d4e0f0] bg-[#f7faff] px-4 capitalize hover:border-[#0b3d91]">
                    <span className="font-bold">{k}</span><span className="text-[12px] text-[#5b7299]">calculators &amp; references</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* ecosystem row */}
          <section aria-label="Connected" className="mt-1.5 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Eco href="/lenses/conkay" icon={Ruler} title="Design in ConKay" sub={quote ? 'quote lines carry their source' : 'draw it, then quote it'} />
            <Eco href="/lenses/calendar" icon={Calendar} title="Calendar" sub={job?.scheduledFor ? `booked ${new Date(job.scheduledFor).toLocaleString()}` : 'not booked yet'} />
            <Eco href="/lenses/wallet" icon={Wallet} title="Wallet" sub={invoice ? `${invoice.number} on record · payments not open yet` : 'invoice not sent · payments not open yet'} />
            <Eco href="/lenses/trades?room=onsite" icon={FolderOpen} title="Job folder" sub="photos and files on your computer" />
            <Eco href="/lenses/marketplace" icon={ShoppingCart} title="Materials" sub="source lines from Marketplace" />
          </section>
        </main>
      </div>

      {/* phone bottom bar */}
      <nav aria-label="Trades rooms" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-[#d4e0f0] bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {ROOMS.map(r => {
          const Icon = r.icon; const on = room === r.id;
          return (
            <button key={r.id} type="button" onClick={() => go(r.id)} aria-current={on ? 'page' : undefined}
              className={`flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${on ? 'text-[#0b3d91] shadow-[inset_0_3px_0_#f5a623]' : 'text-[#5b7299]'}`}>
              <Icon className="h-5 w-5" />{r.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

function Eco({ href, icon: Icon, title, sub }: { href: string; icon: typeof Ruler; title: string; sub: string }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-2xl bg-white p-2.5 shadow-sm hover:ring-1 hover:ring-[#0b3d91]">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e3edfb] text-[#0b3d91]"><Icon className="h-5 w-5" /></span>
      <span className="min-w-0"><span className="block truncate text-sm font-bold">{title}</span><span className="block truncate text-[12px] text-[#5b7299]">{sub}</span></span>
    </Link>
  );
}

function BlueprintSheet({ lines, pin, setPin, approved, title, designLink }: { lines: Line[]; pin: number | null; setPin: (n: number) => void; approved: boolean; title: string; designLink: { product: string; id: string; version: number } | null }) {
  const W = '#ffffff', P = '#cfe0f7', F = 'rgba(255,255,255,0.08)';
  return (
    <section aria-label="Blueprint sheet" className="relative min-h-[300px] min-w-0 overflow-hidden rounded-2xl shadow-sm xl:min-h-[240px]"
      style={{ background: 'linear-gradient(160deg,#1758c2 0%,#12499f 55%,#0e3d88 100%)', backgroundImage: 'linear-gradient(rgba(255,255,255,.13) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.13) 1px,transparent 1px),linear-gradient(rgba(255,255,255,.06) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.06) 1px,transparent 1px),linear-gradient(160deg,#1758c2,#0e3d88)', backgroundSize: '120px 120px,120px 120px,24px 24px,24px 24px,100% 100%' }}>
      <div className="absolute left-4 top-4 z-10 flex max-w-[calc(100%-2rem)] items-center gap-2 truncate rounded-lg bg-white/95 px-3 py-2 text-sm font-semibold text-[#12315e] shadow">
        <Ruler className="h-4 w-4 shrink-0" /><span className="truncate">{title}</span>
      </div>
      <p className="absolute left-4 top-[60px] z-10 max-w-[calc(100%-2rem)] rounded-md bg-[#0e3d88]/85 px-2.5 py-1 text-[12px] font-medium text-white">
        {designLink
          ? `Takeoff board for linked design ${designLink.id} v${designLink.version} — drawing is illustrative, pins are the quote lines.`
          : 'Illustrative takeoff board — not this job’s plan. Pins are the quote lines; link a ConKay design for its real plan.'}
      </p>
      <svg viewBox="0 0 800 520" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Kitchen plan line work with numbered takeoff pins">
        {/* dimension lines */}
        <g stroke={P} strokeWidth="1.5">
          <line x1="170" y1="66" x2="670" y2="66" /><path d="M170 66 l10-4 v8 z M670 66 l-10-4 v8 z" fill={P} />
          <line x1="170" y1="56" x2="170" y2="86" /><line x1="670" y1="56" x2="670" y2="86" />
          <line x1="132" y1="96" x2="132" y2="456" /><path d="M132 96 l-4 10 h8 z M132 456 l-4-10 h8 z" fill={P} />
          <line x1="122" y1="96" x2="160" y2="96" /><line x1="122" y1="456" x2="160" y2="456" />
        </g>
        
        
        {/* room shell: double wall */}
        <g fill="none" stroke={W}>
          <rect x="170" y="96" width="500" height="360" strokeWidth="4" />
          <rect x="182" y="108" width="476" height="336" strokeWidth="1.5" />
          {/* window, bottom wall */}
          <g strokeWidth="2"><line x1="330" y1="448" x2="560" y2="448" /><line x1="330" y1="456" x2="560" y2="456" /><line x1="445" y1="444" x2="445" y2="460" /></g>
          {/* door + swing, bottom left */}
          <line x1="262" y1="456" x2="262" y2="372" strokeWidth="3" />
          <path d="M262 372 A84 84 0 0 1 346 456" strokeWidth="1.5" strokeDasharray="4 4" />
        </g>
        {/* top counter run */}
        <g fill={F} stroke={W} strokeWidth="2">
          <rect x="182" y="108" width="476" height="58" />
          <line x1="262" y1="108" x2="262" y2="166" /><line x1="452" y1="108" x2="452" y2="166" /><line x1="562" y1="108" x2="562" y2="166" />
          {/* sink: double bowl + tap */}
          <rect x="300" y="118" width="118" height="38" rx="6" fill="none" />
          <line x1="359" y1="118" x2="359" y2="156" />
          <circle cx="330" cy="137" r="5" fill="none" /><circle cx="389" cy="137" r="5" fill="none" />
          <path d="M359 118 v-8 a10 10 0 0 1 20 0" fill="none" />
          {/* hob: four burners */}
          <rect x="578" y="116" width="66" height="42" rx="4" fill="none" />
          <circle cx="595" cy="129" r="8" fill="none" /><circle cx="627" cy="129" r="6" fill="none" />
          <circle cx="595" cy="147" r="6" fill="none" /><circle cx="627" cy="147" r="9" fill="none" />
        </g>
        {/* left counter run + fridge */}
        <g fill={F} stroke={W} strokeWidth="2">
          <rect x="182" y="166" width="58" height="196" />
          <line x1="182" y1="232" x2="240" y2="232" /><line x1="182" y1="298" x2="240" y2="298" />
          <rect x="182" y="362" width="72" height="82" />
          <line x1="182" y1="386" x2="254" y2="386" />
        </g>
        <text x="218" y="424" fill={W} fontSize="17" textAnchor="middle" fontFamily="ui-monospace,monospace">F</text>
        {/* ceiling lights */}
        <g fill="none" stroke={P} strokeWidth="1.8" strokeDasharray="5 5">
          <circle cx="420" cy="240" r="17" /><circle cx="512" cy="240" r="17" />
          <path d="M408 228 l24 24 M432 228 l-24 24" strokeWidth="1.2" />
          <path d="M500 228 l24 24 M524 228 l-24 24" strokeWidth="1.2" />
        </g>
        {/* island + stools */}
        <g fill={F} stroke={W} strokeWidth="2.5">
          <rect x="340" y="296" width="252" height="84" />
          <rect x="352" y="308" width="228" height="60" fill="none" strokeWidth="1.2" />
        </g>
        <g fill="none" stroke={W} strokeWidth="2">
          {[382, 446, 510].map(cx => (
            <g key={cx}><path d={`M${cx - 22} 398 a22 14 0 0 0 44 0`} /><line x1={cx - 16} y1="404" x2={cx - 16} y2="416" /><line x1={cx + 16} y1="404" x2={cx + 16} y2="416" /></g>
          ))}
        </g>
        {/* floor tile grid hint */}
        <g stroke="rgba(255,255,255,0.18)" strokeWidth="1">
          {[300, 360, 420].map(y => <line key={y} x1="262" y1={y + 60} x2="650" y2={y + 60} />)}
          {[330, 420, 510, 600].map(x => <line key={x} x1={x} y1="386" x2={x} y2="444" />)}
        </g>
        {/* title block */}
        <g stroke={P} strokeWidth="1.5" fill="none">
          <rect x="566" y="472" width="206" height="36" />
          <line x1="566" y1="490" x2="772" y2="490" />
        </g>
        <text x="574" y="485" fill={W} fontSize="12" fontFamily="ui-monospace,monospace">TAKEOFF BOARD · PINS = LINES</text>
        <text x="574" y="503" fill={P} fontSize="12" fontFamily="ui-monospace,monospace">ILLUSTRATIVE · NOT TO SCALE</text>
      </svg>
      {lines.map((l, i) => {
        const [x, y] = PIN_POS[i % PIN_POS.length];
        return (
          <button key={i} type="button" onClick={() => setPin(i)} aria-label={`Takeoff pin ${i + 1}: ${l.desc}`}
            className={`absolute z-10 flex h-10 w-10 -translate-x-1/2 -translate-y-[85%] items-center justify-center rounded-full border-[3px] border-white text-[15px] font-bold text-[#3a2703] shadow-lg transition hover:scale-110 ${pin === i ? 'bg-white ring-4 ring-[#f5a623]' : 'bg-[#f5a623]'}`}
            style={{ left: `${x}%`, top: `${y}%` }}>
            {i + 1}
            <span aria-hidden className="absolute -bottom-[9px] left-1/2 h-0 w-0 -translate-x-1/2 border-x-[7px] border-t-[9px] border-x-transparent border-t-white" />
          </button>
        );
      })}
      {lines.length === 0 && <p className="absolute bottom-4 left-4 z-10 rounded-lg bg-white/95 px-3 py-2 text-sm text-[#12315e]">Pins appear here, one per quote line, when a quote is selected.</p>}
      {approved && (
        <div aria-label="Approved stamp" className="absolute bottom-6 right-6 z-10 -rotate-6 rounded-md border-4 border-[#f5a623] bg-[#0e3d88]/60 px-4 py-1.5 text-xl font-black tracking-widest text-[#f5a623]">
          APPROVED
        </div>
      )}
    </section>
  );
}
