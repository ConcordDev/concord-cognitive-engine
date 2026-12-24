'use client';

/**
 * Trades, The Blueprint Table (look approved 2026-12-22). One piece of work is
 * on the table at a time: its drawing with a pin on every quoted line, which
 * of five steps it is on, and the one next thing to do. Everything shown comes
 * from the saved quote, job and invoice; the APPROVED stamp only from an
 * accepted quote.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Briefcase, CalendarDays, Check, FileText, FolderOpen, HardHat, LayoutGrid, Loader2, Receipt, Ruler, ShoppingCart, type LucideIcon } from 'lucide-react';
import { useLensCommand } from '@/hooks/useLensCommand';
import { ThreadLine } from '@/components/threads/ThreadLine';
import { tradesAct, usd } from '@/lib/trades/act';
import { InvoiceRoom, JobsRoom, OnSiteRoom, ScheduleRoom } from './table/JobRooms';
import { QuoteRoom } from './table/QuoteRoom';
import { RoomTools, isTool, toolList, type ToolId } from './table/RoomTools';
import { GuestWelcome, useGuestBlocked } from '@/components/auth/GuestWelcome';
import css from './table/table.module.css';
import { useTable } from './table/useTable';
import { STEPS, agreedTotal, stageOf, unpriced, when, type Room, type Table, type Work } from './table/work';

const ROOMS: { id: Room; label: string; key: string; icon: LucideIcon }[] = [
  { id: 'jobs', label: 'Jobs', key: 'j', icon: Briefcase },
  { id: 'quote', label: 'Quote', key: 'q', icon: FileText },
  { id: 'schedule', label: 'Schedule', key: 'c', icon: CalendarDays },
  { id: 'onsite', label: 'On site', key: 'o', icon: HardHat },
  { id: 'invoice', label: 'Invoice', key: 'i', icon: Receipt },
  { id: 'kits', label: 'Kits', key: 'k', icon: LayoutGrid },
];
const KITS = [['carpentry', 'Carpentry'], ['plumbing', 'Plumbing'], ['electrical', 'Electrical'], ['hvac', 'Heating and air'], ['welding', 'Welding'], ['masonry', 'Masonry'], ['construction', 'Construction'], ['landscaping', 'Landscaping']];

interface Next { text: string; label: string; run: () => void }

export default function BlueprintTable() {
  const table = useTable();
  const { work, open, loaded, busy, note } = table;
  const visitor = useGuestBlocked(note?.text);
  const [room, setRoom] = useState<Room>('quote');
  const [tool, setTool] = useState<ToolId | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<'new' | 'draft' | null>(null);

  // The address names the room, so a reload or a shared link comes back to it.
  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(window.location.search);
      const at = ROOMS.find((r) => r.id === q.get('room'))?.id ?? 'quote', t = q.get('tool');
      setRoom(at); setTool(isTool(t, at) ? t : null);
      if (q.get('quote')) open(q.get('quote'));
    };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [open]);
  const go = useCallback((to: Room, at: ToolId | null = null) => {
    setRoom(to); setTool(at); setEditing(null);
    if (!at) top.current?.scrollIntoView?.({ block: 'start' });
    const u = new URL(window.location.href);
    u.searchParams.set('room', to);
    if (at) u.searchParams.set('tool', at); else u.searchParams.delete('tool');
    u.searchParams.delete('quote');
    if (u.href !== window.location.href) window.history.pushState(window.history.state, '', u);
  }, []);
  const write = () => { go('quote'); setEditing('new'); };

  // An open tool brings its own letter keys, so the rooms give theirs up until it closes.
  useLensCommand([
    ...ROOMS.map((r) => ({ id: `room-${r.id}`, keys: tool ? undefined : r.key, description: r.label, category: 'navigation' as const, action: () => go(r.id) })),
    ...toolList.map((t) => ({ id: `tool-${t.id}`, description: t.name, category: 'navigation' as const, action: () => go(t.room, t.id) })),
    { id: 'new-quote', keys: tool ? undefined : 'n', description: 'New quote', category: 'actions', action: write },
  ], { lensId: 'trades' });

  const next = nextFor(work, table, go, write, () => { go('quote'); setEditing('draft'); });
  const stage = work ? stageOf(work) : 1, paid = work?.invoice?.status === 'paid';
  const show = (to: Room) => (w: Work) => { open(w.id); if (to !== room) go(to); };

  if (!loaded && visitor) return <div className={css.table} data-lens-theme="trades"><GuestWelcome /></div>;

  return (
    <div ref={top} className={css.table} data-lens-theme="trades">
      <h1 className="sr-only">Trades</h1>
      <div className={css.frame}>
        <nav aria-label="Trades rooms" className={css.rail}>
          {ROOMS.map(({ id, label, key, icon: Icon }) => <button key={id} type="button" className={css.room} aria-current={room === id ? 'page' : undefined} title={`${label} (${key.toUpperCase()})`} onClick={() => { if (tool) table.refresh(); go(id); }}><Icon className="h-5 w-5" aria-hidden />{label}</button>)}
        </nav>

        <div className={css.body}>
          <section aria-label="Where this job is" className={css.card}>
            <ol className={css.steps}>
              {STEPS.map((s, i) => {
                const at = i + 1 < stage || paid ? 'done' : i + 1 === stage ? 'now' : 'later';
                return <li key={s} className={css.step} data-at={at} aria-current={at === 'now' ? 'step' : undefined}><span className={css.dot}>{at === 'done' ? <Check className="h-5 w-5" aria-label="Done" /> : i + 1}</span><b className="font-[inherit]">{s}</b></li>;
              })}
            </ol>
            {loaded ? (
              <div className={css.next}>
                <p>{next.text}</p>
                {editing ? null : <button type="button" disabled={busy} className={`${css.button} ${css.act}`} onClick={next.run}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}{next.label}</button>}
              </div>
            ) : note ? null : <p role="status" className={`${css.next} ${css.muted}`}>Opening your jobs…</p>}
            {note ? <p role={note.bad ? 'alert' : 'status'} className={`mt-3 ${css.note} ${note.bad ? css.bad : ''}`}>{note.text}</p> : null}
            {!loaded && note ? <button type="button" className={`mt-3 ${css.button}`} onClick={() => void table.reload()}>Try again</button> : null}
          </section>

          {work ? <ThreadLine on={threadOf(work)} within="trades" stamp={stampOf(work)} onChange={table.refresh} /> : null}

          {!loaded ? null : room === 'quote' ? <QuoteRoom table={table} editing={editing} setEditing={setEditing} />
            : room === 'jobs' ? <JobsRoom table={table} onOpen={(w) => { open(w.id); go(w.invoice ? 'invoice' : !w.job ? 'quote' : w.job.scheduledFor ? 'onsite' : 'schedule'); }} />
              : room === 'schedule' ? <ScheduleRoom table={table} onOpen={show('onsite')} />
                : room === 'onsite' ? <OnSiteRoom table={table} />
                  : room === 'invoice' ? <InvoiceRoom key={work?.id} table={table} />
                    : (
                      <section className={css.card} aria-label="Kits">
                        <h2>Kits</h2>
                        <p className={css.muted}>Calculators and code references for each trade.</p>
                        <div className={`mt-3 ${css.links}`}>{KITS.map(([id, label]) => <Link key={id} href={`/lenses/${id}`}><b>{label}</b></Link>)}</div>
                      </section>
                    )}

          <RoomTools room={room} tool={tool} onTool={(t) => { table.refresh(); go(room, t); }} />

          <nav aria-label="Goes with this job" className={css.links}>
            {work?.quote?.design ? null : <Place href="/lenses/conkay" icon={Ruler} name="Design in ConKay" says="Draw it, then quote it" />}
            <Place href="/lenses/marketplace" icon={ShoppingCart} name="Marketplace" says="Find materials" />
            <Place href="/lenses/sync" icon={FolderOpen} name="Your computer" says="Files through Concord Local" />
          </nav>
        </div>
      </div>
    </div>
  );
}

function Place({ href, icon: Icon, name, says }: { href: string; icon: LucideIcon; name: string; says: string }) {
  return <Link href={href}><Icon aria-hidden /><span className="min-w-0"><b>{name}</b><small className="break-words">{says}</small></span></Link>;
}

const threadOf = ({ quote, job, invoice }: Work) => (job ? `trades.job:${job.id}` : quote ? `trades.quote:${quote.id}` : invoice ? `trades.invoice:${invoice.id}` : null);
/** Changes whenever something the thread shows has changed here. */
const stampOf = ({ quote, job, invoice }: Work) => JSON.stringify([quote?.status, quote?.total, job?.status, job?.scheduledFor, job?.changeOrders?.map((o) => o.status), invoice?.status, invoice?.amountPaid]);

