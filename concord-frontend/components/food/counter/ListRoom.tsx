'use client';

// List: a grocery pad built from this week's plan, by aisle, with what is in your pantry marked
// and past-date items flagged to replace. Ticks are saved on the server. The list can be shared
// with other Concord accounts: they open the same list, tick it, and see each other's ticks (it
// refreshes every 15 seconds while a shared list is open and the tab is in view). "Send a copy"
// is the plain-text snapshot for anyone else; Print prints just the pad.
import { useCallback, useEffect, useState } from 'react';
import { Printer, Share2, Users } from 'lucide-react';
import { daysAhead, food, weekStart } from './kitchenApi';
import { formatQty } from './lib';
import type { CounterRoom } from './CounterApp';

interface Item { key: string; name: string; qty: number | null; unit: string; text: string; status: 'buy' | 'have' | 'replace' | 'check'; pantryNote: string; got: boolean; from: string[] }
interface List { byAisle: { aisle: string; items: Item[] }[]; totalItems: number; totalToBuy: number; alreadyHave: number; toCheck?: number; meals: number; ownerId?: string; ownerName?: string | null }
interface Member { userId: string; username: string }
interface ShareStatus { members: Member[]; sharedWithMe: { ownerId: string; ownerName: string | null }[] }
export const LIST_REFRESH_MS = 15_000;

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
  const [shares, setShares] = useState<ShareStatus>({ members: [], sharedWithMe: [] });
  const [owner, setOwner] = useState<string | null>(null); // null = my own list
  const [who, setWho] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const ahead = daysAhead(weekStart(new Date()));
  const start = ahead.startIso;
  const viewing = owner ? shares.sharedWithMe.find((x) => x.ownerId === owner) : null;
  const ownerArg = owner ? { ownerId: owner } : {};
  const isShared = !!owner || shares.members.length > 0;

  const loadShares = useCallback(async () => {
    try { const r = await food<Partial<ShareStatus>>('shopping-share-status'); setShares({ members: r.members ?? [], sharedWithMe: r.sharedWithMe ?? [] }); } catch { /* sharing is extra; the list still works */ }
  }, []);
  useEffect(() => { void loadShares(); }, [loadShares]);

  const load = useCallback(async (announce = false) => {
    try {
      const r = await food<List>('shopping-list-grouped', { startDate: start, days: ahead.days, ...(owner ? { ownerId: owner } : {}) });
      setList({ ...r, byAisle: Array.isArray(r.byAisle) ? r.byAisle : [] }); setErr(''); setUpdatedAt(new Date());
      if (announce) setToast(r.totalItems === 0 ? 'Nothing to buy yet. Plan some meals first.' : `Made a list of ${r.totalItems} item${r.totalItems === 1 ? '' : 's'}: ${r.totalToBuy} to buy, ${r.alreadyHave} you already have${r.toCheck ? `, ${r.toCheck} to check` : ''}.`);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not build the list.'); }
  }, [start, ahead.days, owner]);
  useEffect(() => { void load(); }, [load]);
  // A shared list is live: refresh while it is open and the tab is visible, so one person's
  // ticks reach the others in the shop. A list nobody else sees is not polled.
  useEffect(() => {
    if (!isShared) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, LIST_REFRESH_MS);
    const onVis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [isShared, load]);

  async function shareWith(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    try {
      const r = await food<{ members: Member[]; already?: boolean }>('shopping-share-add', { username: who });
      setShares((x) => ({ ...x, members: Array.isArray(r.members) ? r.members : [] }));
      setToast(r.already ? `${who} already has this list.` : `${who} can now open and tick this list.`); setWho('');
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not share the list.'); }
  }
  async function unshare(m: Member) {
    setErr('');
    try { const r = await food<{ members: Member[] }>('shopping-share-remove', { userId: m.userId }); setShares((x) => ({ ...x, members: Array.isArray(r.members) ? r.members : [] })); setToast(`${m.username} no longer sees this list.`); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not remove them.'); }
  }
  async function leave() {
    if (!owner) return;
    setErr('');
    try { await food('shopping-share-remove', { ownerId: owner }); setOwner(null); await loadShares(); setToast('You left that list.'); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not leave the list.'); }
  }

  async function tick(it: Item) {
    const next = !it.got;
    setList((l) => l && ({ ...l, byAisle: l.byAisle.map((a) => ({ ...a, items: a.items.map((x) => (x.key === it.key ? { ...x, got: next } : x)) })) }));
    try { await food('shopping-tick', { key: it.key, got: next, ...ownerArg }); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save that tick.'); await load(); }
  }
  async function clearTicks() { try { await food('shopping-ticks-clear', ownerArg); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not clear.'); } }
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
          <h2 className="ct-h">{viewing ? `${viewing.ownerName || 'Shared'}'s shopping` : 'Shopping'}</h2>
          {list && list.totalItems > 0 && <p className="ct-mono" style={{ fontSize: 13 }}>{left} to get · {list.alreadyHave} already in the pantry · from {list.meals} planned meal{list.meals === 1 ? '' : 's'}</p>}
        </div>
        {list && list.totalItems === 0 && (
          <section className="ct-stack" style={{ paddingTop: 16 }}>
            <p>{viewing ? `Nothing on ${viewing.ownerName || 'their'} list for these days yet.` : 'Nothing on the list. Put recipes on the Week and they land here, grouped by aisle.'}</p>
            {onGo && !viewing && <div className="ct-noprint"><button type="button" className="ct-btn-go" onClick={() => onGo('week')}>Plan the week</button></div>}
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
          {shares.sharedWithMe.length > 0 && (
            <div className="ct-row" role="group" aria-label="Whose list">
              <button type="button" className={owner ? 'ct-btn' : 'ct-btn-go'} aria-pressed={!owner} onClick={() => setOwner(null)}>My list</button>
              {shares.sharedWithMe.map((x) => (
                <button key={x.ownerId} type="button" className={owner === x.ownerId ? 'ct-btn-go' : 'ct-btn'} aria-pressed={owner === x.ownerId} onClick={() => setOwner(x.ownerId)}>{x.ownerName || 'Shared list'}</button>
              ))}
            </div>
          )}
          {!viewing && <button type="button" className="ct-btn-go" onClick={() => load(true)}>Make the list from my plan</button>}
          <div className="ct-row">
            <button type="button" className="ct-btn" onClick={share} disabled={!list || list.totalItems === 0}><Share2 aria-hidden="true" size={18} /> Send a copy</button>
            <button type="button" className="ct-btn" onClick={() => window.print()} disabled={!list || list.totalItems === 0}><Printer aria-hidden="true" size={18} /> Print</button>
          </div>
          {toast && <p role="status" className="ct-muted ct-small">{toast}</p>}
          {err && <p role="alert" className="ct-alert">{err}</p>}
          {isShared && updatedAt && <p className="ct-muted ct-small ct-mono" aria-live="polite">Shared list · updated {updatedAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>}
          <p className="ct-muted ct-small">Ticks are saved, so the list is the same on your phone in the shop. A copy sent as text does not update.</p>
        </div>
        {viewing ? (
          <div className="ct-card ct-pad ct-stack">
            <h3 className="ct-h" style={{ fontSize: 20 }}><Users aria-hidden="true" size={18} /> Shared with you</h3>
            <p className="ct-small">{viewing.ownerName || 'Someone'} shared this list. Your ticks show on theirs. It is built from their plan and pantry, not yours.</p>
            <div><button type="button" className="ct-btn" onClick={leave}>Leave this list</button></div>
          </div>
        ) : (
          <form className="ct-card ct-pad ct-stack" onSubmit={shareWith} aria-label="Share this list">
            <h3 className="ct-h" style={{ fontSize: 20 }}><Users aria-hidden="true" size={18} /> Shop together</h3>
            <p className="ct-small ct-muted">Share this list with someone you live with. They see it in their Food lens and can tick things off; you see their ticks. They do not see your recipes, pantry or diary.</p>
            <div className="ct-row">
              <label className="ct-grow">Their Concord username<input value={who} onChange={(e) => setWho(e.target.value)} autoComplete="off" placeholder="username" /></label>
              <button type="submit" className="ct-btn" disabled={!who.trim()} style={{ alignSelf: 'end' }}>Share</button>
            </div>
            {shares.members.length > 0 && (
              <ul aria-label="People on this list" style={{ listStyle: 'none', margin: 0, padding: 0 }} className="ct-stack">
                {shares.members.map((m) => (
                  <li key={m.userId} className="ct-row"><span className="ct-grow">{m.username}</span><button type="button" className="ct-btn-quiet" aria-label={`Stop sharing with ${m.username}`} onClick={() => unshare(m)}>Remove</button></li>
                ))}
              </ul>
            )}
          </form>
        )}
      </aside>
    </section>
  );
}
