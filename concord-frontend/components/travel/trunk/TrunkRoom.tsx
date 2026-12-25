'use client';

/** The front of the app: the lid with its labels, what comes next, the days, and who's going. */
import { useState } from 'react';
import Labels from './Labels';
import TripForm from './TripForm';
import { DayStrip, TripMap } from './DaysRoom';
import { Card, Copy, day, download, Field, Fold, many, Remove, run, Slip, type RoomProps } from './kit';
import css from './trunk.module.css';

export default function TrunkRoom(p: RoomProps) {
  const { b, act, busy, go, sample, fresh, say } = p, { trip, checks } = b, t = { tripId: trip.id }, views = b.role === 'viewer', own = b.role === 'owner', [name, setName] = useState('');
  const origin = typeof window === 'undefined' ? '' : window.location.origin, shared = trip.shared && `${origin}/lenses/travel?at=${trip.shared}`, invite = b.invite && `${origin}/lenses/travel?join=${b.invite}`;
  const carry = async (format: string, mime: string) => { const r = sample ? await act('trunk-export', { ...t, format }, 'Saved to your device.') : await run('trunk-export', { ...t, format }).catch((e: Error) => { say(e.message, true); return null; }); if (typeof r?.content === 'string') download(String(r.filename), r.content, mime); };
  const gathered = b.papers.length;
  return (
    <div className={css.col}>
      <Labels b={b} fresh={fresh} onOpen={(id) => go('bookings', id)} onPaste={views ? undefined : () => go('bookings', 'paste')} onAll={() => go('bookings')} />
      <section className={css.next} aria-label="Next"><span>Next</span><p><b>{b.next.text}</b>{b.next.why && <small>{b.next.why}</small>}</p>{b.next.room && <button type="button" className={css.go} onClick={() => go(b.next.room!, b.next.open)}>{b.next.open === 'paste' ? 'Paste it' : 'Open it'}</button>}</section>
      <div className={css.front}>
        <Card title="Day by day" className={css.days} aside={<button type="button" className={css.link} onClick={() => go('days')}>Plan the days</button>}><DayStrip days={b.days} today={b.today} onOpen={(e) => go(e.kind === 'plan' ? 'days' : 'bookings', e.bookingId || e.id)} onDay={() => go('days')} /></Card>
        <TripMap b={b} onOpen={(id) => go(b.bookings.some((x) => x.id === id) ? 'bookings' : 'days', id)} />
      </div>
      <div className={css.three}>
        <Card title={checks.length ? 'Doesn’t add up yet' : 'It all adds up'}>
          {checks.length ? <ul className={css.checks}>{checks.map((c) => <li key={c.id}><button type="button" onClick={() => go(c.room, c.open)}>{c.text}</button></li>)}</ul> : <p className={css.none}>{b.bookings.length ? 'Every night has a bed, every booking has its code and the times fit.' : 'As you add bookings, gaps and clashes show up here.'}</p>}
          <p className={css.row}><button type="button" className={css.link} onClick={() => go('papers')}>{gathered ? many(gathered, 'paper') : 'No papers yet'}</button><button type="button" className={css.link} onClick={() => go('pack')}>{b.pack.total ? `${b.pack.done} of ${b.pack.total} packed` : 'Nothing packed yet'}</button></p>
        </Card>
        <Card title="Who’s going" aside={<span className={css.note}>{many(Math.max(trip.travelers, b.people.length), 'person', 'people')}</span>}>
          <ul className={css.going}>{b.people.map((n) => { const c = b.companions.find((x) => x.name === n); return <li key={n}><b>{n}</b>{c?.role && <span>{c.role}</span>}{c?.joined && <span>Planning too</span>}{c && !views && <Remove what={n} busy={busy} onYes={() => void act('trunk-companion-delete', { ...t, id: c.id })} />}</li>; })}</ul>
          {!views && <Fold title="Add someone"><Slip label="Add someone" onSave={(f) => act('trunk-companion-save', { ...t, name: f.get('name'), role: f.get('role') })}><Field label="Name"><input name="name" required maxLength={80} /></Field><Field label="Who they are"><input name="role" maxLength={40} placeholder="Friend" /></Field><button className={css.go} disabled={busy}>Add them</button></Slip></Fold>}
          {own && !sample && (invite ? <div className={css.linkbox}><p>Whoever opens this link and signs in can plan with you. They see codes and costs, never your papers.</p><div className={css.row}><Copy text={invite} label="Copy the invitation" /><Remove what="the invitation" label="Close it" busy={busy} onYes={() => void act('trunk-invite', { ...t, on: false })} /></div></div>
            : <Fold title="Plan it together"><form className={css.slip} aria-label="Plan it together" onSubmit={(e) => { e.preventDefault(); void act('trunk-invite', { ...t, name }); }}><Field label="Your name, as they’ll see it"><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} /></Field><button className={css.go} disabled={busy}>Make an invitation</button></form></Fold>)}
          {!own && <Remove what={trip.name} label="Leave this trip" busy={busy} onYes={() => void act('trunk-leave', t)} />}
        </Card>
        <Card title="Carry it with you">
          <p>The whole trip in one page, with every code. It opens with no signal and prints well.</p>
          <div className={css.row}><button type="button" className={css.go} disabled={busy} onClick={() => void carry('page', 'text/html')}>Save the page</button><button type="button" className={css.quiet} disabled={busy} onClick={() => void carry('ics', 'text/calendar')}>Calendar file</button></div>
          {own && !sample && (shared ? <div className={css.linkbox}><p>Anyone with this link sees where you’ll be and when. Codes, costs and papers are left out.</p><div className={css.row}><Copy text={shared} /><a className={css.link} href={shared} target="_blank" rel="noreferrer">See it</a><Remove what="sharing" label="Stop sharing" busy={busy} onYes={() => void act('trunk-share', { ...t, on: false })} /></div></div>
            : <button type="button" className={css.quiet} disabled={busy} onClick={() => void act('trunk-share', t)}>Make a link for people at home</button>)}
        </Card>
      </div>
      {!views && <Card title="The trip"><div className={css.row}>
        <Fold title="Change the trip">{(close) => <TripForm trip={trip} sample={sample} busy={busy} onSave={async (f) => { const r = await act('trunk-trip-save', f); if (r) close(); return r; }} />}</Fold>
        {!sample && (trip.calendar ? <Remove what="the trip from your calendar" label="Take the days off my calendar" busy={busy} onYes={() => void act('trunk-calendar', { ...t, remove: true })} /> : <button type="button" className={css.quiet} disabled={busy} onClick={() => void act('trunk-calendar', t)}>Block {day(trip.startDate, {})} to {day(trip.endDate, {})} on my calendar</button>)}
        <button type="button" className={css.quiet} disabled={busy} onClick={() => void carry('json', 'application/json')}>Download everything</button>
        {own && !sample && <Remove what={trip.name} label="Delete this trip" busy={busy} onYes={() => void act('trunk-trip-delete', t)} />}
      </div></Card>}
    </div>
  );
}
