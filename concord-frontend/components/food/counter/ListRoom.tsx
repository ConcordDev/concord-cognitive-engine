'use client';

// List: a grocery pad built from this week's plan, by aisle, with what is in your pantry marked
// and past-date items flagged to replace. Ticks are saved on the server. Share sends a text copy
// of the list as it stands (it is a snapshot, not a live list); Print prints just the pad.
import { useCallback, useEffect, useState } from 'react';
import { Printer, Share2 } from 'lucide-react';
import { daysAhead, food, weekStart } from './kitchenApi';
import { formatQty } from './lib';
import type { CounterRoom } from './CounterApp';

interface Item { key: string; name: string; qty: number | null; unit: string; text: string; status: 'buy' | 'have' | 'replace' | 'check'; pantryNote: string; got: boolean; from: string[] }
interface List { byAisle: { aisle: string; items: Item[] }[]; totalItems: number; totalToBuy: number; alreadyHave: number; toCheck?: number; meals: number }

const label = (i: Item) => (i.qty == null ? i.text || i.name : [formatQty(i.qty), i.unit, i.name].filter(Boolean).join(' '));

export function listAsText(list: List): string {
  const lines: string[] = [];
  for (const a of list.byAisle) {
    const items = a.items.filter((i) => !i.got && i.status !== 'have');
    if (!items.length) continue;
    lines.push(a.aisle.toUpperCase());
    for (const i of items) lines.push(`- ${label(i)}${i.status === 'replace' ? ' (replace)' : i.status === 'check' ? ' (check what you have)' : ''}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}

export function ListRoom({ onGo }: { onGo?: (r: CounterRoom) => void }) {
  const [list, setList] = useState<List | null>(null);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const ahead = daysAhead(weekStart(new Date()));
  const start = ahead.startIso;

  const load = useCallback(async (announce = false) => {
    try {
      const r = await food<List>('shopping-list-grouped', { startDate: start, days: ahead.days });
      setList(r); setErr('');
      if (announce) setToast(r.totalItems === 0 ? 'Nothing to buy yet. Plan some meals first.' : `Made a list of ${r.totalItems} item${r.totalItems === 1 ? '' : 's'}: ${r.totalToBuy} to buy, ${r.alreadyHave} you already have${r.toCheck ? `, ${r.toCheck} to check` : ''}.`);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not build the list.'); }
  }, [start, ahead.days]);
  useEffect(() => { void load(); }, [load]);

  async function tick(it: Item) {
    const next = !it.got;
    setList((l) => l && ({ ...l, byAisle: l.byAisle.map((a) => ({ ...a, items: a.items.map((x) => (x.key === it.key ? { ...x, got: next } : x)) })) }));
    try { await food('shopping-tick', { key: it.key, got: next }); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save that tick.'); await load(); }
  }
  async function clearTicks() { try { await food('shopping-ticks-clear'); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not clear.'); } }
  async function share() {
    if (!list) return;
    const text = listAsText(list);
    if (!text) { setToast('Nothing left to buy, so there is nothing to share.'); return; }
    try {
      const nav = navigator as Navigator & { share?: (d: { title: string; text: string }) => Promise<void> };
      if (nav.share) { await nav.share({ title: 'Shopping list', text }); setToast('Shared a copy of the list as it is now.'); return; }
      await navigator.clipboard.writeText(text);
      setToast('Copied the list. Paste it into a message; it will not update by itself.');
    } catch { setToast('Sharing was cancelled or is not allowed in this browser.'); }
  }

  const open = list?.byAisle.map((a) => ({ aisle: a.aisle, items: a.items.filter((i) => !i.got) })).filter((a) => a.items.length) ?? [];
  const got = list?.byAisle.flatMap((a) => a.items.filter((i) => i.got)) ?? [];
  const left = open.reduce((n, a) => n + a.items.filter((i) => i.status !== 'have').length, 0);

  return (
    <section aria-label="Shopping list" className="ct-pad-wrap">
      <div className="ct-gpad ct-print">
        <div className="ct-gpad-top">
          <p className="ct-eyebrow" style={{ color: 'inherit' }}>{ahead.fromToday ? 'Today to Sunday' : `Week of ${new Date(`${start}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`}</p>
          <h2 className="ct-h">Shopping</h2>
          {list && list.totalItems > 0 && <p className="ct-mono" style={{ fontSize: 13 }}>{left} to get · {list.alreadyHave} already in the pantry · from {list.meals} planned meal{list.meals === 1 ? '' : 's'}</p>}
        </div>
        {list && list.totalItems === 0 && (
          <section className="ct-stack" style={{ paddingTop: 16 }}>
            <p>Nothing on the list. Put recipes on the Week and they land here, grouped by aisle.</p>
            {onGo && <div className="ct-noprint"><button type="button" className="ct-btn-go" onClick={() => onGo('week')}>Plan the week</button></div>}
          </section>
        )}
        {open.map((a) => (
          <section key={a.aisle} aria-label={a.aisle}>
            <h3>{a.aisle}</h3>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {a.items.map((i) => (
                <li key={i.key} className="ct-gline">
                  <label><input type="checkbox" checked={false} onChange={() => tick(i)} /><span data-qty>{label(i)}</span></label>
                  {i.status === 'have' && <span className="ct-chip ct-chip-have">In pantry</span>}
                  {i.status === 'replace' && <span className="ct-chip ct-chip-alert">Replace, past its date</span>}
                  {i.status === 'check' && <span className="ct-chip ct-chip-check" title={i.pantryNote}>Check what you have</span>}
                  {i.pantryNote && (i.status === 'buy' || i.status === 'check') && <small>{i.pantryNote}</small>}
                  {i.from.length > 0 && <small className="ct-noprint">for {i.from.join(', ')}</small>}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {got.length > 0 && (
          <section aria-label="Got it" className="ct-noprint">
            <div className="ct-section-h"><h3 style={{ flex: 1 }}>Got it</h3><button type="button" className="ct-btn-quiet" onClick={clearTicks}>Untick all</button></div>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {got.map((i) => (
                <li key={i.key} className="ct-gline" data-got="true">
                  <label><input type="checkbox" checked onChange={() => tick(i)} /><span data-qty>{label(i)}</span></label>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <aside className="ct-stack ct-noprint">
        <div className="ct-card ct-pad ct-stack">
          <h3 className="ct-h" style={{ fontSize: 22 }}>Before you go</h3>
          <button type="button" className="ct-btn-go" onClick={() => load(true)}>Make the list from my plan</button>
          <div className="ct-row">
            <button type="button" className="ct-btn" onClick={share} disabled={!list || list.totalItems === 0}><Share2 aria-hidden="true" size={18} /> Share a copy</button>
            <button type="button" className="ct-btn" onClick={() => window.print()} disabled={!list || list.totalItems === 0}><Printer aria-hidden="true" size={18} /> Print</button>
          </div>
          {toast && <p role="status" className="ct-muted ct-small">{toast}</p>}
          {err && <p role="alert" className="ct-alert">{err}</p>}
          <p className="ct-muted ct-small">Ticks are saved, so the list is the same on your phone in the shop. A shared copy is text and does not update.</p>
        </div>
      </aside>
    </section>
  );
}
