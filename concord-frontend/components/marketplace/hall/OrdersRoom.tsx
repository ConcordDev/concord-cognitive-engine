'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ask, csv, day, download, orderWords, plural, toPost, type Listing, type Order } from './data';
import type { HallState } from './useHall';
import s from './hall.module.css';

const esc = (t?: string) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function printSlip(o: Order, shop: string) {
  const w = window.open('', '_blank', 'width=640,height=800');
  if (!w) throw new Error('Your browser stopped the print window. Allow pop-ups here and try again.');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(o.number)}</title><style>body{font:16px/1.5 Georgia,serif;margin:40px;color:#222}h1{font-size:22px;margin:0 0 4px}address{font-style:normal;white-space:pre-line;font-size:19px;margin:24px 0}td{padding:8px 24px 8px 0;border-top:1px solid #999}</style><h1>${esc(shop)}</h1><p>Order ${esc(o.number)}, ${esc(day(o.placedAt))}</p><address>${esc(o.buyerName)}\n${esc(o.buyerAddress)}</address><table><tr><td>${o.qty} ×</td><td>${esc(o.listingTitle)}</td><td>${esc(o.variationLabel)}</td></tr></table>${o.notes ? `<p>${esc(o.notes)}</p>` : ''}`);
  w.document.close(); w.focus(); w.print();
}

