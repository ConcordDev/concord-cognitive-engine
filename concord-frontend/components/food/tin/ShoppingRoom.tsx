'use client';

import { useCallback, useEffect, useState } from 'react';
import { food, isoDay, weekStart } from './kitchenApi';
import { formatQty } from './lib';

interface Item { key: string; name: string; qty: number | null; unit: string; text: string; status: 'buy' | 'have' | 'replace'; pantryNote: string; got: boolean; from: string[] }
interface List { byAisle: { aisle: string; items: Item[] }[]; totalItems: number; totalToBuy: number; alreadyHave: number; meals: number }

const label = (i: Item) => (i.qty == null ? i.text || i.name : [formatQty(i.qty), i.unit, i.name].filter(Boolean).join(' '));

export function ShoppingRoom() {
  const [list, setList] = useState<List | null>(null);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const start = isoDay(weekStart(new Date()));

  const load = useCallback(async (announce = false) => {
    try {
      const r = await food<List>('shopping-list-grouped', { startDate: start, days: 7 });
      setList(r); setErr('');
      if (announce) setToast(r.totalItems === 0 ? 'Nothing to buy yet. Plan some meals first.' : `Made a list of ${r.totalItems} item${r.totalItems === 1 ? '' : 's'}: ${r.totalToBuy} to buy, ${r.alreadyHave} you already have.`);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not build the list.'); }
  }, [start]);
  useEffect(() => { void load(); }, [load]);

  async function tick(it: Item) {
    const next = !it.got;
    setList((l) => l && ({ ...l, byAisle: l.byAisle.map((a) => ({ ...a, items: a.items.map((x) => (x.key === it.key ? { ...x, got: next } : x)) })) }));
    try { await food('shopping-tick', { key: it.key, got: next }); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save that tick.'); await load(); }
  }
  async function clearTicks() { try { await food('shopping-ticks-clear'); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not clear.'); } }

  const open = list?.byAisle.map((a) => ({ aisle: a.aisle, items: a.items.filter((i) => !i.got) })).filter((a) => a.items.length) ?? [];
  const got = list?.byAisle.flatMap((a) => a.items.filter((i) => i.got)) ?? [];

  return (
    <section aria-label="Shopping list" className="tin-paper" style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 22, flex: 1 }}>Shopping for this week</h2>
        <button type="button" className="tin-btn-primary" onClick={() => load(true)}>Make the list from my plan</button>
      </div>
      {toast && <p role="status" className="tin-muted">{toast}</p>}
      {err && <p role="alert" className="tin-flag-red">{err}</p>}
      {list && list.totalItems === 0 && <div className="tin-card" style={{ padding: 20 }}><p>Nothing on the list. Put recipes in the Week tab and they land here, grouped by aisle.</p></div>}
      {open.map((a) => (
        <section key={a.aisle} className="tin-card" style={{ padding: 12 }} aria-label={a.aisle}>
          <h3 style={{ fontSize: 17 }}>{a.aisle}</h3>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {a.items.map((i) => (
              <li key={i.key} className="tin-shop-row">
                <label style={{ display: 'flex', gap: 10, alignItems: 'center', flex: 1, minHeight: 44 }}>
                  <input type="checkbox" checked={false} onChange={() => tick(i)} style={{ width: 24, minHeight: 24, flex: 'none' }} />
                  <span data-qty>{label(i)}</span>
                </label>
                {i.status === 'have' && <span className="tin-pill">In pantry</span>}
                {i.status === 'replace' && <span className="tin-pill tin-pill-warn">Replace, past its date</span>}
                {i.pantryNote && i.status === 'buy' && <span className="tin-muted" style={{ fontSize: 13 }}>{i.pantryNote}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {got.length > 0 && (
        <section className="tin-card" style={{ padding: 12 }} aria-label="Got it">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ fontSize: 17 }}>Got it</h3>
            <button type="button" className="tin-btn-quiet" onClick={clearTicks}>Untick all</button>
          </div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {got.map((i) => (
              <li key={i.key} className="tin-shop-row">
                <label style={{ display: 'flex', gap: 10, alignItems: 'center', flex: 1, minHeight: 44 }}>
                  <input type="checkbox" checked onChange={() => tick(i)} style={{ width: 24, minHeight: 24, flex: 'none' }} />
                  <span data-qty style={{ textDecoration: 'line-through', opacity: 0.6 }}>{label(i)}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
