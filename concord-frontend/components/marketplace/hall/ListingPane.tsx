'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { ask, day, isDigital, isOut, isPosted, kindName, plural, size, stars, stockWords, type Order, type Review, type ShopPage, type Shown } from './data';
import { Picture } from './Goods';
import type { HallState } from './useHall';
import s from './hall.module.css';

const REASONS = [['copyright', 'It copies someone'], ['misinformation', 'It is misleading or a scam'], ['spam', 'Spam'], ['sexual_content', 'Adult content'], ['other', 'Something else']] as const;

export function ListingPane({ item, me, hall, onClose, goTo, openShop }: {
  item: Shown; me?: string; hall: HallState; onClose: () => void; goTo: (room: string, id?: string) => void; openShop: (sellerId: string) => void;
}) {
  const [page, setPage] = useState<ShopPage | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [photo, setPhoto] = useState(0);
  const [option, setOption] = useState('');
  const [form, setForm] = useState({ qty: '1', name: '', address: '', note: '' });
  const [mode, setMode] = useState<'' | 'get' | 'ask' | 'report'>('');
  const [text, setText] = useState('');
  const [reason, setReason] = useState<string>('copyright');
  const [got, setGot] = useState<Order | null>(null);
  const { act, busy } = hall;
  const mine = item.sellerId === me;
  const digital = isDigital(item.kind), posted = isPosted(item.kind);
  const options = item.variations ?? [];
  const chosen = options.find((o) => o.id === option);
  const stock = chosen ?? item;
  const saved = hall.saved.some((x) => x.listingId === item.listingId);
  const already = hall.getting.find((o) => o.listingId === item.listingId && (digital ? o.status !== 'refunded' : ['paid', 'shipped'].includes(o.status))) ?? got;

  useEffect(() => {
    let live = true;
    ask<ShopPage>('storefront-shop', { sellerId: item.sellerId }).then((r) => { if (live) setPage(r); }, () => undefined);
    ask<{ reviews: Review[] }>('reviews-list', { sellerId: item.sellerId, targetType: 'listing', targetId: item.listingId }).then((r) => { if (live) setReviews(r.reviews); }, () => undefined);
    return () => { live = false; };
  }, [item.sellerId, item.listingId]);

  const dispatch = page?.dispatch?.find((d) => d.id === page.listings.find((l) => l.listingId === item.listingId)?.shippingProfileId);
  const photos = item.images ?? [];
  const get = () => act(async () => {
    const r = await ask<{ order: Order }>('orders-request-free', { listingId: item.listingId, sellerId: item.sellerId, variationId: option, qty: Number(form.qty) || 1, name: form.name, address: form.address, note: form.note });
    setGot(r.order); setMode('');
    return digital ? `${item.title} is yours.` : `${item.shopName} has your order.`;
  });
  const send = async () => { if (await act(async () => { await ask('messages-ask', { sellerId: item.sellerId, listingId: item.listingId, text }); return `Sent to ${item.shopName}. Replies arrive in Messages.`; })) { setText(''); setMode(''); } };
  const report = async () => { if (await act(async () => {
    const r = await api.post('/api/moderation/report', { contentId: item.listingId, contentType: 'marketplace_listing', category: reason, reason: `${REASONS.find(([v]) => v === reason)![1]}. ${text}`.trim() }).catch((e) => ({ data: { ok: false, error: (e as { response?: { data?: { error?: string } } }).response?.data?.error } }));
    if (!r.data?.ok) throw new Error(r.data?.error || 'The report was not sent. Try again.');
    return 'Reported. A moderator will look at it.';
  })) { setText(''); setMode(''); } };

  return (
    <article className={s.pane} aria-label={item.title}>
      <header className={s.head}><h2>{item.title}</h2><button type="button" className={s.close} aria-label="Close" onClick={onClose}>×</button></header>
      <div className={s.photo}><Picture src={photos[photo]} kind={item.kind} title={item.title} /></div>
      {photos.length > 1 && <div className={s.thumbs}>{photos.map((p, i) => <button key={p} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={i === photo} onClick={() => setPhoto(i)}><Picture src={p} kind={item.kind} title={`${item.title}, ${i + 1}`} /></button>)}</div>}
      <p className={s.facts}><b>{item.priceUsd === 0 ? 'Free' : 'Has a price'}</b><span>{kindName(item.kind)}</span>{stockWords(stock) && <span data-out={isOut(stock) || undefined}>{stockWords(stock)}</span>}</p>
      <p>From <button type="button" className={s.link} onClick={() => openShop(item.sellerId)}>{item.shopName}</button>{page?.avgShopRating ? <span className={s.hint}> {page.avgShopRating} of 5 from {plural(page.shopReviewCount, 'review')}</span> : null}</p>
      {item.description && <p className={s.prose}>{item.description}</p>}

      {options.length > 0 && <fieldset className={s.options}><legend>{options[0].optionName}</legend>
        {options.map((o) => <button key={o.id} type="button" aria-pressed={option === o.id} disabled={isOut(o)} onClick={() => setOption(o.id ?? '')}>{o.optionValue}{isOut(o) ? ', none left' : ''}</button>)}</fieldset>}

      {mine ? <div className={s.row}><button type="button" className={s.go} onClick={() => goTo('listings', item.listingId)}>Edit this listing</button><span className={s.hint}>This is yours, as shoppers see it.</span></div>
        : already ? <div className={s.have}>
          <b>{digital ? 'You have this' : already.status === 'shipped' ? 'Yours is on its way' : 'The shop is getting yours ready'}</b>
          {already.files?.map((f) => <a key={f.dtuId} className={s.link} href={f.url} download={f.name}>Open {f.name}</a>)}
          <button type="button" className={s.quiet} onClick={() => goTo('orders', already.id)}>See it in Orders</button>
        </div>
          : item.priceUsd !== 0 ? <p className={s.note}>Purchases are not open yet, so this cannot be bought. Save it, or ask the shop about it.</p>
            : isOut(stock) ? <p className={s.note}>None left. Save it, or ask the shop when there will be more.</p>
              : mode !== 'get' ? <button type="button" className={s.go} disabled={busy || (options.length > 0 && !option)} onClick={() => (digital ? void get() : setMode('get'))}>{options.length > 0 && !option ? `Choose a ${options[0].optionName.toLowerCase()} first` : digital ? 'Get it free' : posted ? 'Have one sent, free' : 'Ask for it, free'}</button>
                : <form className={s.form} onSubmit={(e) => { e.preventDefault(); void get(); }}>
                  <div className={s.pair}>
                    <label>Your name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" required /></label>
                    <label className={s.short}>How many<input type="number" min={1} max={Math.min(10, stock.stockQty ?? 10)} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></label>
                  </div>
                  {posted && <label>Send it to<textarea rows={3} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} autoComplete="street-address" required /><span className={s.hint}>Only this shop sees your address.</span></label>}
                  <label>Note to the shop<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Optional" /></label>
                  <div className={s.row}><button className={s.go} disabled={busy}>{busy ? 'Sending…' : 'Send my order'}</button><button type="button" className={s.quiet} onClick={() => setMode('')}>Not now</button></div>
                </form>}

      {!mine && <div className={s.row}>
        <button type="button" className={s.quiet} aria-pressed={saved} disabled={busy} onClick={() => void act(async () => { const r = await ask<{ saved: boolean }>('saved-listings-toggle', { listingId: item.listingId }); return r.saved ? 'Saved. It is in the list on the left.' : 'Taken off your saved list.'; })}>{saved ? 'Saved' : 'Save'}</button>
        <button type="button" className={s.quiet} aria-expanded={mode === 'ask'} onClick={() => { setText(''); setMode(mode === 'ask' ? '' : 'ask'); }}>Ask the shop</button>
        <button type="button" className={s.link} aria-expanded={mode === 'report'} onClick={() => { setText(''); setMode(mode === 'report' ? '' : 'report'); }}>Report</button>
      </div>}
      {mode === 'ask' && <form className={s.form} onSubmit={(e) => { e.preventDefault(); void send(); }}><label>Your question<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} required /></label><button className={s.go} disabled={busy || !text.trim()}>Send</button></form>}
      {mode === 'report' && <form className={s.form} onSubmit={(e) => { e.preventDefault(); void report(); }}><label>What is wrong<select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label><label>Tell us more<textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></label><button className={s.go} disabled={busy}>Send report</button></form>}

      {(item.files?.length ?? 0) > 0 && <section><h3>What is inside</h3><ul className={s.lines}>{item.files!.map((f) => <li key={f.name}><span>{f.name}</span><span className={s.hint}>{size(f.sizeBytes)}</span></li>)}</ul></section>}
      {posted && (dispatch || page?.shop.policies?.shipping || page?.shop.policies?.returns) && <section><h3>Sending and returns</h3>
        {dispatch && <p>Sent within {dispatch.processingDaysMin === dispatch.processingDaysMax ? plural(dispatch.processingDaysMax, 'day') : `${dispatch.processingDaysMin} to ${dispatch.processingDaysMax} days`}{dispatch.originCountry ? ` from ${dispatch.originCountry}` : ''}{dispatch.regions.length ? `, to ${dispatch.regions.join(', ')}` : ''}.</p>}
        {page?.shop.policies?.shipping && <p>{page.shop.policies.shipping}</p>}{page?.shop.policies?.returns && <p>{page.shop.policies.returns}</p>}</section>}
      <section><h3>{reviews.length ? `${plural(reviews.length, 'review')} from people who received it` : 'No reviews yet'}</h3>
        {reviews.map((r) => <blockquote key={r.id} className={s.quote}><p><span className={s.stars} aria-label={`${r.rating} of 5`}>{stars(r.rating)}</span> <b>{r.reviewerName}</b> <span className={s.hint}>{day(r.createdAt)}</span></p>{r.title && <p><b>{r.title}</b></p>}{r.body && <p>{r.body}</p>}{r.sellerReply && <p className={s.reply}><b>{item.shopName}:</b> {r.sellerReply}</p>}</blockquote>)}
      </section>
      {(item.tags?.length ?? 0) > 0 && <p className={s.hint}>{item.tags!.join(', ')}</p>}
    </article>
  );
}