function RecordSale({ hall, done }: { hall: HallState; done: () => void }) {
  const shelf = hall.listings.filter((l: Listing) => l.status === 'published');
  const [f, setF] = useState({ listingId: shelf[0]?.id ?? '', qty: '1', buyerName: '', buyerAddress: '', notes: '' });
  if (!shelf.length) return <div className={s.pane}><h2>Record a sale</h2><p>Publish a listing first, then you can record who took it.</p></div>;
  return (
    <form className={s.pane} onSubmit={(e) => { e.preventDefault(); void hall.act(async () => { await ask('orders-create', { ...f, qty: Number(f.qty) }); return 'Recorded. It is in your list to send.'; }).then((ok) => { if (ok) done(); }); }}>
      <header className={s.head}><h2>Record a sale</h2><button type="button" className={s.close} aria-label="Close" onClick={done}>×</button></header>
      <p>For something sold in person or somewhere else. It takes the stock and gives you an order to track. No money moves here.</p>
      <label>What went<select value={f.listingId} onChange={(e) => setF({ ...f, listingId: e.target.value })}>{shelf.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select></label>
      <div className={s.pair}><label>Who to<input value={f.buyerName} onChange={(e) => setF({ ...f, buyerName: e.target.value })} required /></label><label className={s.short}>How many<input type="number" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></label></div>
      <label>Address<textarea rows={3} value={f.buyerAddress} onChange={(e) => setF({ ...f, buyerAddress: e.target.value })} /></label><label>Note<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      <button className={s.go} disabled={hall.busy}>Record it</button>
    </form>
  );
}

function Steps({ o }: { o: Order }) {
  if (o.status === 'refunded') return <p className={s.note}>{o.cancelled ? 'Cancelled' : 'Closed'} {day(o.refundedAt)}{o.refundReason ? `. ${o.refundReason}` : ''}</p>;
  const rows: [string, string | null | undefined, boolean][] = o.files?.length ? [['Ordered', o.placedAt, true], ['Delivered', o.deliveredAt, true]] : !toPost(o) ? [['Ordered', o.placedAt, true], ['Done', o.deliveredAt, Boolean(o.deliveredAt)]] : [['Ordered', o.placedAt, true], ['Sent', o.shippedAt, Boolean(o.shippedAt)], ['Arrived', o.deliveredAt, Boolean(o.deliveredAt)]];
  return <ol className={s.steps}>{rows.map(([l, at, ok]) => <li key={l} data-ok={ok || undefined}><b>{l}</b><span className={s.hint}>{ok ? day(at) : 'Not yet'}</span></li>)}</ol>;
}

function Selling({ o, hall, goTo }: { o: Order; hall: HallState; goTo: (room: string, id?: string) => void }) {
  const [track, setTrack] = useState({ trackingNumber: '', carrier: '' });
  const [closing, setClosing] = useState<string | null>(null);
  const [date, setDate] = useState(o.postBy ?? '');
  const { act, busy } = hall;
  return (
    <div className={s.pane}><header className={s.head}><h2>{o.qty} × {o.listingTitle}</h2></header>
      <p className={s.facts}><b>{orderWords(o)}</b><span>{o.number}</span>{o.variationLabel && <span>{o.variationLabel}</span>}{o.paymentStatus === 'free' && <span>Free</span>}</p>
      <Steps o={o} />
      <section><h3>For {o.buyerName}</h3>{o.buyerAddress ? <address>{o.buyerAddress}</address> : toPost(o) && <p className={s.hint}>No address was given.</p>}{o.notes && <p className={s.prose}>“{o.notes}”</p>}
        <div className={s.row}>{o.buyerId && <button type="button" className={s.quiet} onClick={() => void act(async () => { const r = await ask<{ thread: { id: string } }>('messages-thread-open', { orderId: o.id }); goTo('messages', r.thread.id); return ''; })}>Message {o.buyerName}</button>}
          {toPost(o) && <button type="button" className={s.quiet} onClick={() => void act(async () => { printSlip(o, hall.shop?.name ?? ''); return ''; })}>Print a packing slip</button>}</div></section>
      {o.status === 'pending' && <button type="button" className={s.go} disabled={busy} onClick={() => void act(async () => { await ask('orders-mark-paid', { id: o.id }); return 'Marked as paid to you directly.'; })}>They paid me directly</button>}
      {o.status === 'paid' && !toPost(o) && <button type="button" className={s.go} disabled={busy} onClick={() => void act(async () => { await ask('orders-mark-delivered', { id: o.id }); return 'Marked as done.'; })}>Mark as done</button>}
      {o.status === 'paid' && toPost(o) && <form className={s.form} onSubmit={(e) => { e.preventDefault(); void act(async () => { await ask('orders-mark-shipped', { id: o.id, ...track }); return o.buyerId ? `Marked as sent. ${o.buyerName} has been told.` : 'Marked as sent.'; }); }}>
        <h3>{o.postBy ? `Send by ${day(o.postBy)}` : 'Send it'}</h3>
        <div className={s.pair}><label>Carrier<input value={track.carrier} onChange={(e) => setTrack({ ...track, carrier: e.target.value })} placeholder="Optional" /></label><label>Tracking number<input value={track.trackingNumber} onChange={(e) => setTrack({ ...track, trackingNumber: e.target.value })} placeholder="Optional" /></label></div>
        <button className={s.go} disabled={busy}>Mark as sent</button>
        {o.calendarDate ? <p className={s.hint}>In your <Link className={s.link} href="/lenses/calendar">Calendar</Link> for {day(o.calendarDate)}.</p>
          : <div className={s.pair}><label>Day to send it<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label><button type="button" className={s.quiet} disabled={busy || !date} onClick={() => void act(async () => { const r = await ask<{ date: string }>('orders-add-to-calendar', { id: o.id, date }); return `In your Calendar for ${day(r.date)}.`; })}>Add to Calendar</button></div>}
      </form>}
      {o.status === 'shipped' && <><p>{[o.carrier, o.trackingNumber].filter(Boolean).join(', ') || 'No tracking number.'}</p><button type="button" className={s.go} disabled={busy} onClick={() => void act(async () => { await ask('orders-mark-delivered', { id: o.id }); return 'Marked as arrived.'; })}>Mark as arrived</button></>}
      {['paid', 'shipped', 'pending'].includes(o.status) && (closing === null ? <button type="button" className={s.link} onClick={() => setClosing('')}>Close this order</button>
        : <form className={s.form} onSubmit={(e) => { e.preventDefault(); void act(async () => { await ask('orders-refund', { id: o.id, reason: closing }); return 'Order closed. The stock is back.'; }); }}><label>Why<input value={closing} onChange={(e) => setClosing(e.target.value)} required /></label>{o.buyerId && <p className={s.hint}>{o.buyerName} will see this reason.</p>}<div className={s.row}><button className={s.quiet} disabled={busy}>Close order</button><button type="button" className={s.link} onClick={() => setClosing(null)}>Keep it</button></div></form>)}
    </div>
  );
}

function Getting({ o, hall }: { o: Order; hall: HallState }) {
  const [rating, setRating] = useState(0);
  const [words, setWords] = useState('');
  const [note, setNote] = useState('');
  const { act, busy } = hall;
  return (
    <div className={s.pane}><header className={s.head}><h2>{o.listingTitle}</h2></header>
      <p className={s.facts}><b>{orderWords(o)}</b><span>{o.shopName}</span><span>{o.number}</span>{o.qty > 1 && <span>{o.qty} of them</span>}{o.variationLabel && <span>{o.variationLabel}</span>}</p>
      <Steps o={o} />
      {(o.files?.length ?? 0) > 0 && <div className={s.have}><b>Yours to keep</b>{o.files!.map((f) => <a key={f.dtuId} className={s.go} href={f.url} download={f.name}>Download {f.name}</a>)}</div>}
      {o.status === 'shipped' && <><p>{o.trackingNumber ? `Tracking ${[o.carrier, o.trackingNumber].filter(Boolean).join(' ')}` : 'The shop gave no tracking number.'}</p><button type="button" className={s.go} disabled={busy} onClick={() => void act(async () => { await ask('orders-mark-received', { id: o.id }); return 'Marked as arrived.'; })}>It arrived</button></>}
      {o.status === 'paid' && o.paymentStatus === 'free' && <button type="button" className={s.quiet} disabled={busy} onClick={() => void act(async () => { await ask('orders-cancel', { id: o.id }); return 'Cancelled. The shop has been told.'; })}>Cancel this order</button>}
      {o.status === 'delivered' && (o.reviewed ? <p className={s.hint}>You reviewed this. Thank you.</p> : <form className={s.form} onSubmit={(e) => { e.preventDefault(); void act(async () => { await ask('reviews-create', { targetType: 'listing', targetId: o.listingId, sellerId: o.sellerId, orderId: o.id, rating, body: words }); return 'Your review is up.'; }); }}>
        <h3>How was it?</h3><div className={s.rate} role="radiogroup" aria-label="Stars">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={plural(n, 'star')} data-on={n <= rating || undefined} onClick={() => setRating(n)}>★</button>)}</div>
        <label>A few words<textarea rows={3} value={words} onChange={(e) => setWords(e.target.value)} /></label><button className={s.go} disabled={busy || !rating}>Leave a review</button></form>)}
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void act(async () => { await ask('messages-ask', { sellerId: o.sellerId, listingId: o.listingId, text: note }); return `Sent to ${o.shopName}.`; }).then((ok) => { if (ok) setNote(''); }); }}><label>Write to {o.shopName}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label><button className={s.quiet} disabled={busy || !note.trim()}>Send</button></form>
    </div>
  );
}

