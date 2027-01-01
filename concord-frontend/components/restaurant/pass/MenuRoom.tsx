'use client';

import { useEffect, useRef, useState } from 'react';
import { Allergens, Card, Field, Remove, num, words, type Dish, type RoomProps } from './kit';
import css from './pass.module.css';

const SPOT: Record<string, [string, string]> = {
  star: ['Star', 'Sells well and earns well. Keep it easy to find.'], plowhorse: ['Workhorse', 'Sells well but earns little. Trim its cost or raise its price.'],
  puzzle: ['Puzzle', 'Earns well but sells slowly. Move it up the menu or describe it better.'], dog: ['Dead weight', 'Sells slowly and earns little. Change it or drop it.'],
};
interface Draft { id?: string; name: string; kind: string; section: string; price: string; target: string; sales: string; status: string; allergens: string[]; kcal: string; kcalFrom: string; lines: { name: string; stockId: string; qty: string; unit: string; cost: string; yield: string }[] }
const line = () => ({ name: '', stockId: '', qty: '', unit: 'oz', cost: '', yield: '' });
const str = (v: number | null | undefined) => (v == null ? '' : String(v));
const draftOf = (d?: Dish): Draft => ({
  id: d?.id, name: d?.name || '', kind: d?.kind || 'food', section: d?.section || '', price: str(d?.price), target: str(d?.targetFoodCostPct), sales: str(d?.salesCount), status: d?.allergenStatus || 'unknown', allergens: d?.allergens || [], kcal: str(d?.nutrition?.kcal), kcalFrom: d?.nutrition?.source || '',
  lines: d?.lines.length ? d.lines.map((l) => ({ name: l.name, stockId: l.stockId || '', qty: str(l.qty), unit: l.unit, cost: l.stockId ? '' : str(l.costPerUnit), yield: str(l.yieldPct) })) : [line()],
});

export default function MenuRoom({ b, act, busy, money, open: shown, pick: setShown }: RoomProps) {
  const [edit, setEdit] = useState<Draft | null>(b.dishes.length ? null : draftOf());
  const ranked = b.dishes.some((d) => d.quadrant);
  const sections = [...new Set(b.dishes.map((d) => d.section || 'Menu'))];
  return (
    <div className={edit || ranked ? css.split : css.col}>
      <div className={css.col}>
        <Card title="The menu" aside={!edit && <button type="button" className={css.go} onClick={() => setEdit(draftOf())}>Cost a dish</button>}>
          {!b.dishes.length && <p className={css.none}>Cost a plate and it appears here with its price, its cost and what it contains.</p>}
          {b.dishes.length > 0 && !ranked && <p className={css.note}>Add how many you sold to four dishes and you’ll see which ones earn their place.</p>}
          {sections.map((s) => (
            <div key={s} className={css.menu}><h3>{s}</h3>
              <ul>{b.dishes.filter((d) => (d.section || 'Menu') === s).map((d) => (
                <li key={d.id} data-open={shown === d.id || undefined}>
                  <button type="button" aria-expanded={shown === d.id} onClick={() => setShown(shown === d.id ? null : d.id)}>
                    <b>{d.name}</b><span className={css.dots} aria-hidden /><span>{money(d.price)}</span>
                    <Gauge d={d} />
                  </button>
                  <Allergens dish={d} />
                  {shown === d.id && <Detail d={d} money={money} busy={busy} onEdit={() => setEdit(draftOf(d))} onRemove={() => void act('pass-dish-delete', { id: d.id }, `${d.name} is off the menu.`)} />}
                </li>
              ))}</ul>
            </div>
          ))}
        </Card>
      </div>
      {!edit && ranked && <Card title="What earns its place"><Chart dishes={b.dishes} pick={(id) => setShown(id)} /><p className={css.note}>The lines mark the middle of your own menu. Pick a dish to see what to do with it.</p></Card>}
      {edit && <Editor key={edit.id || 'new'} b={b} start={edit} act={act} busy={busy} close={() => setEdit(null)} />}
    </div>
  );
}

/** Where the dish's food cost sits against the target mark. */
function Gauge({ d }: { d: Dish }) {
  if (d.foodCostPct == null) return <em className={css.unknown}>{gaugeWords(d)}</em>;
  const top = Math.max(50, d.targetFoodCostPct * 1.5);
  return <em className={css.gauge} data-over={d.costStatus === 'over-target' || undefined}><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden><rect className={css.track} width="100" height="6" /><rect className={css.fill} width={Math.min(100, (d.foodCostPct / top) * 100)} height="6" /><rect className={css.mark} x={(d.targetFoodCostPct / top) * 100} width="1" height="6" /></svg>{Math.round(d.foodCostPct * 10) / 10}% food cost, aiming for {d.targetFoodCostPct}%</em>;
}

