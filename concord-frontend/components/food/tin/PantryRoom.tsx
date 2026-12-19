'use client';

import { useCallback, useEffect, useState } from 'react';
import { food, isoDay } from './kitchenApi';

interface P { id: string; itemName: string; qty: number; unit: string; purchaseDate: string; expirationDate: string | null; location: string; state: 'ok' | 'soon' | 'expired' }
const LOCS = ['pantry', 'fridge', 'freezer', 'counter'];

export function PantryRoom() {
  const [items, setItems] = useState<P[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ itemName: '', qty: '1', unit: '', location: 'pantry', purchaseDate: isoDay(new Date()), expirationDate: '' });

  const load = useCallback(async () => {
    try { setItems((await food<{ items: P[] }>('pantry-list')).items); setErr(''); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not load the pantry.'); }
    setLoaded(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!f.itemName.trim()) { setErr('Say what you are adding.'); return; }
    try {
      await food('pantry-add', { itemName: f.itemName.trim(), qty: Number(f.qty) || 1, unit: f.unit.trim() || 'item', location: f.location, purchaseDate: f.purchaseDate, expirationDate: f.expirationDate || null });
      setF({ ...f, itemName: '', qty: '1', unit: '', expirationDate: '' }); await load();
    } catch (x) { setErr(x instanceof Error ? x.message : 'Could not add that.'); }
  }
  async function remove(id: string) {
    const before = items; setItems(items.filter((i) => i.id !== id));
    try { await food('pantry-delete', { id }); } catch (x) { setItems(before); setErr(x instanceof Error ? x.message : 'Could not remove that.'); }
  }

  const rank = { expired: 0, soon: 1, ok: 2 } as const;
  const sorted = [...items].sort((a, b) => rank[a.state] - rank[b.state] || a.itemName.localeCompare(b.itemName));
  return (
    <section aria-label="Pantry" className="tin-shelves" style={{ display: 'grid', gap: 12 }}>
      <form className="tin-card" style={{ padding: 12, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', alignItems: 'end' }} onSubmit={add}>
        <label style={{ gridColumn: 'span 2' }}>Add to pantry<input value={f.itemName} onChange={(e) => setF({ ...f, itemName: e.target.value })} placeholder="e.g. flour" /></label>
        <label>How much<input type="number" min={0} step="any" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></label>
        <label>Unit<input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="cup, g, can" /></label>
        <label>Where<select value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}>{LOCS.map((l) => <option key={l}>{l}</option>)}</select></label>
        <label>Bought<input type="date" value={f.purchaseDate} onChange={(e) => setF({ ...f, purchaseDate: e.target.value })} /></label>
        <label>Use by<input type="date" value={f.expirationDate} onChange={(e) => setF({ ...f, expirationDate: e.target.value })} /></label>
        <button type="submit" className="tin-btn-primary">Add</button>
      </form>
      {err && <p role="alert" className="tin-flag-red">{err}</p>}
      {loaded && items.length === 0 && <div className="tin-card" style={{ padding: 20 }}><p>Nothing here yet. Add what is in your kitchen and the shopping list will skip it.</p></div>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
        {sorted.map((i) => (
          <li key={i.id} className="tin-card tin-shop-row" style={{ padding: '8px 12px' }}>
            <span style={{ flex: 1 }}>
              <strong style={{ fontWeight: 600 }}>{i.itemName}</strong>{' '}
              <span className="tin-mono" data-qty>{i.qty} {i.unit}</span>{' '}
              <span className="tin-muted">· {i.location}{i.expirationDate ? ` · use by ${i.expirationDate}` : ''}</span>
            </span>
            {i.state === 'soon' && <span className="tin-pill tin-pill-warn">Use soon</span>}
            {i.state === 'expired' && <span className="tin-pill tin-pill-warn">Past its date, replace</span>}
            <button type="button" className="tin-btn-quiet" aria-label={`Remove ${i.itemName}`} onClick={() => remove(i.id)}>Remove</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
