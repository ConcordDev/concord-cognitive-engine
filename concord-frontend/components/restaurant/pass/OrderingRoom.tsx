'use client';

import { useState } from 'react';
import { Card, Field, Fold, Slip, day, many, num, words, type Order, type RoomProps, type Stock } from './kit';
import css from './pass.module.css';

const FLAG: Record<string, string> = { expired: 'Past its date', 'use-soon': 'Use soon', 'below-par': 'Running low', 'stale-count': 'Count again' };
const left = (l: Order['lines'][number]) => Math.round((l.qtyOrdered - l.receivedQty) * 100) / 100;

export default function OrderingRoom({ b, act, busy, money, open }: RoomProps) {
  const [counting, setCounting] = useState<Stock | null>(null);
  const low = b.stock.some((s) => s.flags.includes('below-par'));
  const live = b.purchaseOrders.filter((p) => p.status !== 'received').reverse(); const past = b.purchaseOrders.filter((p) => p.status === 'received').reverse();
  const save = async (f: FormData) => {
    const r = await act('pass-stock-save', { id: counting?.id, name: f.get('name'), qty: num(f.get('qty')), unit: f.get('unit'), par: num(f.get('par')), caseSize: num(f.get('case')), costPerUnit: num(f.get('cost')), supplierId: f.get('supplier') || null, expiryDate: f.get('expiry') || null, storage: f.get('where') }, 'Counted.');
    if (r) setCounting(null);
    return r;
  };
  return (
    <div className={css.split}>
      <Card title="On the shelves" aside={low && <button type="button" className={css.go} disabled={busy} onClick={() => act('pass-po-generate')}>Draft what’s low</button>}>
        {!b.stock.length && <p className={css.none}>Count something once with the level you like to keep, and Restaurant works out what to order.</p>}
        <ul className={css.shelf}>{b.stock.map((s) => (
          <li key={s.id} data-low={s.flags.includes('below-par') || undefined}>
            <Tub s={s} />
            <span><b>{s.name}</b><span>{s.qty} {s.unit}{s.par != null && ` of ${s.par}`}</span>{s.flags.length > 0 && <em>{s.flags.map((f) => FLAG[f]).join('. ')}</em>}<small>{[s.storage, s.expiryDate && `use by ${day(s.expiryDate)}`].filter(Boolean).join(', ') || `Counted ${day(s.countedAt.slice(0, 10))}`}</small></span>
            <button type="button" className={css.quiet} aria-label={`Count ${s.name}`} onClick={() => setCounting(s)}>Count</button>
          </li>
        ))}</ul>
        <Fold key={counting?.id || 'new'} title="Add an item" start={!!counting || !b.stock.length}>
          <Slip label="Count stock" onSave={save}>
            <Field label="Item" wide><input name="name" defaultValue={counting?.name} readOnly={!!counting} required /></Field>
            <Field label="How much now"><input name="qty" inputMode="decimal" defaultValue={counting?.qty} required /></Field>
            <Field label="Unit"><input name="unit" defaultValue={counting?.unit || 'lb'} required /></Field>
            <Field label="Level to keep"><input name="par" inputMode="decimal" defaultValue={counting?.par ?? ''} /></Field>
            <Field label="Case holds"><input name="case" inputMode="decimal" defaultValue={counting?.caseSize ?? ''} /></Field>
            <Field label="Cost per unit"><input name="cost" inputMode="decimal" defaultValue={counting?.costPerUnit ?? ''} /></Field>
            <Field label="Use by"><input name="expiry" type="date" defaultValue={counting?.expiryDate ?? ''} /></Field>
            <Field label="Supplier"><select name="supplier" defaultValue={counting?.supplierId || ''}><option value="">Not set</option>{b.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Kept in"><input name="where" defaultValue={counting?.storage} placeholder="Walk-in" /></Field>
            <button className={css.go} disabled={busy}>Save count</button>
            {counting && <button type="button" className={css.link} onClick={() => setCounting(null)}>Never mind</button>}
          </Slip>
        </Fold>
      </Card>
      <div className={css.col}>
        <Card title="Orders" aside={<span className={css.note}>You send these yourself</span>}>
          {!live.length && <p className={css.none}>No open orders.</p>}
          {live.map((p) => <OrderSlip key={p.id} p={p} b={b} act={act} busy={busy} money={money} lit={open === p.id} />)}
          {past.length > 0 && <Fold title={`${many(past.length, 'past delivery', 'past deliveries')}`}><ul className={css.plain}>{past.map((p) => <li key={p.id}><span>{b.suppliers.find((s) => s.id === p.supplierId)?.name || 'No supplier set'}</span><span>{p.lines.map((l) => `${l.receivedQty} ${l.unit} ${l.name}`).join(', ')}</span></li>)}</ul></Fold>}
        </Card>
        <Card title="Suppliers">
          <ul className={css.plain}>{b.suppliers.map((s) => <li key={s.id}><b>{s.name}</b><span>{s.contactNote}</span></li>)}</ul>
          <Fold title="Add a supplier"><Slip label="Add a supplier" onSave={(f) => act('pass-supplier-save', { name: f.get('name'), contactNote: f.get('how') }, 'Supplier added.')}><Field label="Name"><input name="name" required /></Field><Field label="How you order"><input name="how" placeholder="Text Joe by 4 pm" /></Field><button className={css.go} disabled={busy}>Add supplier</button></Slip></Fold>
        </Card>
        <Card title="Thrown away" aside={b.waste.totalCostImpact > 0 && <span className={css.note}>{money(b.waste.totalCostImpact)} so far</span>}>
          <ul className={css.plain}>{b.waste.entries.slice(0, 5).map((w) => <li key={w.id}><span>{w.qty} {w.unit} {w.item}</span><span>{words(w.reason)}, {day(w.date)}</span></li>)}</ul>
          <Fold title="Log waste"><Slip label="Log waste" onSave={(f) => act('pass-waste-add', { item: f.get('item'), qty: num(f.get('qty')), unit: f.get('unit'), reason: f.get('why'), costImpact: num(f.get('cost')) }, 'Logged. If it was on your shelves, the count went down.')}>
            <Field label="What"><input name="item" list="ps-stock" required /></Field><Field label="How much"><input name="qty" inputMode="decimal" required /></Field><Field label="Unit"><input name="unit" defaultValue="lb" required /></Field>
            <Field label="Why"><select name="why"><option value="spoilage">Spoiled</option><option value="overproduction">Made too much</option><option value="prep_waste">Trimmings</option><option value="customer_return">Sent back</option><option value="other">Something else</option></select></Field>
            <Field label="Cost"><input name="cost" inputMode="decimal" placeholder="From stock price" /></Field><button className={css.go} disabled={busy}>Log it</button>
            <datalist id="ps-stock">{b.stock.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          </Slip></Fold>
        </Card>
        <Card title="Temperatures">
          <ul className={css.plain}>{[...b.temps].reverse().slice(0, 5).map((t) => <li key={t.id}><span>{t.area}, {day(t.date)}</span><span data-over={t.flag !== 'in-range' || undefined}>{t.tempF} °F ({Math.round((t.tempF - 32) / 0.18) / 10} °C){t.flag !== 'in-range' && (t.kind === 'hot' ? ', too cool' : ', too warm')}</span></li>)}</ul>
          <Fold title="Log a reading"><Slip label="Log a temperature" onSave={(f) => { const v = num(f.get('temp')); return act('pass-temp-log', { area: f.get('area'), kind: f.get('kind'), tempF: v == null ? null : f.get('scale') === 'C' ? Math.round((v * 1.8 + 32) * 10) / 10 : v }, 'Reading logged.'); }}>
            <Field label="Where"><input name="area" placeholder="Walk-in" required /></Field><Field label="Holding"><select name="kind"><option value="cold">Cold, 41 °F or below</option><option value="hot">Hot, 135 °F or above</option></select></Field>
            <Field label="Reading"><input name="temp" inputMode="decimal" required /></Field><Field label="Scale"><select name="scale"><option value="F">°F</option><option value="C">°C</option></select></Field><button className={css.go} disabled={busy}>Log it</button>
          </Slip></Fold>
          <p className={css.note}>Limits are from the FDA Food Code. Your inspector has the final say.</p>
        </Card>
      </div>
    </div>
  );
}

/** A deli tub filled to the share of the level you keep. */
function Tub({ s }: { s: Stock }) {
  const full = s.par ? Math.min(1, s.qty / s.par) : s.qty > 0 ? 1 : 0; const h = 30 * full;
  return <svg className={css.tub} viewBox="0 0 44 48" aria-hidden><path className={css.tubBody} d="M6 9h32l-3 35H9Z" />{h > 0 && <path className={css.tubFill} d={`M${9.2 - (h / 30) * 2} ${42 - h}H${34.8 + (h / 30) * 2}L34 42H10Z`} />}<rect className={css.tubLid} x="3" y="4" width="38" height="6" rx="2" /><path className={css.tubShine} d="M11 13l2 28" /></svg>;
}

function OrderSlip({ p, b, act, busy, money, lit }: { p: Order; b: RoomProps['b']; act: RoomProps['act']; busy: boolean; money: RoomProps['money']; lit: boolean }) {
  const [taking, setTaking] = useState(false);
  const supplier = b.suppliers.find((s) => s.id === p.supplierId); const waiting = p.lines.filter((l) => left(l) > 0);
  const total = p.lines.every((l) => l.costPerUnit != null) ? p.lines.reduce((n, l) => n + l.qtyOrdered * (l.costPerUnit as number), 0) : null;
  const text = `${supplier ? `Order for ${supplier.name}` : 'Order'}${b.settings.name ? ` from ${b.settings.name}` : ''}\n${p.lines.map((l) => `${l.cases ? `${l.cases} x case of ${l.caseSize} ${l.unit}` : `${l.qtyOrdered} ${l.unit}`} ${l.name}`).join('\n')}`;
  const [copied, setCopied] = useState(false);
  return (
    <article className={css.paper} data-lit={lit || undefined} aria-label={`Order for ${supplier?.name || 'no supplier set'}`}>
      <h3>{supplier?.name || 'No supplier set'} <em>{p.status === 'draft' ? 'Draft' : p.status === 'recorded-sent' ? 'Sent by you' : 'Part delivered'}</em></h3>
      <ul>{p.lines.map((l) => <li key={l.stockId}><b>{l.qtyOrdered} {l.unit}</b> {l.name}<small>{l.cases ? `${many(l.cases, 'case')} of ${l.caseSize}` : ''}{l.receivedQty > 0 && ` ${l.receivedQty} in`}</small></li>)}</ul>
      {total != null && <p>About {money(total)} at your last prices.</p>}
      {taking ? (
        <form className={css.slip} aria-label="Take in this delivery" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void act('pass-po-receive', { poId: p.id, lines: waiting.map((l) => ({ stockId: l.stockId, receivedQty: num(f.get(`q-${l.stockId}`)), newCostPerUnit: num(f.get(`c-${l.stockId}`)), expiryDate: f.get(`e-${l.stockId}`) || null })).filter((l) => l.receivedQty) }, 'Delivery is on the shelves.').then((r) => r && setTaking(false)); }}>
          {waiting.map((l) => <fieldset key={l.stockId}><legend>{l.name}</legend><Field label={`Arrived, ${l.unit}`}><input name={`q-${l.stockId}`} inputMode="decimal" defaultValue={left(l)} /></Field><Field label="New price"><input name={`c-${l.stockId}`} inputMode="decimal" placeholder={l.costPerUnit == null ? '' : String(l.costPerUnit)} /></Field><Field label="Use by"><input name={`e-${l.stockId}`} type="date" /></Field></fieldset>)}
          <button className={css.go} disabled={busy}>Put it away</button><button type="button" className={css.link} onClick={() => setTaking(false)}>Not yet</button>
        </form>
      ) : (
        <div className={css.row}>
          <button type="button" className={css.quiet} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true)); }}>{copied ? 'Copied' : 'Copy to send'}</button>
          {p.status === 'draft' && <button type="button" className={css.quiet} disabled={busy} onClick={() => act('pass-po-mark-sent', { poId: p.id }, 'Marked as sent.')}>I sent it</button>}
          <button type="button" className={css.go} onClick={() => setTaking(true)}>It arrived</button>
        </div>
      )}
    </article>
  );
}
