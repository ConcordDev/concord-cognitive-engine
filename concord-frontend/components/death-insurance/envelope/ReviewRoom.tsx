'use client';

import { useState } from 'react';
import { accepted, day, Field, Panel, run, saveText, Sure, type Data, type RoomProps } from './kit';
import css from './envelope.module.css';

const SAID = { asked: 'Has not answered yet', accepted: 'Said yes', declined: 'Said no' };

export default function ReviewRoom({ w, act, busy }: RoomProps) {
  const e = w.envelope, [f, setF] = useState({ username: '', relationship: '' }), [date, setDate] = useState(e.review || ''), [letters, setLetters] = useState(false);
  const save = () => act(async () => { const r = await run<Data & { filename: string; content: string }>('export', { letters }); saveText(r.filename, r.content); return r; }, 'A copy is in your downloads.');
  return (
    <div className={css.split}>
      <div className={css.stack}>
        <Panel title="Keepers" note="A keeper tells Concord when you have died. Choose someone who would know, and talk to them first. They see nothing inside until it opens.">
          <ul className={css.lines}>{e.keepers.map((k) => <li key={k.id}><div className={css.about}><strong>{k.name}</strong><span>{[k.relationship, SAID[k.status]].filter(Boolean).join(', ')}</span></div><Sure label="Remove" yes={`Remove ${k.name}`} busy={busy} onYes={() => act(() => run('keeper-remove', { id: k.id }), `${k.name} is no longer a keeper.`)} /></li>)}</ul>
          <form className={css.form} aria-label="Ask a keeper" onSubmit={async (ev) => { ev.preventDefault(); if (await act(() => run('keeper-ask', f), 'They have been asked. You will hear when they answer.')) setF({ username: '', relationship: '' }); }}>
            <div className={css.two}><Field label="Their Concord username"><input value={f.username} maxLength={80} required autoCapitalize="none" onChange={(ev) => setF({ ...f, username: ev.target.value })} /></Field><Field label="Who they are to you"><input value={f.relationship} maxLength={60} placeholder="Sister" onChange={(ev) => setF({ ...f, relationship: ev.target.value })} /></Field></div>
            <button type="submit" className={css.main} disabled={busy || !f.username.trim()}>Ask them</button>
          </form>
        </Panel>
        <Panel title="How it opens">
          <div className={css.form}>
            <Field label="How long to wait after they say so"><select value={e.waitDays} disabled={busy} onChange={(ev) => act(() => run('plan-update', { waitDays: Number(ev.target.value) }), 'Saved.')}>{w.waits.map((n) => <option key={n} value={n}>{n} days</option>)}</select></Field>
            {accepted(e).length > 1 && <Field label="Who has to say so"><select value={e.need} disabled={busy} onChange={(ev) => act(() => run('plan-update', { need: ev.target.value }), 'Saved.')}><option value="all">Every keeper</option><option value="one">Any one keeper</option></select></Field>}
            <p className={css.note}>You are told at once, and one press of “I am here” stops it. If your account is used while it waits, it stays sealed until a keeper explains who was using it, and then waits seven more days.</p>
          </div>
        </Panel>
      </div>
      <div className={css.stack}>
        <Panel title="Look it over again" note="People move and papers change. Pick a day and you will be reminded.">
          <form className={css.form} aria-label="Review day" onSubmit={(ev) => { ev.preventDefault(); act(() => run('review-set', { date }), date ? `You will be reminded on ${day(date)}.` : 'The review day is off.'); }}>
            <Field label="Day"><input type="date" value={date} onChange={(ev) => setDate(ev.target.value)} /></Field>
            <span className={css.row}><button type="submit" className={css.main} disabled={busy || date === (e.review || '')}>Save the day</button>{e.review && <button type="button" className={css.link} disabled={busy} onClick={() => act(() => run('review-reminder', { remove: e.inCalendar }), e.inCalendar ? 'It is off your calendar.' : 'It is on your calendar.')}>{e.inCalendar ? 'Take it off Calendar' : 'Put it on Calendar'}</button>}</span>
          </form>
        </Panel>
        <Panel title="Keep a copy" note="A page to print and put with your papers.">
          <div className={css.form}><label className={css.tick}><input type="checkbox" checked={letters} onChange={(ev) => setLetters(ev.target.checked)} />Put the letters in too, unlocked</label><button type="button" className={css.btn} disabled={busy} onClick={save}>Save a copy</button></div>
        </Panel>
        {e.history.length > 0 && <Panel title="What has happened"><ol className={css.events}>{[...e.history].reverse().map((h, i) => <li key={i}><span>{h.name} {h.text}</span><time dateTime={h.at}>{day(h.at)}</time></li>)}</ol></Panel>}
      </div>
    </div>
  );
}
