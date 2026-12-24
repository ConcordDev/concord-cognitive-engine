'use client';
/** Stock: every bottle in a table, and beside it the one you picked: how much, its hazards, and where it was used. */
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import css from './bench.module.css';
import { chipAmber, chipBad } from './bench-shared';
import { ExportButtons, Trace } from './bench-tools';
import { HazardFacts } from './SafetyRoom';
import { when, type Act, type BenchState, type Item } from './useBench';

const EMPTY = { name: '', quantity: '', unit: 'mL', location: '', lot: '', expiry: '', lowThreshold: '' };
const Flags = ({ i }: { i: Item }) => <>{i.lowStock && <span className={chipAmber}>Low</span>} {i.expiryStatus === 'expired' ? <span className={chipBad}>Expired</span> : i.expiryStatus === 'expiring-soon' && <span className={chipAmber}>Expires in {i.daysToExpiry} days</span>}</>;

function AddStock({ act, busy, onDone }: { act: Act; busy: boolean; onDone: (id?: string) => void }) {
  const [f, setF] = useState(EMPTY);
  const bind = (k: keyof typeof EMPTY) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) });
  return (
    <form className={css.card} aria-label="Add stock" onSubmit={async (e) => {
      e.preventDefault();
      const r = await act('inventory-add', { ...f, quantity: Number(f.quantity), expiry: f.expiry || undefined, lowThreshold: f.lowThreshold === '' ? undefined : Number(f.lowThreshold) }, `${f.name} added.`);
      if (r) { setF(EMPTY); onDone(r.item?.id); }
    }}>
      <h2>Add stock</h2>
      <div className={`${css.form} mt-3`} style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label className={css.label} style={{ gridColumn: '1 / -1' }}>What it is<input className={css.field} required maxLength={200} placeholder="Sodium hydroxide 0.100 M" {...bind('name')} /></label>
        <label className={css.label}>Amount<input className={`${css.field} ${css.num}`} required type="number" min="0" step="any" {...bind('quantity')} /></label>
        <label className={css.label}>Unit<input className={css.field} required {...bind('unit')} /></label>
        <label className={css.label}>Where it is kept<input className={css.field} placeholder="Shelf B2" {...bind('location')} /></label>
        <label className={css.label}>Lot<input className={css.field} {...bind('lot')} /></label>
        <label className={css.label}>Expires<input className={css.field} type="date" {...bind('expiry')} /></label>
        <label className={css.label}>Warn me at<input className={`${css.field} ${css.num}`} type="number" min="0" step="any" {...bind('lowThreshold')} /></label>
      </div>
      <div className={`${css.head} mt-4`}><button className={css.act} disabled={busy}>Add to stock</button><button type="button" className={css.button} onClick={() => onDone()}>Cancel</button></div>
    </form>
  );
}

