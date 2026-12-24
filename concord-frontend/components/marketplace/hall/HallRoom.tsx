'use client';
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ask, isDigital, isLow, isOut, kindName, plural, type Shown } from './data';
import { Place } from './Goods';
import { ListingPane } from './ListingPane';
import type { HallState } from './useHall';
import s from './hall.module.css';

const PAGE = 48;
type Browse = { listings: Shown[]; total: number; kindCounts?: Record<string, number> };

/** The one most useful thing to do next in your own shop, in order of who is waiting. */
export function nextSteps(h: HallState): { key: string; text: string; room: string; id?: string; go: string }[] {
  const out: ReturnType<typeof nextSteps> = [];
  const send = h.selling.filter((o) => o.status === 'paid');
  if (send.length) out.push({ key: 'send', text: `${plural(send.length, 'order')} to send`, room: 'orders', id: send[send.length - 1].id, go: 'Open' });
  const unread = h.threads.filter((t) => t.unread);
  if (unread.length) out.push({ key: 'msg', text: `${plural(unread.length, 'conversation')} waiting for you`, room: 'messages', id: unread[0].id, go: 'Read' });
  const draft = h.listings.find((l) => l.status === 'draft');
  if (draft) out.push({ key: 'draft', text: `${draft.title} is still in the back room`, room: 'listings', id: draft.id, go: 'Publish listing' });
  const low = h.listings.filter((l) => l.status === 'published' && (isLow(l) || isOut(l)));
  if (low.length) out.push({ key: 'low', text: `${plural(low.length, 'listing')} low or out of stock`, room: 'listings', id: low[0].id, go: 'Restock' });
  const quiet = h.reviews.filter((r) => !r.sellerReply);
  if (quiet.length) out.push({ key: 'rev', text: `${plural(quiet.length, 'review')} without a reply`, room: 'reviews', go: 'Reply' });
  return out;
}

function Today({ hall, goTo }: { hall: HallState; goTo: (room: string, id?: string) => void }) {
  if (hall.state !== 'ready') return <div className={s.pane}><h2>Your shop</h2><p className={s.hint}>{hall.state === 'failed' ? hall.failure : 'Opening your shop…'}</p></div>;
  const steps = nextSteps(hall), shelf = hall.listings.filter((l) => l.status === 'published').length, back = hall.listings.length - shelf;
  const coming = hall.getting.filter((o) => ['paid', 'shipped'].includes(o.status));
  return (
    <div className={s.pane}>
      <header className={s.head}><h2>{hall.shop?.name}</h2>{hall.shop?.active === false && <span className={s.hint}>Hidden</span>}</header>
      <p className={s.facts}><button type="button" className={s.link} onClick={() => goTo('listings')}>{shelf} on the shelf</button><button type="button" className={s.link} onClick={() => goTo('listings')}>{back} in the back room</button></p>
      {steps.length ? <ul className={s.todo}>{steps.map((x, i) => <li key={x.key}><span>{x.text}</span><button type="button" className={i === 0 ? s.go : s.quiet} onClick={() => goTo(x.room, x.id)}>{x.go}</button></li>)}</ul>
        : <div className={s.have}><b>{hall.listings.length ? 'Nothing is waiting for you' : 'Your shelf is empty'}</b><button type="button" className={s.go} onClick={() => goTo('listings', 'new')}>Make a listing</button></div>}
      {coming.length > 0 && <section><h3>Coming to you</h3><ul className={s.lines}>{coming.map((o) => <li key={o.id}><button type="button" className={s.link} onClick={() => goTo('orders', o.id)}>{o.listingTitle}</button><span className={s.hint}>{o.status === 'shipped' ? 'On its way' : 'Being packed'}</span></li>)}</ul></section>}
      <section><h3>How the hall works</h3><p>Pick anything off a shelf to read its card. Free downloads open straight away, and free goods are sent to you by the shop. Things with a price wait until purchases open.</p></section>
    </div>
  );
}

