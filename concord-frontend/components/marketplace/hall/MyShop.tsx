'use client';
import { useState } from 'react';
import { ask, PHOTO, plural, upload, type Dispatch, type Shop } from './data';
import { Place } from './Goods';
import type { HallState } from './useHall';
import s from './hall.module.css';

function DispatchForm({ was, hall, done }: { was?: Dispatch; hall: HallState; done: () => void }) {
  const [f, setF] = useState({ name: was?.name ?? '', from: was?.originCountry ?? '', min: String(was?.processingDaysMin ?? 1), max: String(was?.processingDaysMax ?? 3), to: was?.zones.map((z) => z.region).join(', ') ?? '' });
  const save = async () => {
    const regions = f.to.split(',').map((x) => x.trim()).filter(Boolean);
    if (await hall.act(async () => {
      if (Number(f.max) < Number(f.min)) throw new Error('The longest wait cannot be shorter than the shortest.');
      // Rates set earlier are kept; they are not shown while purchases are closed.
      await ask('shipping-profiles-save', { id: was?.id, name: f.name, originCountry: f.from, processingDaysMin: Number(f.min), processingDaysMax: Number(f.max), zones: regions.map((region) => was?.zones.find((z) => z.region === region) ?? { region }) });
      return `Saved ${f.name}.`;
    })) done();
  };
  return (
    <form className={s.form} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className={s.pair}><label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Small parcels" required /></label><label>Sent from<input value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} placeholder="Country" /></label></div>
      <div className={s.pair}><label>Ready in, days<input type="number" min={0} max={90} value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} required /></label><label>At most, days<input type="number" min={0} max={90} value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} required /></label></div>
      <label>Where you send to<input value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} placeholder="UK, Europe" /></label>
      <div className={s.row}><button className={s.go} disabled={hall.busy}>Save</button><button type="button" className={s.quiet} onClick={done}>Cancel</button></div>
    </form>
  );
}

export function MyShop({ hall, goTo }: { hall: HallState; goTo: (room: string, id?: string) => void }) {
  const shop = hall.shop as Shop;
  const [f, setF] = useState({ name: shop.name, tagline: shop.tagline ?? '', bio: shop.bio ?? '', bannerUrl: shop.bannerUrl ?? '', shipping: shop.policies?.shipping ?? '', returns: shop.policies?.returns ?? '' });
  const [editing, setEditing] = useState<string | null>(null);
  const [sure, setSure] = useState('');
  const { act, busy } = hall;
  const shelf = hall.listings.filter((l) => l.status === 'published'), hidden = shop.active === false;
  const dirty = f.name !== shop.name || f.tagline !== (shop.tagline ?? '') || f.bio !== (shop.bio ?? '') || f.bannerUrl !== (shop.bannerUrl ?? '') || f.shipping !== (shop.policies?.shipping ?? '') || f.returns !== (shop.policies?.returns ?? '');
  return (
    <div className={s.two}>
      <div className={s.desk}>
        <form className={s.form} onSubmit={(e) => { e.preventDefault(); void act(async () => { await ask('shop-update', { name: f.name, tagline: f.tagline, bio: f.bio, bannerUrl: f.bannerUrl, policies: { shipping: f.shipping, returns: f.returns } }); return 'Your shop is saved.'; }); }}>
          <h2>Shop details</h2>
          <div className={s.pair}><label>Name<input value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label><label>In a few words<input value={f.tagline} maxLength={120} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></label></div>
          <label>About the shop<textarea rows={4} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /></label>
          <div className={s.pair}><label>How you send things<textarea rows={3} value={f.shipping} onChange={(e) => setF({ ...f, shipping: e.target.value })} /></label><label>If something is wrong<textarea rows={3} value={f.returns} onChange={(e) => setF({ ...f, returns: e.target.value })} /></label></div>
          <div className={s.row}>
            <label className={`${s.quiet} ${s.fileButton}`}>{f.bannerUrl ? 'Change banner photo' : 'Add banner photo'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void act(async () => { const up = await upload(file); setF((v) => ({ ...v, bannerUrl: PHOTO + up.dtuId })); return 'Photo stored. Save your shop to use it.'; }); }} /></label>
            {f.bannerUrl && <button type="button" className={s.link} onClick={() => setF({ ...f, bannerUrl: '' })}>Remove banner</button>}
            <button className={`${s.go} ${s.push}`} disabled={busy || !dirty}>{dirty ? 'Save shop' : 'Saved'}</button>
          </div>
        </form>
        <section className={s.form}>
          <div className={s.head}><h2>Sending profiles</h2>{editing !== 'new' && <button type="button" className={s.quiet} onClick={() => setEditing('new')}>Add a profile</button>}</div>
          <p className={s.hint}>How long you take to post something, and where to. Pick one on each listing and every order gets a date to send it by.</p>
          {editing === 'new' && <DispatchForm hall={hall} done={() => setEditing(null)} />}
          <ul className={s.lines}>{hall.dispatch.map((d) => <li key={d.id}>{editing === d.id ? <DispatchForm was={d} hall={hall} done={() => setEditing(null)} /> : <>
            <span><b>{d.name}</b><br /><span className={s.hint}>{d.processingDaysMin} to {plural(d.processingDaysMax, 'day')}{d.originCountry ? `, from ${d.originCountry}` : ''}{d.zones.length ? `, to ${d.zones.map((z) => z.region).join(', ')}` : ''}</span></span>
            <span className={s.row}><button type="button" className={s.link} onClick={() => setEditing(d.id)}>Edit</button><button type="button" className={s.link} onClick={() => (sure === d.id ? void act(async () => { await ask('shipping-profiles-delete', { id: d.id }); setSure(''); return `Removed ${d.name}.`; }) : setSure(d.id))}>{sure === d.id ? 'Yes, remove it' : 'Remove'}</button></span></>}</li>)}</ul>
        </section>
      </div>
      <aside className={s.front} aria-label="How shoppers see your shop">
        <header className={s.frontSign} style={f.bannerUrl ? { backgroundImage: `linear-gradient(#2b1c12a6, #2b1c12a6), url("${f.bannerUrl.replace(/["\\\n]/g, encodeURIComponent)}")` } : undefined}><h2>{f.name || 'Your shop'}</h2>{f.tagline && <p>{f.tagline}</p>}</header>
        {f.bio && <p className={s.prose}>{f.bio}</p>}
        {shelf.length ? <ul className={s.shelves}>{shelf.map((l) => <Place key={l.id} title={l.title} kind={l.kind} image={l.images?.[0]} stockQty={l.stockQty} free={l.priceUsd === 0} onOpen={() => goTo('listings', l.id)} />)}</ul>
          : <div className={s.wait}><p>Your shelf is empty.</p><button type="button" className={s.quiet} onClick={() => goTo('listings', 'new')}>Make a listing</button></div>}
        <footer className={s.frontFoot}><span>{hidden ? 'Hidden: nobody can see this shop, its listings or its photos.' : 'Open: anyone in the hall can see this.'}</span><button type="button" className={s.quiet} disabled={busy} onClick={() => void act(async () => { await ask('shop-update', { active: hidden }); return hidden ? 'Your shop is open. Its shelf is back in the hall.' : 'Your shop is hidden. Orders and messages you already have still work.'; })}>{hidden ? 'Open the shop' : 'Hide the shop'}</button></footer>
      </aside>
    </div>
  );
}
