'use client';

/** Write down a home, or change it. Only the address is needed. */
import { useState } from 'react';
import { Field, nameOf, run, type Act, type Home } from './kit';
import css from './window.module.css';

type Typed = Record<string, string>;
const from = (h: Home | null): Typed => ({
  address: h?.address || '', price: h?.price?.toString() || '', title: h?.title || '', area: h && h.area !== h.city ? h.area : '', city: h?.city || '', region: h?.region || '', postalCode: h?.postalCode || '',
  beds: h?.beds?.toString() || '', baths: h?.baths?.toString() || '', sqft: h?.sqft?.toString() || '', lotSqft: h?.lotSqft?.toString() || '', yearBuilt: h?.yearBuilt?.toString() || '', kind: h?.kind || '',
  yearlyTax: h?.yearlyTax?.toString() || '', monthlyFees: h?.monthlyFees?.toString() || '', listingUrl: h?.listingUrl || '', openDate: h?.openHouse?.date || '', openFrom: h?.openHouse?.startTime || '', openTo: h?.openHouse?.endTime || '', description: h?.description || '',
});

export default function HomeForm({ home, act, busy, done, close }: { home: Home | null; act: Act; busy: boolean; done: (id: string) => void; close?: () => void }) {
  const [t, setT] = useState<Typed>(() => from(home));
  const [more, setMore] = useState(Boolean(home));
  const box = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false) => <Field label={label} wide={wide}><input {...props} value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} /></Field>;
  const number = { type: 'number', min: 0, step: 'any', inputMode: 'decimal' } as const;
  const save = async () => {
    let id = '';
    const { openDate, openFrom, openTo, ...rest } = t;
    const ok = await act(async () => {
      const r = await run<{ place: Home }>('place-record', { ...(home ? { id: home.id } : {}), ...rest, openHouse: openDate ? { date: openDate, startTime: openFrom, endTime: openTo } : null });
      id = r.place.id;
      return home ? `${nameOf(r.place)} is saved.` : `${nameOf(r.place)} is in the window.`;
    });
    if (ok) done(id);
  };
  return (
    <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className={css.grid}>
        {box('address', 'Address', { required: true, maxLength: 300, placeholder: '214 Maple Ave' }, true)}
        {box('price', 'Asking price', { ...number, placeholder: 'If you know it' })}
        {box('city', 'Town or city', { maxLength: 120 })}
        {box('beds', 'Beds', number)}{box('baths', 'Baths', number)}{box('sqft', 'Size, sq ft', number)}
        {box('listingUrl', 'Link to the listing', { type: 'url', placeholder: 'https://' }, true)}
        {more && <>
          {box('title', 'What you call it', { maxLength: 200, placeholder: 'Brick bungalow' })}{box('area', 'Neighborhood', { maxLength: 120 })}{box('region', 'State or region', { maxLength: 120 })}{box('postalCode', 'Postal code', { maxLength: 40 })}
          {box('kind', 'Type', { maxLength: 80, placeholder: 'House, condo, flat' })}{box('yearBuilt', 'Built in', { type: 'number', min: 1000, max: 3000 })}{box('lotSqft', 'Lot, sq ft', number)}
          {box('yearlyTax', 'Property tax a year', number)}{box('monthlyFees', 'Building fees a month', { ...number, placeholder: '0 if none' })}
          {box('openDate', 'Open house on', { type: 'date' })}{t.openDate && <>{box('openFrom', 'From', { type: 'time' })}{box('openTo', 'Until', { type: 'time' })}</>}
          <Field label="About it" wide><textarea rows={3} maxLength={2000} value={t.description} onChange={(e) => setT({ ...t, description: e.target.value })} /></Field>
        </>}
      </div>
      <div className={css.row}>
        <button type="submit" className={css.main} disabled={busy || !t.address.trim()}>{home ? 'Save changes' : 'Put it in the window'}</button>
        {!more && <button type="button" className={css.link} onClick={() => setMore(true)}>More details</button>}
        {close && <button type="button" className={css.link} onClick={close}>Cancel</button>}
      </div>
    </form>
  );
}
