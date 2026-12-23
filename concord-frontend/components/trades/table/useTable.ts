'use client';

import { useCallback, useEffect, useState } from 'react';
import { tradesAct } from '@/lib/trades/act';
import { workOf, type Customer, type Invoice, type Job, type Quote, type Tech, type Work } from './work';

interface Saved { workList: Work[]; invoices: Invoice[]; customers: Customer[]; techs: Tech[]; priceBook: { id: string; name: string; price: number }[] }
const NONE: Saved = { workList: [], invoices: [], customers: [], techs: [], priceBook: [] };

/** The shop's saved records, what is open on the table, and one way to change them. */
export function useTable() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    const [q, j, i, c, t, p] = await Promise.all([
      tradesAct<{ quotes: Quote[] }>('quotes-list'), tradesAct<{ jobs: Job[] }>('job-list'), tradesAct<{ invoices: Invoice[] }>('invoices-list'),
      tradesAct<{ customers: Customer[] }>('customer-list'), tradesAct<{ technicians: Tech[] }>('technicians-list'), tradesAct<{ items: Saved['priceBook'] }>('pricebook-list'),
    ]);
    setSaved({ workList: workOf(q.quotes, j.jobs, i.invoices), invoices: i.invoices, customers: c.customers, techs: t.technicians, priceBook: p.items });
  }, []);
  const reload = useCallback(async () => {
    try { await load(); setNote(null); } catch (e) { setNote({ text: said(e, 'Your work did not load.'), bad: true }); }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);

  /** Run a change, say how it went, and show what is saved now. Resolves false when it was refused. */
  const run = useCallback(async (fn: () => Promise<string | void>): Promise<boolean> => {
    setBusy(true); setNote(null);
    let ok = true;
    try { const text = await fn(); if (text) setNote({ text }); }
    catch (e) { ok = false; setNote({ text: said(e, 'That did not work. Try again.'), bad: true }); }
    try { await load(); } catch { /* what is on screen stays until the next load */ }
    setBusy(false);
    return ok;
  }, [load]);

  const s = saved ?? NONE;
  const work = s.workList.find((w) => w.id === openId || w.job?.id === openId) ?? s.workList.find((w) => !w.invoice && w.quote?.status !== 'rejected' && w.job?.status !== 'cancelled') ?? s.workList[0] ?? null;
  return { ...s, loaded: !!saved, work, open: setOpenId, busy, note, setNote, run, reload, refresh: () => { load().catch(() => {}); } };
}
const said = (e: unknown, otherwise: string) => (e instanceof Error && e.message ? e.message : otherwise);
