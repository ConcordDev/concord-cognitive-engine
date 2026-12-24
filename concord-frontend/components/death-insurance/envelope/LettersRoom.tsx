'use client';

import { useState } from 'react';
import { day, Field, list, Panel, run, Sheet, Sure, type Data, type Letter, type RoomProps } from './kit';
import Sealing from './Sealing';
import css from './envelope.module.css';

interface Open { id: string; title: string; text: string; at: string }

export default function LettersRoom({ w, act, busy, go }: RoomProps) {
  const e = w.envelope, [open, setOpen] = useState<Open | null>(null), [f, setF] = useState<{ id?: string; title: string; text: string; to: string[] } | null>(null);
  const [sealed, setSealed] = useState<string | null>(null), just = e.letters.find((l) => l.id === sealed);
  const names = (l: Letter) => l.to.map((id) => e.people.find((p) => p.id === id)?.name).filter((n): n is string => Boolean(n));
  const blank = { title: '', text: '', to: [] as string[] };
  const read = (l: Letter, then: (o: Open) => void, version?: number) => act(async () => { const r = await run<Data & { letter: Open }>('letter-open', { id: l.id, ...(version ? { version } : {}) }); setSealed(null); then(r.letter); return r; });
  const writing = f || (!e.letters.length && w.lettersReady ? blank : null);
  const start = () => { setOpen(null); setSealed(null); setF(blank); };
  return (
    <div className={css.split} data-write={writing || open || just ? true : undefined}>
      <Panel title="Wishes" aside={w.lettersReady && !writing ? <button type="button" className={css.main} onClick={start}>Write a letter</button> : undefined} note="Letters are locked before they are stored. Nobody else can read one until the envelope opens, and then only the people it is for. A letter is not a will.">
        {!w.lettersReady && <p className={css.none}>Letters are not switched on yet. Everything else in your envelope works.</p>}
        {w.lettersReady && !e.letters.length && <p className={css.none}>Say what you would want them to know: a thank you, a story, who should have the piano.</p>}
        <ul className={css.lines}>{e.letters.map((l) => <li key={l.id} data-on={open?.id === l.id || f?.id === l.id || undefined}>
          <div className={css.about}><strong>{l.title}</strong><span data-missing={!l.to.length || undefined}>{l.to.length ? `For ${list(names(l))}` : 'Nobody chosen yet'}</span><span>Sealed {day(l.sealedAt)}</span></div>
          <span className={css.row}><button type="button" className={css.btn} disabled={busy} aria-label={`Read ${l.title}`} onClick={() => read(l, (o) => { setF(null); setOpen(o); })}>Read</button><button type="button" className={css.link} disabled={busy} aria-label={`Change ${l.title}`} onClick={() => read(l, (o) => { setOpen(null); setF({ id: l.id, title: l.title, text: o.text, to: l.to }); })}>Change</button><Sure label="Throw away" yes="Throw it away for good" busy={busy} onYes={() => { setOpen(null); setF(null); act(() => run('letter-delete', { id: l.id }), `“${l.title}” is gone.`); }} /></span>
        </li>)}</ul>
      </Panel>
      {open && <Sheet title={open.title} words={open.text} onClose={() => setOpen(null)}>
        {(e.letters.find((l) => l.id === open.id)?.versions || 0) > 1 && <p className={css.versions}>Earlier versions: {Array.from({ length: e.letters.find((l) => l.id === open.id)!.versions - 1 }, (_, i) => <button key={i} type="button" className={css.link} disabled={busy} onClick={() => read(e.letters.find((l) => l.id === open.id)!, setOpen, i + 1)}>{i + 1}</button>)}<button type="button" className={css.link} disabled={busy} onClick={() => read(e.letters.find((l) => l.id === open.id)!, setOpen)}>Latest</button></p>}
      </Sheet>}
      {just && !open && !writing && <Sealing key={`${just.id}${just.sealedAt}`} title={just.title} to={list(names(just))} onAgain={start} />}
      {writing && !open && (
        <form className={`${css.sheet} ${css.form}`} aria-label="Letter" onSubmit={async (ev) => { ev.preventDefault(); if (await act(async () => { const r = await run<Data & { letterId: string }>('letter-save', { ...writing }); setSealed(r.letterId); return r; }, `“${writing.title}” is sealed.`)) setF(null); }}>
          <Field label="Name this letter" wide><input value={writing.title} maxLength={120} required placeholder="For Rosa" onChange={(ev) => setF({ ...writing, title: ev.target.value })} /></Field>
          <fieldset className={css.to}><legend>Who it is for</legend>{e.people.length ? e.people.map((p) => <label key={p.id}><input type="checkbox" checked={writing.to.includes(p.id)} onChange={(ev) => setF({ ...writing, to: ev.target.checked ? [...writing.to, p.id] : writing.to.filter((x) => x !== p.id) })} />{p.name}</label>) : <button type="button" className={css.link} onClick={() => go('people')}>Add the people first</button>}</fieldset>
          <Field label="Your words" wide><textarea rows={12} value={writing.text} maxLength={20000} required onChange={(ev) => setF({ ...writing, text: ev.target.value })} /></Field>
          <span className={css.row}><button type="submit" className={css.main} disabled={busy || !writing.title.trim() || !writing.text.trim()}>Seal it</button>{f && <button type="button" className={css.link} onClick={() => setF(null)}>Never mind</button>}</span>
        </form>
      )}
    </div>
  );
}
