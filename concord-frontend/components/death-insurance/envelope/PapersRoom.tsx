'use client';

import { useState } from 'react';
import { FILE_TYPES, keepFile } from '@/lib/keep-file';
import { Field, PaperLine, Panel, run, Sure, type Data, type Paper, type RoomProps } from './kit';
import css from './envelope.module.css';

/** What people usually have to hunt for. Pressing one lists it. */
const USUAL = ['Will', 'Life insurance policy', 'Birth certificate', 'Marriage certificate', 'House deed or lease', 'Bank accounts', 'Pension', 'Car papers', 'Where the passwords are', 'Funeral wishes', 'Pet care'];

function PaperForm({ d, act, busy, done }: { d?: Paper; done?: () => void } & Pick<RoomProps, 'act' | 'busy'>) {
  const [f, setF] = useState({ title: d?.title || '', where: d?.where || '', url: d?.url || '' }), [file, setFile] = useState<File | null>(null);
  const put = (k: keyof typeof f) => (ev: { target: { value: string } }) => setF({ ...f, [k]: ev.target.value });
  const save = async () => {
    const send = (mediaId?: string) => run(d ? 'document-update' : 'document-add', { ...(d ? { id: d.id } : {}), ...f, ...(mediaId ? { mediaId } : {}) });
    if (!file) return send();
    let out: Data | null = null; await keepFile(file, f.title, async (id) => { out = await send(id); }, 'envelope'); return out as unknown as Data;
  };
  return (
    <form className={css.form} aria-label={d ? `Change ${d.title}` : 'List a paper'} onSubmit={async (ev) => { ev.preventDefault(); if (await act(save, d ? `“${f.title}” is up to date.` : `“${f.title}” is on your list.`)) { if (d) done?.(); else { setF({ title: '', where: '', url: '' }); setFile(null); } } }}>
      <Field label="What it is" wide><input value={f.title} maxLength={120} required onChange={put('title')} /></Field>
      <Field label="Where it is kept" hint="which drawer, which lawyer" wide><input value={f.where} maxLength={300} onChange={put('where')} /></Field>
      <Field label="Web address" hint="optional" wide><input value={f.url} maxLength={500} inputMode="url" onChange={put('url')} /></Field>
      <span className={css.row}>
        <label className={css.btn}>{file ? 'Choose another file' : d?.file ? 'Replace the file' : 'Add a copy'}<input className={css.sr} type="file" accept={FILE_TYPES.join(',')} onChange={(ev) => { setFile(ev.target.files?.[0] || null); ev.target.value = ''; }} /></label>
        <small>{file ? file.name : 'PDF or photo, private to you until the envelope opens'}</small>
      </span>
      <span className={css.row}><button type="submit" className={css.main} disabled={busy || !f.title.trim()}>{d ? 'Save' : 'Add to the list'}</button>{d && <button type="button" className={css.link} onClick={done}>Never mind</button>}</span>
    </form>
  );
}

export default function PapersRoom({ w, act, busy }: RoomProps) {
  const e = w.envelope, [at, setAt] = useState<string | null>(null);
  const have = e.documents.map((d) => d.title.toLowerCase()), usual = USUAL.filter((t) => !have.includes(t.toLowerCase())), got = e.documents.filter((d) => d.gathered).length;
  const bringIn = () => act(async () => { const r = await run<Data & { added: number; found: number }>('bring-in'); if (!r.added) throw new Error(r.found ? 'Everything from Insurance and Inheritance is already here.' : 'You have no policies in Insurance and no will in Inheritance yet.'); return r; }, 'Your policies and will are on the list.');
  return (
    <div className={css.split}>
      <Panel title="Documents" aside={e.documents.length ? <span>{got} of {e.documents.length} gathered</span> : undefined} note="What people will have to find, and where it is. Tick each one when you have put your hand on it.">
        {!e.documents.length && <p className={css.none}>Most families lose weeks looking for three things: the will, the insurance and the bank accounts. Start there.</p>}
        <ul className={css.lines}>{[...e.documents].sort((a, b) => Number(a.gathered) - Number(b.gathered)).map((d) => <li key={d.id}>{at === d.id ? <PaperForm d={d} act={act} busy={busy} done={() => setAt(null)} /> : <>
          <PaperLine d={d}>{!d.where && !d.file && !d.url && <span data-missing>Say where it is kept</span>}</PaperLine>
          <label className={css.tick}><input type="checkbox" checked={d.gathered} disabled={busy} aria-label={`Gathered: ${d.title}`} onChange={(ev) => act(() => run('document-update', { id: d.id, gathered: ev.target.checked }))} />Gathered</label>
          <span className={css.row}><button type="button" className={css.link} aria-label={`Change ${d.title}`} onClick={() => setAt(d.id)}>Change</button><Sure label="Remove" yes={d.file ? 'Remove it and its file' : 'Remove it'} busy={busy} onYes={() => act(() => run('document-remove', { id: d.id }), `“${d.title}” is off your list.`)} /></span>
        </>}</li>)}</ul>
      </Panel>
      <div className={css.stack}>
        <Panel title="List a paper">
          {usual.length > 0 && <div className={css.usual} role="group" aria-label="Often needed">{usual.map((t) => <button key={t} type="button" disabled={busy} onClick={() => act(() => run('document-add', { title: t }), `“${t}” is on your list.`)}>{t}</button>)}</div>}
          <PaperForm act={act} busy={busy} />
        </Panel>
        <Panel title="From your other apps" note="Lists each policy you keep in Insurance and the current will you wrote in Inheritance. Doing it again adds only what is new."><button type="button" className={css.btn} disabled={busy} onClick={bringIn}>Bring them in</button></Panel>
      </div>
    </div>
  );
}
