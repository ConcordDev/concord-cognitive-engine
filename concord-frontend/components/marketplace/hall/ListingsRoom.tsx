'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ask, csv, download, isLow, isOut, kindName, plural, type Listing } from './data';
import { Place } from './Goods';
import { ListingEditor } from './ListingEditor';
import type { HallState } from './useHall';
import s from './hall.module.css';

interface Stock { sku: string; name: string; stock: number | null; here: boolean }
function FromRetail({ hall, onClose }: { hall: HallState; onClose: () => void }) {
  const [rows, setRows] = useState<Stock[] | null>(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => { ask<{ products: Stock[] }>('listings-import-retail', { preview: true }).then((r) => setRows(r.products), (e: Error) => setError(e.message)); }, []);
  const bring = async () => { if (await hall.act(async () => { const r = await ask<{ added: Listing[] }>('listings-import-retail', { skus: chosen }); return `${plural(r.added.length, 'draft')} added to the back room.`; })) onClose(); };
  return (
    <div className={s.pane}><header className={s.head}><h2>Bring in from Retail</h2><button type="button" className={s.close} aria-label="Close" onClick={onClose}>×</button></header>
      {error ? <p className={s.bad}>{error}</p> : !rows ? <p className={s.hint}>Reading your Retail stock…</p> : !rows.length ? <><p>You have no products in Retail yet.</p><Link className={s.link} href="/lenses/retail">Open Retail</Link></> : <>
        <p>Each one becomes a draft here with its name and stock. Nothing goes on the shelf until you publish it.</p>
        <ul className={s.lines}>{rows.map((p) => <li key={p.sku}><label className={s.check}><input type="checkbox" disabled={p.here} checked={p.here || chosen.includes(p.sku)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.sku] : chosen.filter((x) => x !== p.sku))} />{p.name}</label><span className={s.hint}>{p.here ? 'Already here' : p.stock === null ? p.sku : `${p.stock} in stock`}</span></li>)}</ul>
        <button type="button" className={s.go} disabled={!chosen.length || hall.busy} onClick={() => void bring()}>{chosen.length ? `Bring in ${plural(chosen.length, 'product')}` : 'Choose products'}</button></>}
    </div>
  );
}

export function ListingsRoom({ hall, first }: { hall: HallState; first?: string }) {
  const [open, setOpen] = useState(first ?? '');
  const [fresh, setFresh] = useState('');
  useEffect(() => { if (!fresh) return; const t = setTimeout(() => setFresh(''), 2600); return () => clearTimeout(t); }, [fresh]);
  const [find, setFind] = useState('');
  const [show, setShow] = useState<'all' | 'free' | 'low'>('all');
  const { listings, views } = hall;
  const match = (l: Listing) => (!find || `${l.title} ${(l.tags ?? []).join(' ')}`.toLowerCase().includes(find.toLowerCase())) && (show === 'all' || (show === 'free' ? l.priceUsd === 0 : isLow(l) || isOut(l)));
  const shelf = listings.filter((l) => l.status === 'published'), back = listings.filter((l) => l.status !== 'published');
  const chosen = listings.find((l) => l.id === open);
  const row = (list: Listing[], draft: boolean) => <ul className={s.shelves}>{list.map((l) => (
    <Place key={l.id} title={l.title} kind={l.kind} image={l.images?.[0]} stockQty={l.stockQty} free={l.priceUsd === 0} draft={draft} fresh={fresh === l.id} chosen={open === l.id}
      sub={l.held ? 'Held by a moderator' : draft ? kindName(l.kind) : plural(views[l.id] ?? 0, 'view')} onOpen={() => setOpen(open === l.id ? '' : l.id)} />))}</ul>;
  const save = () => download('market-hall-listings.csv', csv([['Listing', 'Kind', 'Where', 'Free', 'In stock', 'Views this year', 'Search words', 'Published'], ...listings.map((l) => [l.title, kindName(l.kind), l.status === 'published' ? 'On the shelf' : 'Back room', l.priceUsd === 0 ? 'Yes' : 'No', l.stockQty ?? 'Not counted', views[l.id] ?? 0, (l.tags ?? []).join(' '), (l.publishedAt ?? '').slice(0, 10)])]), 'text/csv');
  return (
    <div className={s.listingsRoom}>
      <div className={s.wall}>
        <div className={s.tools}><input type="search" aria-label="Find one of your listings" placeholder="Find one of yours" value={find} onChange={(e) => setFind(e.target.value)} />
          <select aria-label="Which listings" value={show} onChange={(e) => setShow(e.target.value as typeof show)}><option value="all">All listings</option><option value="free">Free ones</option><option value="low">Low or out of stock</option></select>
          <button type="button" className={s.quiet} onClick={() => setOpen('retail')}>Bring in from Retail</button>{listings.length > 0 && <button type="button" className={s.quiet} onClick={save}>Save as spreadsheet</button>}
          <button type="button" className={`${chosen || open === 'new' ? s.quiet : s.go} ${s.push}`} onClick={() => setOpen('new')}>New listing</button></div>
        <section className={s.shelfSide}><h2>On the shelf <span className={s.count}>{shelf.length}</span></h2>
          {shelf.some(match) ? row(shelf.filter(match), false) : <p className={s.wait}>{shelf.length ? 'None of these match.' : 'Nothing is on the shelf yet. Publish a draft and it stands here.'}</p>}</section>
        <section className={s.backRoom}><h2>Back room <span className={s.count}>{back.length}</span></h2><p>A listing goes on the shelf only when publishing is confirmed. A draft stays in the back room, where only you can see it.</p>
          {back.some(match) ? row(back.filter(match), true) : <p className={s.wait}>{back.length ? 'None of these match.' : 'No drafts.'}</p>}</section>
      </div>
      {(chosen || open === 'new' || open === 'retail') && <aside className={s.side} data-sheet>{open === 'retail' ? <FromRetail hall={hall} onClose={() => setOpen('')} />
        : <ListingEditor key={chosen?.id ?? 'new'} listing={chosen} hall={hall} onClose={() => setOpen('')} onMade={setOpen} onDeleted={() => setOpen('')} onPublished={(id) => { setOpen(''); setFresh(id); }} />}</aside>}
    </div>
  );
}
