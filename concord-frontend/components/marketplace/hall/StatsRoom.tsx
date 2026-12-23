'use client';
import { useEffect, useState } from 'react';
import { ask, csv, day, download, plural } from './data';
import type { HallState } from './useHall';
import s from './hall.module.css';

interface Summary { days: number; views: number; visits: number; orderCount: number; before: { views: number; visits: number; orderCount: number }; series: { date: string; views: number; orders: number }[] }
interface Row { listingId: string; title: string; status: string; views: number; orders: number }
interface Found { listingId: string; title: string; keywords: { keyword: string; impressions: number; clicks: number }[] }

function against(now: number, was: number, days: number) {
  if (!was) return now ? `none in the ${days} days before` : '';
  const pct = Math.round(((now - was) / was) * 100);
  return pct === 0 ? `the same as the ${days} days before` : `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'fewer'} than the ${days} days before`;
}

function Chart({ series }: { series: Summary['series'] }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(4, ...series.map((d) => d.views)), W = 720, H = 220, w = W / series.length;
  const d = at === null ? null : series[at];
  return (
    <figure className={s.chart}>
      <figcaption>{d ? <><b>{day(d.date)}</b> {plural(d.views, 'view')}, {plural(d.orders, 'order')}</> : <><i data-bar /> Views each day <i data-dot /> An order came in</>}</figcaption>
      <svg viewBox={`0 0 ${W} ${H + 24}`} preserveAspectRatio="none" role="img" aria-label={`Views each day, ${plural(series.reduce((n, x) => n + x.views, 0), 'view')} in all`} onMouseLeave={() => setAt(null)}>
        {[0.5, 1].map((g) => <line key={g} x1={0} x2={W} y1={H - g * (H - 24)} y2={H - g * (H - 24)} />)}
        <line x1={0} x2={W} y1={H} y2={H} data-base />
        {series.map((x, i) => { const h = (x.views / top) * (H - 24); return <g key={x.date} data-on={at === i || undefined} onMouseEnter={() => setAt(i)}><rect x={i * w} y={0} width={w} height={H} data-hit /><rect x={i * w + w * 0.14} y={H - h} width={w * 0.72} height={h} rx={Math.min(3, h)} data-bar />{x.orders > 0 && <ellipse cx={i * w + w / 2} cy={H + 13} rx={Math.min(5, w * 0.4)} ry={5} data-dot />}</g>; })}
      </svg>
      <div className={s.axis}><span>{day(series[0]?.date)}</span><span>most in a day: {Math.max(0, ...series.map((x) => x.views))}</span><span>Today</span></div>
    </figure>
  );
}

export function StatsRoom({ hall, goTo }: { hall: HallState; goTo: (room: string, id?: string) => void }) {
  const [days, setDays] = useState(30);
  const [sum, setSum] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [found, setFound] = useState<Found[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    Promise.all([ask<Summary>('analytics-summary', { days }), ask<{ listings: Row[] }>('analytics-by-listing', { days }), ask<{ listings: Found[] }>('search-visibility')]).then(([a, b, c]) => { if (live) { setSum(a); setRows(b.listings); setFound(c.listings); setError(''); } }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [days, hall.listings, hall.selling]);
  if (error) return <p className={s.wait}>{error}</p>;
  if (!sum) return <p className={s.wait} role="status">Counting…</p>;
  const words = new Map<string, { n: number; opened: number }>();
  for (const l of found) for (const k of l.keywords) { const x = words.get(k.keyword) ?? { n: 0, opened: 0 }; words.set(k.keyword, { n: Math.max(x.n, k.impressions), opened: x.opened + k.clicks }); }
  const searches = [...words].sort((a, b) => b[1].n - a[1].n).slice(0, 12);
  const ranked = rows.filter((r) => r.status === 'published' || r.views || r.orders).sort((a, b) => b.views - a.views);
  const best = Math.max(1, ...ranked.map((r) => r.views));
  const quiet = ranked.filter((r) => r.status === 'published' && !r.views);
  return (
    <div className={s.stats}>
      <section className={s.statsMain}>
        <div className={s.tools}><div className={s.seg}>{[7, 30, 90].map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{n} days</button>)}</div>
          <button type="button" className={`${s.quiet} ${s.push}`} onClick={() => download('market-hall-views.csv', csv([['Day', 'Views', 'Orders'], ...sum.series.map((d) => [d.date, d.views, d.orders])]), 'text/csv')}>Save as spreadsheet</button></div>
        <dl className={s.figures}>
          {([['Views', sum.views, sum.before.views], ['Visits', sum.visits, sum.before.visits], ['Orders', sum.orderCount, sum.before.orderCount]] as const).map(([l, n, was]) => <div key={l}><dt>{l}</dt><dd>{n}</dd><dd className={s.hint}>{against(n, was, days)}</dd></div>)}
        </dl>
        <Chart key={days} series={sum.series} />
        <p className={s.hint}>A visit is one person in one day. Your own looks are not counted. Days run on UTC.</p>
      </section>
      <aside className={s.statsSide}>
        <section><h2>Your listings</h2>{ranked.length ? <ul className={s.ranks}>{ranked.map((r) => <li key={r.listingId}><button type="button" onClick={() => goTo('listings', r.listingId)}><span>{r.title}</span><span>{plural(r.views, 'view')}{r.orders ? `, ${plural(r.orders, 'order')}` : ''}</span><i style={{ width: `${(r.views / best) * 100}%` }} /></button></li>)}</ul> : <p className={s.hint}>Publish a listing and its views are counted here.</p>}
          {quiet.length > 0 && ranked.length > quiet.length && <p>{quiet.length === 1 ? `Nobody has opened ${quiet[0].title}` : `Nobody has opened ${quiet.length} of your listings`} in {days} days. A clearer first photo or name is the usual fix.</p>}</section>
        <section><h2>Searches that found you</h2>{searches.length ? <ul className={s.lines}>{searches.map(([w, x]) => <li key={w}><span>{w}</span><span className={s.hint}>shown {plural(x.n, 'time')}, opened {x.opened}</span></li>)}</ul> : <p className={s.hint}>When a shopper’s search shows one of your listings, the words appear here. They are the best words to add to a listing.</p>}</section>
      </aside>
    </div>
  );
}
