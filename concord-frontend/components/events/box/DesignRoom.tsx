'use client';

import { useEffect, useRef, useState } from 'react';
import GuestPage from './GuestPage';
import { ReplyCard } from './ReplyCard';
import Art from './Art';
import { Card, Copy, Field, Remove, run, whole, type Design, type Layout, type RoomProps, type Theme } from './kit';
import css from './box.module.css';
import guest from './guest.module.css';

const THEMES: [Theme, string][] = [['garden', 'Garden'], ['confetti', 'Confetti'], ['poster', 'Gig poster'], ['marquee', 'Marquee'], ['clean', 'Clean'], ['awning', 'Awning'], ['plain', 'Letterpress']];
const LAYOUTS: [Layout, string][] = [['photo-top', 'Picture on top'], ['split', 'Side by side'], ['ticket-stub', 'Ticket'], ['letter-board', 'Letter board']];
const TYPES = [['theme', 'As the look has it'], ['classic', 'Bookish'], ['modern', 'Plain and modern'], ['stage', 'Stage lights'], ['typed', 'Typed']];
const COLOURS = [['theme', 'The look’s own'], ['aqua', 'Aqua'], ['ink', 'Ink'], ['berry', 'Berry'], ['moss', 'Moss'], ['sky', 'Sky'], ['rust', 'Rust'], ['plum', 'Plum']];
const ASKS: ['showMap' | 'showDay' | 'showCount' | 'askAccess' | 'maybe', string][] = [['showMap', 'A map of the place'], ['showDay', 'The run of show, without the backstage rows'], ['showCount', 'How many are coming so far'], ['askAccess', 'Ask about access and allergies'], ['maybe', 'Let people say maybe']];

