'use client';

/** The papers for each home, kept private. */
import { useRef, useState } from 'react';
import { FILE_TYPES, keepFile } from '@/lib/keep-file';
import { Card, day, Field, HomePick, many, nameOf, Remove, run, type Paper, type RoomProps } from './kit';
import css from './window.module.css';

const KINDS: Record<string, string> = { survey: 'Survey or inspection', floor_plan: 'Floor plan', energy_certificate: 'Energy certificate', ownership_record: 'Deed or title', proof_of_funds: 'Proof of funds', id: 'ID', photo: 'Photo', other: 'Something else' };
const href = (d: Paper) => (d.file ? `/api/media/${encodeURIComponent(d.file.mediaId)}/stream` : d.url || null);
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

export default function DocumentsRoom({ w, act, busy, go, open }: RoomProps) {
  const [pick, setPick] = useState(open || '');
  const [kind, setKind] = useState('survey');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const home = w.places.find((h) => h.id === pick) || w.places[0];
  if (!home) return <Card title="Papers"><p className={css.hint}>Add a home first. <button type="button" className={css.link} onClick={() => go('listings')}>Go to your homes</button></p></Card>;
  const add = (more: Record<string, unknown>) => run('document-record', { listingId: home.id, kind, ...more });
  const upload = (list: FileList | null) => {
    const all = [...(list || [])];
    if (all.length) void act(async () => { for (const f of all) { const name = (all.length === 1 && title.trim()) || f.name.replace(/\.[^.]+$/, '').slice(0, 120) || KINDS[kind]; await keepFile(f, name, (mediaId) => add({ title: name, mediaId }), 'real estate'); } setTitle(''); return `${many(all.length, 'file')} kept for ${nameOf(home)}. Only you can open ${all.length === 1 ? 'it' : 'them'}.`; });
    if (file.current) file.current.value = '';
  };
  const groups = w.places.map((h) => [h, w.documents.filter((d) => d.listingId === h.id)] as const).sort((a, b) => b[1].length - a[1].length);
  return (
    <div className={css.cols}>
      <div className={css.stack}>
        {groups.filter(([, docs]) => docs.length).map(([h, docs]) => (
          <Card key={h.id} title={nameOf(h)} aside={<button type="button" className={css.link} onClick={() => go('listings', h.id)}>See the home</button>}>
            <ul className={css.list}>{docs.map((d) => { const to = href(d); return <li key={d.id}><div>{to ? <a className={css.name} href={to} target="_blank" rel="noopener noreferrer">{d.title}</a> : <b>{d.title}</b>}<small>{[KINDS[d.kind] || 'Something else', d.file?.size && size(d.file.size), !d.file && d.url && 'Link', !to && 'Written down only, no file', day(d.recordedAt)].filter(Boolean).join(', ')}</small></div><Remove what={d.title} busy={busy} onYes={() => void act(async () => { await run('document-delete', { id: d.id }); return `${d.title} removed.`; })} /></li>; })}</ul>
          </Card>
        ))}
        {groups.some(([, docs]) => !docs.length) && <Card title="Nothing kept yet"><ul className={css.list}>{groups.filter(([, docs]) => !docs.length).map(([h]) => <li key={h.id}><div><b>{nameOf(h)}</b><small>{h.address !== nameOf(h) ? h.address : h.area}</small></div><button type="button" className={css.btn} aria-label={`Add a paper for ${nameOf(h)}`} aria-pressed={home.id === h.id} onClick={() => setPick(h.id)}>Add a paper</button></li>)}</ul></Card>}
      </div>
      <Card title={`Add a paper for ${nameOf(home)}`}>
        <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { await add({ title, url }); setTitle(''); setUrl(''); return `${title} kept for ${nameOf(home)}.`; }); }}>
          <HomePick homes={w.places} value={home.id} onChange={setPick} />
          <Field label="What it is"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([k, word]) => <option key={k} value={k}>{word}</option>)}</select></Field>
          <Field label="Name"><input maxLength={120} placeholder="The file's own name is used if blank" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <button type="button" className={css.main} disabled={busy} onClick={() => file.current?.click()}>{busy ? 'Keeping it…' : 'Choose a PDF or photo'}</button>
          <input ref={file} type="file" hidden multiple accept={FILE_TYPES.join(',')} aria-label="Choose files" onChange={(e) => upload(e.target.files)} />
          <Field label="Or a link to it"><input type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
          {url && <button type="submit" className={css.btn} disabled={busy || !title.trim()}>Keep the link</button>}
          <p className={css.note}>Files go to your private storage. Concord has not checked what they say.</p>
        </form>
      </Card>
    </div>
  );
}
