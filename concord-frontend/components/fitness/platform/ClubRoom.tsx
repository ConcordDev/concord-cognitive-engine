'use client';

/** A club adds up what its members choose to count. Nobody is named or ranked. */
import { useState } from 'react';
import { Card, Copy, day, far, Field, Fold, heap, lasted, many, num, plusDays, Remove, Slip, type Club, type RoomProps, type Settings } from './kit';
import css from './platform.module.css';

const said = (m: string, v: number, s: Settings) => (m === 'kg' ? heap(v, s.unit) : m === 'km' ? far(v, s.dist) : m === 'minutes' ? lasted(v) : m === 'climbM' ? `${Math.round(v).toLocaleString()} m` : m === 'sessions' ? many(v, 'session') : v.toLocaleString());
export default function ClubRoom(p: RoomProps) {
  const { b, act, look, busy, sample } = p, [found, setFound] = useState<{ id: string; name: string; about: string | null; members: number }[] | null>(null), [why, setWhy] = useState('');
  if (sample) return (
    <div className={css.bench} data-two=""><Card title="What you’d add this week"><dl className={css.sums}>{Object.entries({ sessions: b.week.sessions + b.week.activities, minutes: b.week.minutes, km: b.week.km, kg: b.week.kg }).map(([m, v]) => <div key={m}><dt>{b.clubs.counts[m]}</dt><dd>{said(m, v, b.settings)}</dd></div>)}</dl><p>Turn counting on in a club and these join everyone else’s, as one total. Your name and your sessions don’t go with them.</p></Card>
      <aside className={css.col}><Card title="How a club works"><p>There’s no ranking and no names. No totals show until {b.clubs.enough} people have said yes, so nobody can be picked out. A club can set a target and reach it together.</p><p className={css.note}>It needs real people, so it opens with your own account.</p></Card></aside></div>
  );
  const browse = (q = '') => look<{ clubs: NonNullable<typeof found> }>('floor-club-browse', { q }).then((r) => { setFound(r.clubs); setWhy(''); }, (e: Error) => setWhy(e.message));
  return (
    <div className={css.bench} data-two="">
      <div className={css.col}>{b.clubs.mine.map((k) => <One key={k.id} {...p} k={k} />)}{!b.clubs.mine.length && <Card title="Train alongside people"><p>A club adds up what its members choose to count. Nobody is named or ranked, and there are no totals until {b.clubs.enough} people have said yes.</p></Card>}</div>
      <aside className={css.col}>
        <Card title="Join a club"><Slip label="Join with a code" onSave={(f) => act('floor-club-join', { code: f.get('code') })}><Field label="A code someone gave you" wide><input name="code" required autoCapitalize="characters" autoComplete="off" /></Field><button type="submit" className={css.quiet} disabled={busy}>Join</button></Slip>
          <form className={css.row} role="search" onSubmit={(e) => { e.preventDefault(); void browse(String(new FormData(e.currentTarget).get('q') || '')); }}><Field label="Or find an open one"><input name="q" type="search" /></Field><button type="submit" className={css.quiet}>Look</button></form>{why && <p className={css.warn} role="alert">{why}</p>}
          {found && (found.length ? <ul className={css.pairs}>{found.map((k) => <li key={k.id}><span><b>{k.name}</b><small>{many(k.members, 'member')}{k.about && `. ${k.about}`}</small></span><button type="button" className={css.quiet} disabled={busy} onClick={() => void act('floor-club-join', { id: k.id }).then((r) => { if (r) setFound(null); })}>Join</button></li>)}</ul> : <p className={css.note}>No open clubs match.</p>)}</Card>
        <Card title="Start one"><Fold title="Start a club">{(close) => <Slip label="Start a club" onSave={async (f) => { const r = await act('floor-club-save', { name: f.get('name'), about: f.get('about'), open: f.get('open') === 'on' }); if (r) close(); return r; }}><Field label="Name"><input name="name" required maxLength={80} /></Field><Field label="What it’s about" wide><input name="about" maxLength={400} /></Field><label className={css.tick} data-wide=""><input type="checkbox" name="open" />Anyone on Concord can find and join it</label><button type="submit" className={css.go} disabled={busy}>Start it</button></Slip>}</Fold></Card>
      </aside>
    </div>
  );
}
function One({ b, act, busy, k }: RoomProps & { k: Club }) {
  const s = b.settings, [metric, setMetric] = useState('sessions');
  return (
    <Card title={k.name} aside={<span className={css.note}>{many(k.members, 'member')}</span>}>{k.about && <p>{k.about}</p>}
      {k.week ? <dl className={css.sums}>{Object.entries(b.clubs.counts).filter(([m]) => k.week![m] > 0 || m === 'sessions').map(([m, t]) => <div key={m}><dt>{t}</dt><dd>{said(m, k.week![m], s)}</dd></div>)}</dl> : <p>{many(k.sharing, 'member')} counted in so far. Totals start at {b.clubs.enough}, so nobody can be picked out.</p>}
      <label className={css.tick}><input name="count-me" type="checkbox" role="switch" checked={k.me} disabled={busy} onChange={(e) => void act('floor-club-count-set', { id: k.id, on: e.target.checked })} />Count my training in the totals</label>
      {k.goals.map((g) => <div key={g.id} className={css.goal}><p>{g.name && <b>{g.name}: </b>}{g.value === null ? `${said(g.metric, g.target, s)} by ${day(g.to)}` : <><b>{said(g.metric, g.value, s)}</b> of {said(g.metric, g.target, s)} by {day(g.to)}</>}{k.mine && ' '}{k.mine && <Remove what="this target" busy={busy} onYes={() => void act('floor-club-goal-delete', { id: k.id, goalId: g.id })} />}</p>{g.value !== null && <i><b style={{ width: `${Math.min(100, (g.value / g.target) * 100)}%` }} /></i>}</div>)}
      <div className={css.row}>{k.code && <><span className={css.code}>{k.code}</span><Copy text={k.code} label="Copy the code" /></>}
        {k.mine && <Fold title="Set a target together">{(close) => <Slip label="Set a target together" onSave={async (f) => { const n = num(f.get('target')) ?? 0, r = await act('floor-club-goal-save', { id: k.id, metric, target: metric === 'km' && s.dist === 'mi' ? n * 1.609344 : metric === 'kg' && s.unit === 'lb' ? n * 0.45359237 : metric === 'minutes' ? n * 60 : n, to: f.get('to'), name: f.get('name') }); if (r) close(); return r; }}><Field label="Count"><select name="metric" value={metric} onChange={(e) => setMetric(e.target.value)}>{Object.entries(b.clubs.counts).map(([m, t]) => <option key={m} value={m}>{m === 'minutes' ? 'Hours' : t}</option>)}</select></Field><Field label={`How much${{ km: `, ${s.dist}`, kg: `, ${s.unit}`, climbM: ', metres' }[metric] || ''}`}><input name="target" inputMode="decimal" required /></Field><Field label="By"><input name="to" type="date" required min={plusDays(b.today, 1)} /></Field><Field label="Call it"><input name="name" maxLength={80} /></Field><button type="submit" className={css.go} disabled={busy}>Set it</button></Slip>}</Fold>}
        {k.mine ? <Fold title="Change the club">{(close) => <><Slip label="Change the club" keep onSave={async (f) => { const r = await act('floor-club-save', { id: k.id, name: f.get('name'), about: f.get('about'), open: f.get('open') === 'on' }); if (r) close(); return r; }}><Field label="Name"><input name="name" required defaultValue={k.name} /></Field><Field label="What it’s about" wide><input name="about" defaultValue={k.about || ''} /></Field><label className={css.tick} data-wide=""><input type="checkbox" name="open" defaultChecked={k.open} />Anyone on Concord can find and join it</label><button type="submit" className={css.quiet} disabled={busy}>Save</button></Slip><Remove what={k.name} busy={busy} onYes={() => void act('floor-club-delete', { id: k.id })} /></>}</Fold> : <Remove what={k.name} label="Leave" busy={busy} onYes={() => void act('floor-club-leave', { id: k.id })} />}</div>
    </Card>
  );
}