export function HallRoom({ hall, me, goTo, first, seller, setSeller }: {
  hall: HallState; me?: string; goTo: (room: string, id?: string) => void; first?: string; seller: string; setSeller: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [look, setLook] = useState({ q: '', kind: '', free: false, stock: false, sort: 'newest' });
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(PAGE);
  const [open, setOpen] = useState(first ?? '');
  const [kept, setKept] = useState<{ id: string; keyword: string }[]>([]);
  const [rail, setRail] = useState(false);
  const noted = useRef('');
  const { act } = hall;

  useEffect(() => { const t = setTimeout(() => setLook((v) => (v.q === q.trim() ? v : { ...v, q: q.trim() })), 250); return () => clearTimeout(t); }, [q]);
  const loadKept = useCallback(() => ask<{ savedSearches: { id: string; keyword: string }[] }>('saved-searches-list').then((r) => setKept(r.savedSearches), () => undefined), []);
  useEffect(() => { void loadKept(); }, [loadKept]);
  // Reads again after anything changes in the hall, so stock and shelves are current.
  useEffect(() => {
    let live = true;
    ask<Browse>('storefront-browse', { search: look.q, kind: look.kind, freeOnly: look.free, inStock: look.stock, sort: look.sort, sellerId: seller, limit: more }).then(
      (r) => { if (live) { setBrowse(r); setError(''); } }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [look, seller, more, hall.listings, hall.getting]);
  // A search counts once the shopper has stopped typing and results are on the shelf.
  useEffect(() => {
    if (look.q.length < 2 || !browse?.listings.length || noted.current === look.q) return;
    const t = setTimeout(() => { noted.current = look.q; void ask('search-impression', { keyword: look.q, listingIds: browse.listings.map((l) => l.listingId) }).catch(() => undefined); }, 900);
    return () => clearTimeout(t);
  }, [look.q, browse]);

  const item = browse?.listings.find((l) => l.listingId === open);
  const viewed = item?.listingId, viewedSeller = item?.sellerId;
  useEffect(() => {
    if (!viewed) return;
    void ask('analytics-track-view', { listingId: viewed, sellerId: viewedSeller, uniqueVisit: true }).catch(() => undefined);
    if (noted.current) void ask('search-impression', { keyword: noted.current, listingId: viewed, click: true, shown: true }).catch(() => undefined);
  }, [viewed, viewedSeller]);

  const kinds = useMemo(() => Object.entries(browse?.kindCounts ?? {}).sort((a, b) => b[1] - a[1]), [browse]);
  const all = kinds.reduce((n, [, c]) => n + c, 0);
  const shopName = seller ? browse?.listings[0]?.shopName ?? 'this shop' : '';
  const filtered = Boolean(look.q || look.kind || look.free || look.stock);
  const clear = () => { setQ(''); setLook((v) => ({ ...v, q: '', kind: '', free: false, stock: false })); };
  return (
    <div className={s.hallRoom} data-open={Boolean(item) || undefined}>
      <aside className={s.rail} data-open={rail || undefined} aria-label="Find something">
        <div className={s.search}><label>Search the hall<input type="search" value={q} onChange={(e) => { setQ(e.target.value); setMore(PAGE); }} placeholder="Bowl, print, pattern" /></label>
          <button type="button" className={`${s.quiet} lg:hidden`} aria-expanded={rail} onClick={() => setRail(!rail)}>Filter</button></div>
        <div className={s.railRest}>
          {look.q && !kept.some((k) => k.keyword.toLowerCase() === look.q.toLowerCase()) && <button type="button" className={s.link} onClick={() => void act(async () => { await ask('saved-searches-save', { keyword: look.q }); await loadKept(); return `Kept the search “${look.q}”.`; })}>Keep this search</button>}
          <section><h3>Aisles</h3><ul className={s.aisles}>
            <li><button type="button" aria-pressed={!look.kind} onClick={() => setLook({ ...look, kind: '' })}><span>Everything</span><span>{all}</span></button></li>
            {kinds.map(([k, n]) => <li key={k}><button type="button" aria-pressed={look.kind === k} onClick={() => setLook({ ...look, kind: look.kind === k ? '' : k })}><span>{kindName(k)}</span><span>{n}</span></button></li>)}
          </ul></section>
          <section><label className={s.check}><input type="checkbox" checked={look.free} onChange={(e) => setLook({ ...look, free: e.target.checked })} />Free only</label>
            <label className={s.check}><input type="checkbox" checked={look.stock} onChange={(e) => setLook({ ...look, stock: e.target.checked })} />In stock</label>
            <label>Show first<select value={look.sort} onChange={(e) => setLook({ ...look, sort: e.target.value })}><option value="newest">Newest</option><option value="popular">Most ordered</option></select></label></section>
          {kept.length > 0 && <section><h3>Kept searches</h3><ul className={s.kept}>{kept.map((k) => <li key={k.id}><button type="button" className={s.link} onClick={() => setQ(k.keyword)}>{k.keyword}</button><button type="button" className={s.close} aria-label={`Forget ${k.keyword}`} onClick={() => void act(async () => { await ask('saved-searches-delete', { id: k.id }); await loadKept(); return `Forgot “${k.keyword}”.`; })}>×</button></li>)}</ul></section>}
          {hall.saved.length > 0 && <section><h3>Saved for later</h3><ul className={s.kept}>{hall.saved.map((x) => <li key={x.listingId}>{x.onShelf ? <button type="button" className={s.link} onClick={() => { clear(); setSeller(''); setMore(500); setOpen(x.listingId); }}>{x.title}</button> : <span className={s.hint}>{x.title}, gone from the shelf</span>}<button type="button" className={s.close} aria-label={`Remove ${x.title} from saved`} onClick={() => void act(async () => { await ask('saved-listings-toggle', { listingId: x.listingId }); return 'Taken off your saved list.'; })}>×</button></li>)}</ul></section>}
        </div>
      </aside>

      <section className={s.wall} aria-label="The shelves" aria-busy={!browse && !error}>
        {(seller || filtered) && browse && <p className={s.wallLine}><span>{plural(browse.total, 'listing')}{seller ? ` from ${shopName}` : ''}{look.q ? ` for “${look.q}”` : ''}</span>{filtered && <button type="button" className={s.link} onClick={clear}>Clear filters</button>}{seller && <button type="button" className={s.link} onClick={() => setSeller('')}>Whole hall</button>}</p>}
        {error ? <UnlessVisitor because={error}><div className={s.wait}><p>{error}</p><button type="button" className={s.quiet} onClick={() => setLook({ ...look })}>Try again</button></div></UnlessVisitor>
          : !browse ? <p className={s.wait} role="status">Setting out the shelves…</p>
            : browse.listings.length ? <ul className={s.shelves}>{browse.listings.map((l) => (
              <Place key={l.listingId} title={l.title} kind={l.kind} image={l.images?.[0]} stockQty={l.stockQty} free={l.priceUsd === 0} sub={l.shopName} chosen={open === l.listingId}
                note={l.avgRating ? `${l.avgRating} of 5` : isDigital(l.kind) ? 'Download' : undefined} onOpen={() => setOpen(open === l.listingId ? '' : l.listingId)} />))}</ul>
              : <div className={s.wait}><b>{filtered ? 'Nothing on the shelves matches' : seller ? 'This shop’s shelf is empty' : 'The shelves are empty'}</b><p>{filtered ? 'Try fewer words, or clear the filters.' : 'The first listing published here goes on the top shelf.'}</p>{filtered ? <button type="button" className={s.quiet} onClick={clear}>Clear filters</button> : <button type="button" className={s.go} onClick={() => goTo('listings', 'new')}>Make a listing</button>}</div>}
        {browse && browse.listings.length < browse.total && <button type="button" className={`${s.quiet} ${s.moreBtn}`} onClick={() => setMore(more + PAGE)}>Show more</button>}
      </section>

      <aside className={s.side} data-sheet={Boolean(item) || undefined}>
        {item ? <ListingPane key={item.listingId} item={item} me={me} hall={hall} goTo={goTo} onClose={() => setOpen('')} openShop={(id) => { setSeller(id); clear(); }} /> : <Today hall={hall} goTo={goTo} />}
      </aside>
    </div>
  );
}
