'use client';

/** The page a host designs and a guest replies on. The preview and the published page are both this. */
import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';
import Art from './Art';
import { clock, day, type Page } from './kit';
import css from './guest.module.css';

const MapView = dynamic(() => import('@/components/common/MapView'), { ssr: false });
const dayLine = (e: Page['event']) => [e.day && day(e.day, { weekday: 'long', month: 'long', ...(e.day.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) }), e.start && (e.end ? `${clock(e.start)} to ${clock(e.end)}` : `from ${clock(e.start)}`)];

export default function GuestPage({ page: p, photo, children, foot, still }: { page: Page; photo?: string | null; children: ReactNode; foot?: ReactNode; still?: boolean }) {
  const { event: e, design: d } = p, board = d.layout === 'letter-board', [on, at] = dayLine(e), H = still ? 'h3' : 'h1', H2 = still ? 'h4' : 'h2';
  return (
    <article className={css.page} data-theme={d.theme} data-layout={d.layout} data-type={d.type} data-colour={d.colour} data-photo={photo ? '' : undefined}>
      <div className={css.sheet}>
        <div className={css.art}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a host's own upload, already sized by their browser */}
          {photo ? <img src={photo} alt={d.photo?.alt || ''} /> : <Art theme={d.theme} seed={e.name} />}{photo && d.photo?.by && <small>{d.photo.by}</small>}
        </div>
        <header className={css.head}>
          <div className={css.title}>
            {d.line && !board && <p className={css.line}>{d.line}</p>}
            <H>{board ? d.headline.split(/\s+/).map((w, i) => <span key={i}>{w} </span>) : d.headline}</H>
            {d.line && board && <p className={css.line}>{d.line}</p>}
          </div>
          <dl className={css.facts}>
            <div><dt>When</dt><dd>{on || 'Date to come'}{at && <span>{at}</span>}</dd></div>
            <div><dt>Where</dt><dd>{e.venue || 'Place to come'}{e.address && <span>{e.address}</span>}</dd></div>
            {e.host && <div><dt>From</dt><dd>{e.host}</dd></div>}
            {p.coming != null && p.coming > 0 && <div><dt>Coming</dt><dd>{p.coming.toLocaleString()} so far</dd></div>}
          </dl>
        </header>
        <div className={css.body}>
          <div className={css.about}>
            {d.blurb && <p className={css.blurb}>{d.blurb}</p>}
            {p.day.length > 0 && <section><H2>On the day</H2><ol className={css.day}>{p.day.map((x, i) => <li key={i}><time>{clock(x.time)}</time><span>{x.title}{x.where && <small>{x.where}</small>}</span></li>)}</ol></section>}
            {e.place && <section><H2>Getting there</H2><div className={css.map}>{still ? <p>The map of {e.venue || 'the place'} goes here.</p> : <MapView center={[e.place.lat, e.place.lng]} zoom={14} markers={[{ lat: e.place.lat, lng: e.place.lng, label: e.venue || e.name }]} accent="#167f7c" className="h-full w-full" />}</div>
              {!still && <a href={`https://www.openstreetmap.org/directions?to=${e.place.lat},${e.place.lng}`} target="_blank" rel="noreferrer">Directions</a>}</section>}
            {d.access && <section><H2>Access</H2><p>{d.access}</p></section>}
          </div>
          <div className={css.reply}>{children}</div>
        </div>
        {foot && <footer className={css.foot}>{foot}</footer>}
      </div>
    </article>
  );
}
