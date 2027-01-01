'use client';

/** One home, taken out of the window: photos, price, what it costs a month, viewings, notes and papers. */
import { useRef, useState } from 'react';
import { ExternalLink, ImagePlus } from 'lucide-react';
import { WorkThread } from '@/components/threads/WorkThread';
import { keepFile } from '@/lib/keep-file';
import Costs from './Costs';
import HomeForm from './HomeForm';
import { clock, day, facts, Front, kindName, many, nameOf, Remove, run, Thumb, today, Verdicts, type Home, type RoomProps } from './kit';
import css from './window.module.css';

export default function HomeSheet({ home, w, money, act, busy, go, reload, back }: RoomProps & { home: Home; reload: () => Promise<void>; back: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const viewing = w.viewings.find((v) => v.listingId === home.id && v.status !== 'cancelled' && v.date >= today());
  const papers = w.documents.filter((d) => d.listingId === home.id).length;
  const photo = home.photos.find((p) => p.id === shown);
  const upload = (files: FileList | null) => {
    const all = [...(files || [])];
    if (all.length) void act(async () => { for (const f of all) await keepFile(f, f.name.replace(/\.[^.]+$/, '') || 'Photo', (mediaId) => run('place-photo-add', { id: home.id, mediaId }), 'real estate'); return `${many(all.length, 'photo')} added. Only you can see ${all.length === 1 ? 'it' : 'them'}.`; });
    if (pick.current) pick.current.value = '';
  };
  const change = (more: Record<string, unknown>, said: string) => void act(async () => { await run('place-photo-change', { id: home.id, photoId: photo?.id, ...more }); setShown(null); return said; });
  if (editing) return <section className={css.card} aria-label={`Change ${nameOf(home)}`}><header><h2>Change {nameOf(home)}</h2></header><HomeForm home={home} act={act} busy={busy} done={() => setEditing(false)} close={() => setEditing(false)} /></section>;
  const lines: [string, string][] = [['Type', kindName(home.kind)], ['Built', home.yearBuilt ? String(home.yearBuilt) : ''], ['Lot', home.lotSqft ? `${home.lotSqft.toLocaleString()} sq ft` : ''], ['Price per sq ft', home.pricePerSqft ? money(home.pricePerSqft) : ''], ['Property tax', home.yearlyTax != null ? `${money(home.yearlyTax)} a year` : ''], ['Building fees', home.monthlyFees != null ? (home.monthlyFees ? `${money(home.monthlyFees)} a month` : 'None') : ''], ['From', home.sourceType === 'imported' ? `${home.sourceName}, ${day(home.sourceDate)}` : '']];
  return (
    <article className={`${css.card} ${css.sheet}`} aria-label={nameOf(home)}>
      <WorkThread on={`realestate.home:${home.id}`} within="realestate" stamp={`${home.verdict}${home.notes.length}`} />
      <button type="button" className={css.back} onClick={back}>All homes</button>
      <div className={css.gallery}>
        <Front home={photo ? { ...home, photoUrl: photo.url } : home} big />
        <div className={css.strip}>
          {home.photos.length > 1 && home.photos.map((p, i) => <button key={p.id} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={(photo?.url || home.photoUrl) === p.url} onClick={() => setShown(p.id)}><Thumb src={p.url} /></button>)}
          <button type="button" className={css.btn} disabled={busy} onClick={() => pick.current?.click()}><ImagePlus size={16} aria-hidden />Add photos</button>
          <input ref={pick} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif" aria-label="Choose photos" onChange={(e) => upload(e.target.files)} />
        </div>
        {photo && <div className={css.row}>{photo.url !== home.photoUrl && <button type="button" className={css.link} disabled={busy} onClick={() => change({}, 'That photo is now in the window.')}>Use in the window</button>}<Remove what="this photo" busy={busy} onYes={() => change({ remove: true }, 'Photo removed.')} /></div>}
      </div>
      <div className={css.title}>
        <div>
          <h2>{nameOf(home)}</h2>
          <p>{[home.title && home.address, home.area, home.city !== home.area && home.city, home.region, home.postalCode].filter(Boolean).join(', ')}</p>
        </div>
        <div className={css.price}>
          {home.price ? <b>{money(home.price)}</b> : <button type="button" className={css.link} onClick={() => setEditing(true)}>Add the asking price</button>}
          {home.priceWas && home.price && <small data-way={home.price < home.priceWas.price ? 'down' : 'up'}>{home.price < home.priceWas.price ? 'Down' : 'Up'} {money(Math.abs(home.price - home.priceWas.price))} since {day(home.priceWas.date)}</small>}
        </div>
      </div>
      <div className={css.acts}>
        <Verdicts home={home} act={act} busy={busy} />
        <span className={css.row}>
          {home.listingUrl && <a className={css.btn} href={home.listingUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden />See the listing</a>}
          <button type="button" className={css.btn} onClick={() => setEditing(true)}>Change</button>
          <Remove what={nameOf(home)} label="Delete" busy={busy} also="Its photos, notes, viewings, offers and papers go with it."
            onYes={() => void act(async () => { await run('place-delete', { id: home.id }); back(); return `${nameOf(home)} was deleted.`; })} />
        </span>
      </div>
      {facts(home) && <p className={css.facts}>{facts(home)}</p>}
      {home.stale && <p className={css.warn}>Last checked {day(home.checkedOn)}. Is it still for sale at this price? <button type="button" className={css.link} disabled={busy} onClick={() => void act(async () => { await run('place-record', { id: home.id, markChecked: true }); return 'Marked as checked today.'; })}>Yes, still for sale</button></p>}
      {home.description && <p className={css.about}>{home.description}</p>}
      {lines.some(([, v]) => v) && <dl className={css.lines}>{lines.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <section aria-label="Cost a month"><h3>What it costs a month</h3><Costs home={home} loan={w.loan} money={money} reload={reload} edit={() => setEditing(true)} /></section>
      <section aria-label="Viewing" className={css.split}>
        <div><h3>Viewing</h3><p>{viewing ? `${day(viewing.date, true)}${viewing.time ? ` at ${clock(viewing.time)}` : ''}, ${viewing.status === 'booked' ? 'in your Calendar' : 'not in your Calendar yet'}.` : home.openHouse && home.openHouse.date >= today() ? `Open house ${day(home.openHouse.date, true)}${home.openHouse.startTime ? ` from ${clock(home.openHouse.startTime)}` : ''}.` : 'Nothing planned.'}</p></div>
        <button type="button" className={viewing ? css.btn : css.main} onClick={() => go('viewings', home.id)}>{viewing ? 'See viewings' : 'Plan a viewing'}</button>
      </section>
      <section aria-label="Papers" className={css.split}>
        <div><h3>Papers</h3><p>{papers ? `${many(papers, 'paper')} kept.` : 'None kept yet.'}</p></div>
        <button type="button" className={css.btn} onClick={() => go('documents', home.id)}>{papers ? 'See papers' : 'Add a paper'}</button>
      </section>
      <section aria-label="Notes">
        <h3>Notes</h3>
        {home.notes.length > 0 && <ul className={css.notes}>{home.notes.map((n) => <li key={n.id}><span>{n.text}<small>{day(n.on)}</small></span><Remove what="this note" busy={busy} onYes={() => void act(async () => { await run('notes-delete', { id: n.id }); return 'Note removed.'; })} /></li>)}</ul>}
        <form className={css.row} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('notes-save', { listingId: home.id, text: note }); setNote(''); }); }}><input aria-label="New note" placeholder="Damp in the back bedroom?" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /><button type="submit" className={css.btn} disabled={busy || !note.trim()}>Add note</button></form>
      </section>
      <footer><Remove what={nameOf(home)} label="Take out" also="Its photos, viewings, papers, notes and offer drafts go too." busy={busy} onYes={() => { back(); void act(async () => { await run('place-delete', { id: home.id }); return `${nameOf(home)} is gone from your window.`; }); }} /></footer>
    </article>
  );
}