/** The one next thing, read from the saved records. */
function nextFor(work: Work | null, { run }: Table, go: (r: Room) => void, write: () => void, price: () => void): Next {
  const start = { label: 'Write a quote', run: write };
  if (!work) return { text: 'Start with a quote for your customer.', ...start };
  const { quote, job, invoice } = work;
  if (invoice) return invoice.status === 'paid' ? { text: `${invoice.number} is paid. This job is done.`, ...start } : { text: `${invoice.number} is waiting to be paid.`, label: 'Record a payment', run: () => go('invoice') };
  if (!job && quote) {
    const open = unpriced(quote.lineItems);
    if (quote.status === 'rejected') return { text: 'The customer turned this one down.', ...start };
    if (open.length) return { text: `${open.length === 1 ? 'One line still needs' : `${open.length} lines still need`} your price.`, label: 'Set prices', run: price };
    if (quote.status === 'draft') return { text: 'Give the quote to your customer, then mark it sent. Concord doesn’t deliver it for you.', label: 'Mark as sent', run: () => void run(async () => { await tradesAct('quotes-send', { id: quote.id }); return 'Marked as sent.'; }) };
    return { text: 'Waiting for the customer’s answer.', label: 'Customer said yes', run: () => void run(async () => { await tradesAct('quotes-accept', { id: quote.id }); return 'Approved. The quote is now a job.'; }) };
  }
  if (!job || job.status === 'cancelled') return { text: 'This job was cancelled.', ...start };
  const mark = (status: string, said: string) => () => void run(async () => { await tradesAct('job-update-status', { id: job.id, status }); go(status === 'completed' ? 'invoice' : 'onsite'); return said; });
  if (job.status === 'completed' || job.status === 'invoiced') {
    if (!job.quoteId) return { text: 'The work is finished.', label: 'See invoices', run: () => go('invoice') };
    if (job.changeOrders?.some((o) => o.status === 'draft')) return { text: 'A change is still waiting for the customer’s yes or no.', label: 'Settle the change', run: () => go('onsite') };
    return { text: `The work is finished. ${usd(agreedTotal(job))} to bill.`, label: 'Invoice this job', run: () => go('invoice') };
  }
  if (job.status === 'on-site') return { text: 'Working on site.', label: 'Mark finished', run: mark('completed', 'Marked as finished.') };
  if (!job.scheduledFor) return { text: 'Pick a day for the work.', label: 'Book the job', run: () => go('schedule') };
  return { text: `Booked for ${when(job.scheduledFor)}.`, label: 'Start work', run: mark('on-site', 'Marked as on site.') };
}
