'use client';

/** The window itself: every home on a card, with the one you picked beside it. */
import { useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { readCsv, saveFile } from '@/lib/keep-file';
import HomeForm from './HomeForm';
import HomeSheet from './HomeSheet';
import { Card, facts, Field, Front, many, nameOf, run, Sash, VERDICT, type Home, type RoomProps } from './kit';
import css from './window.module.css';

/** Column names people's spreadsheets use, and what each means here. */
const COLUMNS: Record<string, string> = { address: 'address', street: 'address', price: 'price', askingprice: 'price', listprice: 'price', title: 'title', name: 'title', area: 'area', neighborhood: 'area', neighbourhood: 'area', city: 'city', town: 'city', state: 'region', region: 'region', zip: 'postalCode', zipcode: 'postalCode', postcode: 'postalCode', postalcode: 'postalCode', beds: 'beds', bedrooms: 'beds', baths: 'baths', bathrooms: 'baths', sqft: 'sqft', squarefeet: 'sqft', size: 'sqft', lotsqft: 'lotSqft', yearbuilt: 'yearBuilt', built: 'yearBuilt', type: 'kind', kind: 'kind', propertytype: 'kind', propertytax: 'yearlyTax', yearlytax: 'yearlyTax', hoa: 'monthlyFees', fees: 'monthlyFees', monthlyfees: 'monthlyFees', url: 'listingUrl', link: 'listingUrl', listingurl: 'listingUrl', description: 'description', mls: 'sourceRef', reference: 'sourceRef' };
const NUMBERS = ['price', 'beds', 'baths', 'sqft', 'lotSqft', 'yearBuilt', 'yearlyTax', 'monthlyFees'];
export function rowsFrom(csv: string): Record<string, string>[] {
  return readCsv(csv).map((r) => Object.fromEntries(Object.entries(r).flatMap(([k, v]) => { const key = COLUMNS[k.toLowerCase().replace(/[^a-z]/g, '')]; return key && v ? [[key, NUMBERS.includes(key) ? v.replace(/[$£€,\s]/g, '') : v]] : []; })));
}

function Import({ act, busy, close }: { act: RoomProps['act']; busy: boolean; close: () => void }) {
  const [from, setFrom] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const send = async () => {
    const ok = await act(async () => {
      const rows = rowsFrom(await file!.text());
      if (!rows.some((r) => r.address)) throw new Error('That file has no column called Address, so nothing was added.');
      const r = await run<{ added: number; deduped: number; rejected: { row: number; reason: string }[] }>('places-import', { sourceName: from, rows });
      return [`${many(r.added, 'home')} added.`, r.deduped && `${r.deduped} already here.`, r.rejected.length && `Left out: ${r.rejected.slice(0, 5).map((x) => `row ${x.row + 1} (${x.reason.replace(/\.$/, '')})`).join('; ')}${r.rejected.length > 5 ? ` and ${r.rejected.length - 5} more` : ''}.`].filter(Boolean).join(' ');
    });
    if (ok) close();
  };
  return (
    <Card title="Add homes from a spreadsheet">
      <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <p className={css.note}>Save it as CSV first. It needs a column called Address. Price, Beds, Baths, Sq ft, City and Link are read too.</p>
        <div className={css.grid}><Field label="File"><input type="file" accept=".csv,text/csv" required onChange={(e) => setFile(e.target.files?.[0] || null)} /></Field><Field label="Where the list came from"><input required maxLength={160} placeholder="My saved searches" value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>
        <div className={css.row}><button type="submit" className={css.main} disabled={busy || !file || !from.trim()}>Add these homes</button><button type="button" className={css.link} onClick={close}>Cancel</button></div>
      </form>
    </Card>
  );
}

type Sort = 'newest' | 'price' | 'monthly' | 'size';
const SORT: Record<Sort, [string, (h: Home) => number]> = { newest: ['Newest', (h) => -Date.parse(h.createdAt || '') || 0], price: ['Lowest price', (h) => h.price ?? Infinity], monthly: ['Lowest monthly cost', (h) => h.monthly?.total ?? Infinity], size: ['Biggest', (h) => -(h.sqft ?? 0)] };

export default function ListingsRoom(p: RoomProps & { reload: () => Promise<void> }) {
  const { w, money, act, busy, go, open } = p;
  const [find, setFind] = useState('');
  const [show, setShow] = useState('');
  const [area, setArea] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [adding, setAdding] = useState<'home' | 'list' | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const homes = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    return w.places.filter((h) => (!area || (h.area || 'Area not recorded') === area) && (!show || (show === 'none' ? !h.verdict : h.verdict === show)) && words.every((x) => `${h.title} ${h.address} ${h.area} ${h.city} ${h.kind} ${h.notes.map((n) => n.text).join(' ')}`.toLowerCase().includes(x)))
      .sort((a, b) => SORT[sort][1](a) - SORT[sort][1](b));
  }, [w.places, find, area, show, sort]);
  const home = w.places.find((h) => h.id === open) || homes[0] || null;
  const choose = (id: string) => { setAdding(null); go('listings', id); requestAnimationFrame(() => { if (window.matchMedia?.('(max-width: 900px)').matches) top.current?.scrollIntoView?.({ block: 'start' }); }); };
  const save = () => saveFile('homes.csv', [['Name', 'Address', 'Area', 'City', 'Asking price', 'A month', 'Beds', 'Baths', 'Sq ft', 'Year built', 'Verdict', 'Link'], ...w.places.map((h) => [h.title, h.address, h.area, h.city, h.price, h.monthly?.total, h.beds, h.baths, h.sqft, h.yearBuilt, h.verdict && VERDICT[h.verdict], h.listingUrl])]);

  if (!w.places.length) return <div className={css.first}>{adding === 'list' ? <Import act={act} busy={busy} close={() => setAdding(null)} /> : <Card title="Put the first home in the window" aside={<button type="button" className={css.link} onClick={() => setAdding('list')}>Or add a spreadsheet</button>}><HomeForm home={null} act={act} busy={busy} done={(id) => go('listings', id)} /></Card>}</div>;
  return (
    <div className={css.shop} data-open={Boolean(open || adding) || undefined} ref={top}>
      <div className={css.pane}>
        <div className={css.tools}>
          <label className={css.find}><Search size={16} aria-hidden /><input type="search" aria-label="Search your homes" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} /></label>
          <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="">All homes</option><option value="yes">Shortlisted</option><option value="maybe">Maybe</option><option value="none">Not decided</option><option value="no">Ruled out</option></select>
          {w.byArea.length > 1 && <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}><option value="">Every area</option>{w.byArea.map((a) => <option key={a.area} value={a.area}>{a.area} ({a.count})</option>)}</select>}
          <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{Object.entries(SORT).map(([k, [word]]) => <option key={k} value={k}>{word}</option>)}</select>
          <button type="button" className={css.main} onClick={() => setAdding('home')}><Plus size={16} aria-hidden />Add a home</button>
        </div>
        <ul className={css.cards}>
          {homes.map((h) => (
            <li key={h.id} data-verdict={h.verdict || undefined}>
              <button type="button" aria-pressed={home?.id === h.id && !adding} aria-label={nameOf(h)} onClick={() => choose(h.id)}>
                <Front home={h} />
                <span className={css.tag}>
                  <strong>{h.price ? money(h.price) : 'No price yet'}</strong>
                  <b>{nameOf(h)}</b>
                  <span>{facts(h) || h.area || h.address}</span>
                  <small>{h.monthly ? `${money(Math.round(h.monthly.total))} a month${h.monthly.notCounted.length ? `, before ${h.monthly.notCounted.join(' and ')}` : ''}` : h.area}</small>
                </span>
                <Sash verdict={h.verdict} />
                <i className={css.lamp} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {!homes.length && <p className={css.none}>No home matches. <button type="button" onClick={() => { setFind(''); setShow(''); setArea(''); }}>Show them all</button></p>}
        <p className={css.under}><button type="button" onClick={() => setAdding('list')}>Add from a spreadsheet</button><button type="button" onClick={save}>Save as a spreadsheet</button></p>
      </div>
      <div className={css.side}>
        {adding === 'home' ? <Card title="Add a home"><HomeForm home={null} act={act} busy={busy} done={choose} close={() => setAdding(null)} /></Card>
          : adding === 'list' ? <Import act={act} busy={busy} close={() => setAdding(null)} />
            : home && <HomeSheet key={home.id} {...p} home={home} back={() => go('listings')} />}
      </div>
    </div>
  );
}
