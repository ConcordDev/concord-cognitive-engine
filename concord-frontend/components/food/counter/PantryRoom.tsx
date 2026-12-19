'use client';

// Pantry: jars on shelves, one shelf per place (fridge, freezer, pantry, counter). A jar's fill
// colour is its date state from the server (use soon, past its date). Beside the shelves: what you
// can cook from it right now (pantry-match), best match first.
import { useMemo, useState } from 'react';
import { isoDay } from './kitchenApi';
import type { Recipe } from './lib';
import type { PantryItem, usePantry, usePhotos } from './useKitchen';
import { Plate } from './Plate';
import { RecallBoard } from './RecallBoard';

const LOCS = ['fridge', 'freezer', 'pantry', 'counter'];
const LOC_NAME: Record<string, string> = { fridge: 'Fridge', freezer: 'Freezer', pantry: 'Cupboard', counter: 'Counter' };
const rank = { expired: 0, soon: 1, ok: 2 } as const;
const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export function PantryRoom({ pantry, recipes = [], photos, onOpen }: { pantry: ReturnType<typeof usePantry>; recipes?: Recipe[]; photos?: ReturnType<typeof usePhotos>; onOpen?: (id: string) => void }) {
  const [err, setErr] = useState('');
  const [f, setF] = useState({ itemName: '', qty: '1', unit: '', location: 'pantry', purchaseDate: isoDay(new Date()), expirationDate: '' });

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!f.itemName.trim()) { setErr('Say what you are adding.'); return; }
    setErr('');
    try {
      await pantry.add({ itemName: f.itemName.trim(), qty: Number(f.qty) || 1, unit: f.unit.trim() || 'item', location: f.location, purchaseDate: f.purchaseDate, expirationDate: f.expirationDate || null });
      setF({ ...f, itemName: '', qty: '1', unit: '', expirationDate: '' });
    } catch (x) { setErr(x instanceof Error ? x.message : 'Could not add that.'); }
  }
  async function remove(id: string) {
    try { await pantry.remove(id); } catch (x) { setErr(x instanceof Error ? x.message : 'Could not remove that.'); }
  }

  const shelves = useMemo(() => {
    const by: Record<string, PantryItem[]> = {};
    for (const i of pantry.items) (by[LOCS.includes(i.location) ? i.location : 'pantry'] ||= []).push(i);
    for (const k of Object.keys(by)) by[k].sort((a, b) => rank[a.state] - rank[b.state] || a.itemName.localeCompare(b.itemName));
    return LOCS.filter((l) => by[l]?.length).map((l) => ({ loc: l, items: by[l] }));
  }, [pantry.items]);
  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);

  return (
    <section aria-label="Pantry" className="ct-pantry">
      <div className="ct-stack" style={{ gap: 18 }}>
        <form className="ct-card ct-pad ct-pantry-form" onSubmit={add}>
          <label style={{ gridColumn: 'span 2' }}>Add to pantry<input value={f.itemName} onChange={(e) => setF({ ...f, itemName: e.target.value })} placeholder="e.g. flour" /></label>
          <label>How much<input type="number" min={0} step="any" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></label>
          <label>Unit<input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="cup, g, can" /></label>
          <label>Where<select value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}>{LOCS.map((l) => <option key={l} value={l}>{LOC_NAME[l]}</option>)}</select></label>
          <label>Bought<input type="date" value={f.purchaseDate} onChange={(e) => setF({ ...f, purchaseDate: e.target.value })} /></label>
          <label>Use by<input type="date" value={f.expirationDate} onChange={(e) => setF({ ...f, expirationDate: e.target.value })} /></label>
          <button type="submit" className="ct-btn-go">Add</button>
        </form>
        {(err || pantry.error) && <p role="alert" className="ct-alert">{err || pantry.error}</p>}
        {pantry.loaded && pantry.items.length === 0 && (
          <div className="ct-card ct-pad"><p>Nothing here yet. Add what is in your kitchen: the shopping list will skip it, and Tonight will suggest what you can make from it.</p></div>
        )}
        {shelves.map((s) => (
          <section key={s.loc} className="ct-shelf" aria-label={LOC_NAME[s.loc]}>
            <h3>{LOC_NAME[s.loc]}</h3>
            <ul className="ct-jars">
              {s.items.map((i) => (
                <li key={i.id} className="ct-jar" data-state={i.state}>
                  <div className="ct-jar-body" aria-hidden="true"><span className="ct-jar-fill" /><span className="ct-jar-label">{i.qty} {i.unit}</span></div>
                  <strong>{i.itemName}</strong>
                  <span className="ct-small ct-muted">{i.expirationDate ? `use by ${shortDate(i.expirationDate)}` : 'no date'}</span>
                  {i.state === 'soon' && <span className="ct-chip ct-chip-soon">Use soon</span>}
                  {i.state === 'expired' && <span className="ct-chip ct-chip-alert">Past its date, replace</span>}
                  <button type="button" className="ct-btn-quiet" style={{ minHeight: 32 }} aria-label={`Remove ${i.itemName}`} onClick={() => remove(i.id)}>Remove</button>
                </li>
              ))}
            </ul>
            <div className="ct-shelf-board" aria-hidden="true" />
          </section>
        ))}
      </div>

      <div className="ct-stack" style={{ gap: 20, minWidth: 0 }}>
      <aside className="ct-card ct-pad ct-stack" aria-label="What can I cook">
        <h3 className="ct-h" style={{ fontSize: 24 }}>What can I cook?</h3>
        {pantry.matches.length === 0 ? <p className="ct-muted ct-small">Add recipes and pantry items and this ranks your recipes by what you already have.</p> : (
          <ul className="ct-history" style={{ gap: 12 }}>
            {pantry.matches.map((m) => {
              const r = byId.get(m.recipeId);
              return (
                <li key={m.recipeId} className="ct-suggest" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)' }}>
                  {r ? <Plate recipe={r} photo={photos?.cover(r.id)} size={52} decorative /> : <span />}
                  <div style={{ minWidth: 0 }}>
                    {onOpen ? <button type="button" className="ct-btn-quiet" style={{ padding: 0, minHeight: 32, fontWeight: 700 }} onClick={() => onOpen(m.recipeId)}>{m.title}</button> : <strong>{m.title}</strong>}
                    <div className="ct-meter" role="meter" aria-label={`You have ${m.have.length} of ${m.total} ingredients for ${m.title}`} aria-valuenow={m.matchPct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${m.matchPct}%` }} /></div>
                    <p className="ct-small ct-muted">{m.have.length} of {m.total}{m.missing.length ? ` · need ${m.missing.join(', ')}` : ' · you have everything'}</p>
                    {m.useSoon.length > 0 && <p className="ct-small">Uses up {m.useSoon.join(', ')}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="ct-muted ct-small">Salt, pepper and water are assumed. Items past their date do not count.</p>
      </aside>
      <RecallBoard pantryKey={pantry.items.map((i) => i.itemName).sort().join('|')} />
      </div>
    </section>
  );
}