function Detail({ d, money, busy, onEdit, onRemove }: { d: Dish; money: RoomProps['money']; busy: boolean; onEdit: () => void; onRemove: () => void }) {
  return (
    <div className={css.detail}>
      <table><thead><tr><th scope="col">Ingredient</th><th scope="col">Amount</th><th scope="col">Usable</th><th scope="col">Cost</th></tr></thead>
        <tbody>{d.lines.map((l, i) => <tr key={i}><td>{l.name}{l.costFrom === 'stock' && <small> at your stock price</small>}</td><td>{l.qty ?? 'not set'} {l.unit}</td><td>{l.yieldPct == null ? 'all of it' : `${l.yieldPct}%`}</td><td>{l.unitMismatch ? `can’t turn ${l.unit} into ${l.costUnit}` : money(l.lineCost)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={3}>Plate cost</th><td>{money(d.plateCost)}</td></tr></tfoot></table>
      {d.suggestedPrice != null && <p>To hit {d.targetFoodCostPct}% it would sell for <b>{money(d.suggestedPrice)}</b>.{d.margin != null && ` Each one leaves ${money(d.margin)} after food.`}</p>}
      {d.quadrant && SPOT[d.quadrant] && <p><b>{SPOT[d.quadrant][0]}.</b> {SPOT[d.quadrant][1]}</p>}
      {d.nutrition && <p className={css.note}>{d.nutrition.kcal} kcal, from {d.nutrition.source}</p>}
      <div className={css.row}><button type="button" className={css.quiet} aria-label={`Change ${d.name}`} onClick={onEdit}>Change</button><Remove what={d.name} busy={busy} onYes={onRemove} /></div>
    </div>
  );
}

/** Sold against earned, one mark for each dish that has both. The lines are the middle of this menu. */
function Chart({ dishes, pick }: { dishes: Dish[]; pick: (id: string) => void }) {
  const on = dishes.filter((d) => d.quadrant && d.margin != null && d.salesCount != null);
  const sold = Math.max(...on.map((d) => d.salesCount as number), 1) * 1.15; const earn = Math.max(...on.map((d) => d.margin as number), 1) * 1.15;
  const mid = (v: number[]) => { const s = [...v].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
  const mx = 40 + (mid(on.map((d) => d.salesCount as number)) / sold) * 550; const my = 230 - (Math.max(0, mid(on.map((d) => d.margin as number))) / earn) * 215;
  return (
    <div className={css.chart}>
      <svg viewBox="0 0 600 262" role="img" aria-label="Dishes by how many sold and what each one earns">
        <rect className={css.best} x={mx} y="10" width={590 - mx} height={my - 10} /><path className={css.axes} d={`M40 10V230H590M${mx} 10V230M40 ${my}H590`} />
        <text x="586" y="24" textAnchor="end">Stars</text><text x="48" y="24">Puzzles</text><text x="586" y="224" textAnchor="end">Workhorses</text><text x="48" y="224">Dead weight</text>
        <text x="315" y="252" textAnchor="middle">More sold</text><text transform="translate(26 120) rotate(-90)" textAnchor="middle">Earns more</text>
        {on.map((d) => { const x = 40 + ((d.salesCount as number) / sold) * 550; const y = 230 - (Math.max(0, d.margin as number) / earn) * 215; return <g key={d.id} className={css.dot} data-q={d.quadrant} onClick={() => pick(d.id)}><circle cx={x} cy={y} r="8" /><text x={x > 440 ? x - 13 : x + 13} y={y + 4} textAnchor={x > 440 ? 'end' : 'start'}>{d.name.length > 24 ? `${d.name.slice(0, 23)}…` : d.name}</text></g>; })}
      </svg>
    </div>
  );
}

function Editor({ b, start, act, busy, close }: { b: RoomProps['b']; start: Draft; act: RoomProps['act']; busy: boolean; close: () => void }) {
  const [d, setD] = useState(start); const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD({ ...d, [k]: v });
  const setLine = (i: number, v: Partial<Draft['lines'][number]>) => set('lines', d.lines.map((l, n) => (n === i ? { ...l, ...v } : l)));
  const save = async () => {
    const r = await act('pass-dish-save', {
      id: d.id, name: d.name, kind: d.kind, section: d.section, price: num(d.price), targetFoodCostPct: num(d.target), salesCount: num(d.sales), allergenStatus: d.status, allergens: d.allergens,
      nutrition: d.kcal.trim() ? { kcal: num(d.kcal), source: d.kcalFrom } : null,
      lines: d.lines.filter((l) => l.name.trim() || l.stockId).map((l) => ({ name: b.stock.find((s) => s.id === l.stockId)?.name || l.name, stockId: l.stockId || null, qty: num(l.qty), unit: l.unit, costPerUnit: num(l.cost), yieldPct: num(l.yield) })),
    }, `${d.name} is costed.`);
    if (r) close();
  };
  return (
    <div ref={top}><Card title={d.id ? `Change ${start.name}` : 'Cost a dish'} aside={b.dishes.length > 0 && <button type="button" className={css.link} onClick={close}>Close</button>}>
      <form className={css.slip} aria-label="Cost a dish" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Dish" wide><input value={d.name} onChange={(e) => set('name', e.target.value)} required /></Field>
        <Field label="Price"><input inputMode="decimal" value={d.price} onChange={(e) => set('price', e.target.value)} /></Field>
        <Field label="Aim for, % of price"><input inputMode="decimal" value={d.target} onChange={(e) => set('target', e.target.value)} placeholder={String(b.settings.targetFoodCostPct)} /></Field>
        <Field label="Part of the menu"><input value={d.section} onChange={(e) => set('section', e.target.value)} placeholder="Mains" list="ps-sections" /></Field>
        <Field label="Sold lately"><input inputMode="numeric" value={d.sales} onChange={(e) => set('sales', e.target.value)} placeholder="Optional" /></Field>
        <datalist id="ps-sections">{[...new Set(b.dishes.map((x) => x.section).filter(Boolean))].map((s) => <option key={s} value={s} />)}</datalist>
        <div className={css.jobs}>
          {d.lines.map((l, i) => { const s = b.stock.find((x) => x.id === l.stockId); return (
            <fieldset key={i}><legend>Ingredient {i + 1}</legend>
              {b.stock.length > 0 && <Field label="From" wide><select value={l.stockId} onChange={(e) => { const x = b.stock.find((y) => y.id === e.target.value); setLine(i, { stockId: e.target.value, ...(x ? { name: x.name, unit: x.unit } : {}) }); }}><option value="">Not in my stock list</option>{b.stock.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
              {!s && <Field label="Name" wide><input value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} /></Field>}
              <Field label="Amount"><input inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
              <Field label="Unit"><input value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></Field>
              {s ? <p className={css.note}>{s.costPerUnit == null ? `No price on ${s.name} yet.` : `Uses your price per ${s.unit}.`}</p> : <Field label={`Cost per ${l.unit || 'unit'}`}><input inputMode="decimal" value={l.cost} onChange={(e) => setLine(i, { cost: e.target.value })} /></Field>}
              <Field label="Usable %"><input inputMode="decimal" value={l.yield} onChange={(e) => setLine(i, { yield: e.target.value })} placeholder="100" /></Field>
              {d.lines.length > 1 && <button type="button" className={css.link} aria-label={`Remove ingredient ${i + 1}`} onClick={() => set('lines', d.lines.filter((_, n) => n !== i))}>Remove</button>}
            </fieldset>); })}
        </div>
        <button type="button" className={css.quiet} onClick={() => set('lines', [...d.lines, line()])}>Add an ingredient</button>
        <Field label="Allergens" wide><select value={d.status} onChange={(e) => set('status', e.target.value)}><option value="unknown">Not declared yet</option><option value="declared">It contains…</option><option value="none-declared">None of the listed ones</option></select></Field>
        {d.status === 'declared' && <div className={css.chips} role="group" aria-label="It contains">{b.allergens.map((a) => <button key={a} type="button" aria-pressed={d.allergens.includes(a)} onClick={() => set('allergens', d.allergens.includes(a) ? d.allergens.filter((x) => x !== a) : [...d.allergens, a])}>{words(a)}</button>)}</div>}
        <Field label="Calories"><input inputMode="numeric" value={d.kcal} onChange={(e) => set('kcal', e.target.value)} placeholder="Optional" /></Field>
        {d.kcal.trim() && <Field label="Worked out from"><input value={d.kcalFrom} onChange={(e) => set('kcalFrom', e.target.value)} required /></Field>}
        <label className={css.tick}><input type="checkbox" checked={d.kind === 'drink'} onChange={(e) => set('kind', e.target.checked ? 'drink' : 'food')} />It’s a drink</label>
        <button className={css.go} disabled={busy}>{d.id ? 'Save dish' : 'Cost it'}</button>
      </form>
    </Card></div>
  );
}

/** What the menu row says when there is no food cost percentage: a known plate cost still shows. */
export function gaugeWords(d: Pick<Dish, 'price' | 'plateCost' | 'unknownCostLines'>): string {
  if (d.price == null) return d.plateCost != null ? `Costs ${d.plateCost.toFixed(2)} to make · no price yet` : 'No price yet';
  return `Cost not known${d.unknownCostLines.length ? `: ${d.unknownCostLines.join(', ')}` : ''}`;
}