/** Makes a picture small enough to send, on the person's own device. */
export async function shrink(file: File): Promise<string> {
  const pic = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('That picture could not be opened. Try a JPEG or PNG.'); });
  for (const [edge, q] of [[1800, 0.82], [1500, 0.76], [1200, 0.7], [900, 0.62]]) { const s = Math.min(1, edge / Math.max(pic.width, pic.height)), c = document.createElement('canvas'); c.width = Math.round(pic.width * s); c.height = Math.round(pic.height * s); c.getContext('2d')!.drawImage(pic, 0, 0, c.width, c.height); const out = c.toDataURL('image/jpeg', q); if (out.length < 410_000) return out; }
  throw new Error('That picture is too big. Try a smaller one.');
}
export default function DesignRoom({ b, act, busy, go, sample, say }: RoomProps) {
  const { event: e } = b, [d, setD] = useState<Design>(b.design), [photo, setPhoto] = useState<{ id: string; data: string } | null>(null), [phone, setPhone] = useState(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined), waiting = useRef<Partial<Design> | null>(null), latest = useRef(act);
  useEffect(() => { latest.current = act; }, [act]);
  const photoId = b.design.photo?.id;
  useEffect(() => { if (!photoId || sample || photo?.id === photoId) return; let on = true; run<{ data: string | null }>('box-photo', { eventId: e.id, id: photoId }).then((r) => { if (on && r.data) setPhoto({ id: photoId, data: r.data }); }, () => {}); return () => { on = false; }; }, [photoId, sample, e.id, photo?.id]);
  /** Shows a change at once and saves it a moment later, so typing isn't a string of saves. */
  const flush = async (): Promise<boolean> => { clearTimeout(timer.current); const w = waiting.current; if (!w) return true; waiting.current = null; const r = await latest.current('box-design-save', { eventId: e.id, ...w }); if (!r) waiting.current = { ...w, ...(waiting.current || {}) }; return !!r; };
  const flushed = useRef(flush); useEffect(() => { flushed.current = flush; });
  useEffect(() => () => { void flushed.current(); }, []);
  const set = (more: Partial<Design>) => { setD((x) => ({ ...x, ...more })); waiting.current = { ...waiting.current, ...more }; clearTimeout(timer.current); timer.current = setTimeout(() => void flushed.current(), 700); };
  const publish = async () => { if (!(await flush())) return; const r = await act('box-publish', { eventId: e.id }); if (r?.first) go('lobby', 'lit'); };
  const take = async (f?: File) => { if (!f) return; try { const data = await shrink(f), r = await act('box-photo-save', { eventId: e.id, data }); if (r) { const p = r.photo as Design['photo']; setPhoto({ id: p!.id, data }); setD((x) => ({ ...x, photo: p })); } } catch (x) { say((x as Error).message, true); } };
  // The server's own copy of the page, with what is still being typed laid over it.
  const shown = { ...b.preview, design: { ...b.preview.design, theme: d.theme, layout: d.layout, type: d.type, colour: d.colour, headline: d.headline || e.name, line: d.line, blurb: d.blurb, access: d.access || null }, ask: { ...b.preview.ask, plusOnes: d.plusOnes, meals: d.meals, access: d.askAccess, questions: d.questions, maybe: d.maybe } };
  const pic = photo && photo.id === photoId ? photo.data : null, dirty = !b.published || b.changed;
  const text = (k: 'headline' | 'line' | 'blurb' | 'access', label: string, max: number, rows = 0) => <Field label={label} wide>{rows ? <textarea rows={rows} maxLength={max} value={d[k]} onChange={(x) => set({ [k]: x.target.value })} /> : <input maxLength={max} value={d[k]} placeholder={k === 'headline' ? e.name : undefined} onChange={(x) => set({ [k]: x.target.value })} />}</Field>;
  return (
    <div className={css.design}>
      <div className={css.col}>
        <Card title="The look">
          <div className={css.themes} role="group" aria-label="Look">{THEMES.map(([k, t]) => <button key={k} type="button" aria-pressed={d.theme === k} onClick={() => set({ theme: k })}><span className={guest.swatch} data-theme={k} aria-hidden="true"><Art theme={k} seed={e.name} /><i>{(d.headline || e.name).split(/\s+/).slice(0, 3).join(' ')}</i></span>{t}</button>)}</div>
          <div className={css.layouts} role="group" aria-label="Layout">{LAYOUTS.map(([k, t]) => <button key={k} type="button" aria-pressed={d.layout === k} data-layout={k} onClick={() => set({ layout: k })}><i aria-hidden="true"><b /><b /></i>{t}</button>)}</div>
          <Field label="Lettering" wide><select value={d.type} onChange={(x) => set({ type: x.target.value })}>{TYPES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
          <div className={css.colours} role="group" aria-label="Colour">{COLOURS.map(([k, t]) => <button key={k} type="button" aria-label={t} title={t} aria-pressed={d.colour === k} data-colour={k} onClick={() => set({ colour: k })}>{k === 'theme' ? 'Own' : ''}</button>)}</div>
          {!sample && <div className={css.row}><label className={css.quiet}>{d.photo ? 'Change the picture' : 'Add a picture'}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={(x) => { void take(x.target.files?.[0]); x.target.value = ''; }} /></label>{d.photo && <Remove what="the picture" label="Take it off" busy={busy} onYes={() => void act('box-photo-save', { eventId: e.id, remove: true }).then((r) => { if (r) { setPhoto(null); setD((x) => ({ ...x, photo: null })); } })} />}</div>}
        </Card>
        <Card title="The words"><div className={css.slip}>{text('headline', 'Headline', 120)}{text('line', 'A line with it', 120)}{text('blurb', 'What it is, in your words', 1200, 4)}{text('access', 'Access: steps, parking, hearing loop', 600, 2)}</div></Card>
        <Card title="What it shows and asks">
          <ul className={css.toggles}>{ASKS.map(([k, t]) => <li key={k}><label className={css.tick}><input type="checkbox" role="switch" checked={d[k]} onChange={(x) => set({ [k]: x.target.checked })} />{t}</label></li>)}</ul>
          <Field label="Guests each person can bring" wide><select value={d.plusOnes} onChange={(x) => set({ plusOnes: Number(x.target.value) })}>{Array.from({ length: 11 }, (_, i) => <option key={i} value={i}>{i || 'Nobody else'}</option>)}</select></Field>
          <Field label="Meals to choose from, one to a line" wide><Lines value={d.meals} onChange={(meals) => set({ meals })} /></Field>
          <Field label="Your own questions, one to a line, five at most" wide><Lines value={d.questions.map((q) => q.text)} onChange={(all) => set({ questions: all.slice(0, 5).map((t, i) => ({ id: d.questions[i]?.id || `new${i}`, text: t })) })} /></Field>
        </Card>
      </div>
      <div className={css.preview}>
        <div className={css.bar}>
          <p>{b.published ? (b.changed ? <><b>Guests still see the old page.</b> Publish to change it.</> : <><b>Guests see this.</b> Nothing waiting to go up.</>) : <><b>Only you can see this.</b> Nothing is up yet.</>}</p>
          <div className={css.row}><button type="button" className={`${css.quiet} ${css['which-one']}`} aria-pressed={phone} onClick={() => setPhone(!phone)}>{phone ? 'See it on a computer' : 'See it on a phone'}</button>
            {b.published && !sample && e.page && <Copy text={whole(e.page)} />}{b.published && !sample && <Remove what="the page" label="Take it down" busy={busy} onYes={() => void act('box-publish', { eventId: e.id, off: true })} />}
            <button type="button" className={css.go} disabled={busy || (!dirty && !waiting.current)} onClick={() => void publish()}>{b.published ? 'Publish the changes' : 'Publish the page'}</button></div>
        </div>
        <div className={css.frames} data-show={phone ? 'phone' : 'page'}>{[false, true].map((small) => <div key={String(small)} className={css.frame} data-phone={small || undefined} role="group" aria-label={small ? 'What guests see on a phone' : 'What guests see'} tabIndex={0}><GuestPage page={shown} photo={pic} still><ReplyCard key={`${d.meals.join()}${d.plusOnes}`} page={shown} preview /></GuestPage></div>)}</div>
      </div>
    </div>
  );
}
/** A list kept as lines. What is typed stays as typed; only finished lines are passed on. */
function Lines({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join('\n'));
  return <textarea rows={3} value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean)); }} />;
}