function Bottle({ i, bench, act, onLabelled, openRun }: { i: Item; bench: BenchState; act: Act; onLabelled: () => void; openRun: (id: string) => void }) {
  const { busy, canWrite, runs } = bench;
  const [n, setN] = useState('');
  const amount = Number(n);
  const move = async (sign: 1 | -1) => {
    if (sign < 0 && amount > i.quantity) { bench.setError(`Only ${i.quantity} ${i.unit} left.`); return; }
    if (await act('inventory-consume', { id: i.id, delta: sign * amount }, `${i.name}: ${sign < 0 ? 'used' : 'added'} ${amount} ${i.unit}.`)) setN('');
  };
  const uses = runs.flatMap((r) => (r.used || []).filter((u) => u.itemId === i.id).map((u) => ({ ...u, run: r })));
  return (
    <>
      <section className={css.card} aria-label={i.name}>
        <h2>{i.name}</h2>
        <p className={`${css.big} mt-3`}>{i.quantity} <span style={{ fontSize: 18 }}>{i.unit}</span></p>
        <p className="mt-1"><Flags i={i} /></p>
        {canWrite && <div className="mt-3 flex gap-2">
          <input aria-label={`Amount of ${i.name} in ${i.unit}`} className={`${css.field} ${css.num} w-full flex-1`} inputMode="decimal" placeholder={`Amount in ${i.unit}`} value={n} onChange={(e) => setN(e.target.value)} />
          <button className={css.button} disabled={busy || !(amount > 0)} onClick={() => void move(-1)}>Use</button><button className={css.button} disabled={busy || !(amount > 0)} onClick={() => void move(1)}>Restock</button>
        </div>}
        <dl className={css.facts} style={{ marginBottom: 0 }}>{([['Kept', i.location], ['Lot', i.lot], ['Expires', i.expiry], ['Supplier', i.vendor], ['Catalogue', i.catalogNumber], ['Warns at', i.lowThreshold ? `${i.lowThreshold} ${i.unit}` : '']] as const).filter(([, v]) => v).map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}v`}>{v}</dd>])}</dl>
      </section>
      <section className={css.card} aria-label="Hazards">
        <h3>Hazards</h3>
        {i.safety ? <HazardFacts h={i.safety} /> : <p className={`${css.muted} mt-1`}>Not looked up yet. This reads the compound&apos;s record from PubChem.</p>}
        {canWrite && <button className={`${css.button} mt-3`} disabled={busy} onClick={() => void act('safety-lookup', { name: i.name, itemId: i.id })}>{i.safety ? 'Read again' : 'Look up hazards'}</button>}
      </section>
      <section className={css.card} aria-label="Used in">
        <h3>Used in</h3>
        {uses.length ? <ul className={css.lines}>{uses.map((u, k) => <li key={k} className="flex items-baseline gap-3 text-[14px]"><button className={`${css.link} min-w-0 flex-1 text-left`} onClick={() => openRun(u.run.id)}>{u.run.protocolName || u.run.name}, step {u.step}</button><span className={css.num}>{u.amount} {u.unit}</span></li>)}</ul> : <p className={`${css.muted} mt-1`}>No run has taken from this bottle yet.</p>}
        {canWrite && <div className={`${css.head} mt-3`}>
          {!bench.org && <button className={css.button} disabled={busy} onClick={async () => { if ((await act('label-generate', { recordType: 'reagent', id: i.id }, 'Label made.'))?.label) onLabelled(); }}>Make a label</button>}
          <span className={css.push}><StickyDeleteConfirm armLabel="Remove" confirmLabel="Remove it?" armAriaLabel={`Remove ${i.name}`} className={css.button} disabled={busy} onConfirm={() => void act('inventory-remove', { id: i.id }, `${i.name} removed.`)} /></span>
        </div>}
      </section>
    </>
  );
}

export function Stock({ bench, act, adding, setAdding, onLabelled, openRun, openPage }: { bench: BenchState; act: Act; adding: boolean; setAdding: (a: boolean) => void; onLabelled: () => void; openRun: (id: string) => void; openPage: (id: string) => void }) {
  const { items, runs, entries, canWrite, busy } = bench;
  const [picked, setPicked] = useState(''), [query, setQuery] = useState('');
  const item = items.find((i) => i.id === picked) || items[0];
  const shown = items.filter((i) => `${i.name} ${i.location} ${i.lot || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const last = (id: string) => runs.filter((r) => r.used?.some((u) => u.itemId === id)).map((r) => r.startedAt || '').sort().pop();
  return (
    <div className={`${css.run} ${css.bottles}`}>
      <div className={css.stack}>
        <section className={css.card} aria-label="Stock">
          <div className={css.head}><h2>Stock</h2>
            {items.length > 5 && <input aria-label="Search stock" className={css.field} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search stock" />}
            {canWrite && !adding && <button className={`${items.length ? css.button : css.act} ${css.push}`} onClick={() => setAdding(true)}><Plus />Add stock</button>}</div>
          {!items.length ? <p className={`${css.muted} mt-2`}>Add your first bottle. Its lot follows it into every run that uses it.</p> : (
            <table className={`${css.sheet} mt-3`}><thead><tr><th>Name</th><th>Amount</th><th className={css.hide}>Kept</th><th className={css.hide}>Lot</th><th className={css.hide}>Expires</th><th className={css.hide}>Last used</th></tr></thead>
              <tbody>{shown.map((i) => <tr key={i.id} data-on={(!adding && item?.id === i.id) || undefined}>
                <td><button className="text-left font-semibold" style={{ minHeight: 28 }} aria-pressed={!adding && item?.id === i.id} onClick={() => { setPicked(i.id); setAdding(false); }}>{i.name}</button> <Flags i={i} /> {i.safety?.signalWord && <span className={chipBad}>{i.safety.signalWord}</span>}</td>
                <td className={`${css.num} whitespace-nowrap`}>{i.quantity} {i.unit}</td><td className={css.hide}>{i.location}</td><td className={`${css.num} ${css.hide}`}>{i.lot}</td><td className={`${css.num} ${css.hide}`}>{i.expiry}</td><td className={css.hide}>{when(last(i.id))}</td></tr>)}</tbody></table>
          )}
          <div className="mt-3"><ExportButtons kind="stock" records={items} rows={items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, unit: i.unit, location: i.location, lot: i.lot || '', expiry: i.expiry || '', low: i.lowStock ? 'yes' : 'no', signalWord: i.safety?.signalWord || '' }))} /></div>
        </section>
        <section className={css.card} aria-label="From bottle to page"><h2>From bottle to page</h2><div className="mt-2"><Trace runs={runs} entries={entries} onRun={openRun} onPage={openPage} /></div></section>
      </div>
      <aside className={css.stack}>
        {canWrite && (adding || !item) ? <AddStock act={act} busy={busy} onDone={(id) => { setAdding(false); if (id) setPicked(id); }} /> : item && <Bottle key={item.id} i={item} bench={bench} act={act} onLabelled={onLabelled} openRun={openRun} />}
      </aside>
    </div>
  );
}