export function OrdersRoom({ hall, goTo, first }: { hall: HallState; goTo: (room: string, id?: string) => void; first?: string }) {
  const start = first && hall.getting.some((o) => o.id === first) ? 'getting' : first || hall.selling.length || !hall.getting.length ? 'selling' : 'getting';
  const [side, setSide] = useState<'selling' | 'getting'>(start);
  const [open, setOpen] = useState(first ?? '');
  const [show, setShow] = useState('all');
  const list = hall[side].filter((o) => show === 'all' || (show === 'open' ? ['pending', 'paid', 'shipped'].includes(o.status) : ['delivered', 'refunded'].includes(o.status)));
  const o = hall[side].find((x) => x.id === open);
  const waiting = hall.selling.filter((x) => x.status === 'paid').length;
  const save = () => download('market-hall-orders.csv', csv([['Order', 'Item', 'Option', 'Quantity', side === 'selling' ? 'For' : 'From', 'Status', 'Ordered', 'Sent', 'Arrived', 'Tracking'], ...hall[side].map((x) => [x.number, x.listingTitle, x.variationLabel, x.qty, side === 'selling' ? x.buyerName : x.shopName, orderWords(x), (x.placedAt ?? '').slice(0, 10), (x.shippedAt ?? '').slice(0, 10), (x.deliveredAt ?? '').slice(0, 10), x.trackingNumber])]), 'text/csv');
  const swap = (to: typeof side) => { setSide(to); setOpen(''); };
  return (
    <div className={s.split} data-open={Boolean(o) || open === 'record' || undefined}>
      <div className={s.desk}>
        <div className={s.tools}><div className={s.seg}><button type="button" aria-pressed={side === 'selling'} onClick={() => swap('selling')}>For my shop{waiting ? `, ${waiting} to send` : ''}</button><button type="button" aria-pressed={side === 'getting'} onClick={() => swap('getting')}>Things I got</button></div>
          <select aria-label="Which orders" value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All orders</option><option value="open">Still open</option><option value="done">Finished</option></select>
          {hall[side].length > 0 && <button type="button" className={s.quiet} onClick={save}>Save as spreadsheet</button>}{side === 'selling' && <button type="button" className={`${s.quiet} ${s.push}`} onClick={() => setOpen('record')}>Record a sale</button>}</div>
        {list.length ? <ul className={s.ledger}>{list.map((x) => <li key={x.id}><button type="button" aria-pressed={open === x.id} onClick={() => setOpen(x.id)}>
          <b>{x.qty > 1 ? `${x.qty} × ` : ''}{x.listingTitle}</b><span>{side === 'selling' ? x.buyerName : x.shopName}{x.variationLabel ? `, ${x.variationLabel}` : ''}</span>
          <span className={s.state} data-state={x.status}>{orderWords(x)}</span><span className={s.hint}>{x.postBy ? `Send by ${day(x.postBy)}` : day(x.placedAt)}</span></button></li>)}</ul>
          : <div className={s.wait}><b>{hall[side].length ? 'None like that' : side === 'selling' ? 'No orders yet' : 'You have not got anything yet'}</b><p>{hall[side].length ? 'Choose All orders to see the rest.' : side === 'selling' ? 'When someone asks for a free listing it lands here with their name and address.' : 'Free listings you pick up in the hall are kept here, files and all.'}</p>{!hall[side].length && <button type="button" className={s.quiet} onClick={() => goTo(side === 'selling' ? 'listings' : 'shop')}>{side === 'selling' ? 'See your listings' : 'Walk the hall'}</button>}</div>}
      </div>
      <aside className={s.detail}>{(o || open === 'record') && <button type="button" className={`${s.link} lg:hidden`} onClick={() => setOpen('')}>Back to orders</button>}
        {open === 'record' ? <RecordSale hall={hall} done={() => setOpen('')} /> : o ? (side === 'selling' ? <Selling key={o.id} o={o} hall={hall} goTo={goTo} /> : <Getting key={o.id} o={o} hall={hall} />) : <p className={s.wait}>{hall[side].length ? 'Choose an order to see it here.' : ''}</p>}</aside>
    </div>
  );
}
