'use client';

import { useState } from 'react';
import EventForm from './EventForm';
import Marquee from './Marquee';
import { Card, Copy, day, Field, Fold, many, plusDays, Remove, Slip, when, whole, type RoomProps } from './kit';
import { Now } from './ShowRoom';
import css from './box.module.css';

export default function LobbyRoom({ b, act, busy, go, open, sample }: RoomProps) {
  const { event: e, counts: c, next } = b, [edit, setEdit] = useState(open === 'edit'), others = b.events.filter((x) => x.id !== e.id), lit = b.published && e.state !== 'off', setting = open === 'lit';
  const steps = !b.published && !c.parties;
  return (
    <div className={css.col}>
      <Marquee lit={lit} setting={setting} top={e.state === 'off' ? 'Called off' : when(e)} name={b.published ? b.design.headline || e.name : e.name} under={[e.venue, lit && c.left === 0 && 'Full house'].filter(Boolean).join(' · ')} />
      <div className={css.window}>
        <dl>
          <div><dt>Coming</dt><dd>{c.coming}</dd>{(c.maybe > 0 || c.queue > 0) && <small>{[c.maybe && `${c.maybe} maybe`, c.queue && `${c.queue} waiting`].filter(Boolean).join(', ')}</small>}</div>
          <div><dt>{c.left == null ? 'Places' : 'Places left'}</dt><dd>{c.left ?? 'Open'}</dd>{c.places != null && <small>of {c.places}</small>}</div>
          <div><dt>Not answered</dt><dd>{c.unanswered}</dd></div>
          <div><dt>In</dt><dd>{c.arrived}</dd></div>
        </dl>
        <div className={css.next}><p><b>{next.text}</b>{next.why && <small>{next.why}</small>}</p>{next.room && <button type="button" className={css.go} onClick={() => go(next.room!, next.open)}>{next.open === 'edit' ? 'Fill it in' : next.open === 'copy' ? 'Set up the next one' : next.room === 'page' ? 'Design it' : next.room === 'door' ? 'Open the door' : 'Show me'}</button>}</div>
      </div>
      <div className={css.three}>
        <Card title="The event" aside={<button type="button" className={css.link} aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? 'Close' : 'Change it'}</button>}>
          {edit ? <EventForm b={b} sample={sample} busy={busy} onSave={async (f) => { if (await act('box-event-save', { eventId: e.id, ...f })) setEdit(false); }} /> : <>
            <dl className={css.facts}><div><dt>When</dt><dd>{e.day ? day(e.day, { weekday: 'long' }) : 'No date yet'}{e.start && `, ${when({ day: e.day, start: e.start }).split(', ').pop()}`}</dd></div><div><dt>Where</dt><dd>{[e.venue, e.address].filter(Boolean).join(', ') || 'Not set'}</dd></div>{e.host && <div><dt>From</dt><dd>{e.host}</dd></div>}{e.replyBy && <div><dt>Reply by</dt><dd>{day(e.replyBy)}</dd></div>}</dl>
            {b.published && e.page ? <div className={css.linkbox}><p><b>Your page is up.</b> Anyone with the link can reply, no account needed.</p><div className={css.row}>{!sample && <Copy text={whole(e.page)} label="Copy the link" />}{!sample && <a className={css.quiet} href={e.page} target="_blank" rel="noreferrer">See it as a guest</a>}<button type="button" className={css.quiet} onClick={() => go('page')}>Change the page</button></div></div> : <div className={css.linkbox}><p>The sign lights when your page is up.</p><button type="button" className={css.quiet} onClick={() => go('page')}>Design the page</button></div>}</>}
        </Card>
        {steps ? <Card title="From here to the night"><ol className={css.steps}><li><button type="button" onClick={() => go('page')}><b>Design the page</b>A look, a picture, what you ask people</button></li><li><button type="button" onClick={() => go('guests')}><b>Bring your list</b>Paste names, or choose a spreadsheet</button></li><li><button type="button" onClick={() => go('floor')}><b>Seat them</b>Tables, with every party kept together</button></li><li><button type="button" onClick={() => go('door')}><b>Open the door</b>Any phone scans the tickets</button></li></ol></Card>
          : <Card title="Worth a look"><ul className={css.checks}>{b.checks.slice(0, 6).map((x) => <li key={x.id}><button type="button" onClick={() => (x.open === 'edit' ? setEdit(true) : go(x.room, x.open))}>{x.text}</button></li>)}</ul>{!b.checks.length && <p>Nothing. Everything you’ve put in adds up.</p>}{Object.keys(b.meals).length > 0 && <><h3>Plates</h3><ul className={css.rows}>{Object.entries(b.meals).map(([m, n]) => <li key={m}><span>{m}</span><strong>{n}</strong></li>)}</ul></>}</Card>}
        <Card title="Run of show" aside={<button type="button" className={css.link} onClick={() => go('show')}>Open it</button>}><Now b={b} /></Card>
      </div>
      <Card title={others.length ? 'Your other events' : 'After this one'} className={css.bills}>
        {others.length > 0 && <ul>{others.map((x) => <li key={x.id}><button type="button" data-state={x.state} onClick={() => go('lobby', `event:${x.id}`)}><small>{x.state === 'off' ? 'Called off' : x.state === 'past' ? 'Been and gone' : when(x)}</small><b>{x.name}</b><span>{x.state === 'past' && x.day ? day(x.day, { year: 'numeric' }) : x.venue || b.kinds[x.kind].name}</span><em>{x.places ? `${x.coming} of ${x.places}` : many(x.coming, 'guest')}</em></button></li>)}</ul>}
        <div className={css.row}>
          <Fold title="Use this event again" start={open === 'copy'}>{(close) => <Slip label="Use this event again" onSave={async (f) => { const r = await act('box-event-copy', { eventId: e.id, day: f.get('day'), name: f.get('name') }); if (r) close(); return r; }}><p data-wide>The page, run of show, floor, jobs and suppliers come across. The guest list starts empty.</p><Field label="Day of the next one"><input type="date" name="day" required defaultValue={e.day ? plusDays(e.day, 7) : ''} /></Field><Field label="Its name"><input name="name" maxLength={120} defaultValue={e.name} /></Field><button type="submit" className={css.go} disabled={busy}>Make the next one</button></Slip>}</Fold>
          <button type="button" className={css.link} disabled={busy} onClick={() => void act('box-event-off', { eventId: e.id, off: e.state !== 'off' })}>{e.state === 'off' ? 'Put it back on' : 'Call it off'}</button>
          {!sample && <Remove what={e.name} label="Delete" busy={busy} onYes={() => void act('box-event-delete', { eventId: e.id })} />}
        </div>
      </Card>
    </div>
  );
}
