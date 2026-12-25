'use client';

/** Runs, rides and the rest: typed in, read from a file, or recorded here. */
import { useState } from 'react';
import ActivitySheet from './ActivitySheet';
import Recorder from './Recorder';
import { readActivityFile, type FileActivity } from './files';
import { Card, clock, Course, day, far, Field, FEELS, Fold, inDist, many, MOVES, near, num, Remove, secsOf, Slip, speed, Weeks, type Act, type Activity, type Board, type Feel, type RoomProps } from './kit';
import css from './platform.module.css';

type How = 'type' | 'file' | 'record' | null;
export default function ActivitiesRoom(p: RoomProps) {
  const { b, act, busy, go, open, sample } = p, dist = b.settings.dist, [how, setHow] = useState<How>(open === 'type' || open === 'file' || open === 'record' ? open : b.activities.length ? null : 'type'), [kind, setKind] = useState(''), kinds = [...new Set(b.activities.map((a) => a.kind))], rows = b.activities.filter((a) => !kind || a.kind === kind);
  const at = b.activities.find((a) => a.id === open) || (how ? null : rows.find((a) => a.track) || rows[0]) || null, [more, setMore] = useState(14);
  return (
    <div className={css.bench} data-list="">
      <div className={css.col}>
        <Card title="Activities" aside={b.activityCount > 0 && <span className={css.note}>{many(b.activityCount, 'activity', 'activities')}</span>}>
          <div className={css.choice}>{([['type', 'Type one in'], ['file', 'Open a file'], ['record', 'Record now']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={how === k} onClick={() => setHow(how === k ? null : k)}>{t}</button>)}</div>
          {kinds.length > 1 && <div className={css.tabs}><button type="button" aria-pressed={!kind} onClick={() => setKind('')}>All</button>{kinds.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{MOVES[k]}</button>)}</div>}
          {rows.length ? <ul className={css.acts}>{rows.slice(0, more).map((a) => <li key={a.id}><button type="button" aria-current={a === at || undefined} onClick={() => go('activities', a.id)}><Course line={a.line} /><span><b>{a.name}</b><small>{near(a.day, b.today)}</small></span><span><b>{a.km ? far(a.km, dist) : clock(a.secs)}</b><small>{speed(a, dist) || (a.km ? clock(a.secs) : '')}</small></span></button></li>)}</ul> : <p className={css.note}>Nothing yet. A file from a watch brings the route, splits and heart rate with it.</p>}
          {(rows.length > more || b.activityCount > b.activities.length) && <button type="button" className={css.quiet} onClick={() => { setMore(more + 30); if (more + 30 > rows.length) p.older('activities', b.activities.length + 80); }}>Show more</button>}
        </Card>
        {b.weeks.some((w) => w.km > 0) && <Card title="Distance"><Weeks label="Distance in the last twelve weeks" rows={b.weeks.map((w) => ({ from: w.from, v: w.km }))} say={(v) => far(v, dist)} /></Card>}
        <Shoes {...p} />
      </div>
      <div className={css.col}>
        {how === 'type' ? <Card title="Type one in"><ActivityForm b={b} act={act} busy={busy} onDone={(id) => { setHow(null); go('activities', id); }} /></Card> : how === 'file' ? <Files {...p} /> : how === 'record' ? <Recorder {...p} /> : at ? <ActivitySheet key={at.id} {...p} a={at} /> : null}
        {!at && !how && <Card title="Your first one"><p>Type in a run, open a file from your watch, or record a walk with this phone.</p></Card>}
      </div>
    </div>
  );
}

/** Typed distance and time. A saved route fills in the distance. */
export function ActivityForm({ b, act, busy, was, onDone }: { b: Board; act: Act; busy: boolean; was?: Activity; onDone: (id: string) => void }) {
  const dist = b.settings.dist, [kind, setKind] = useState(was?.kind || 'run'), [route, setRoute] = useState(''), [bad, setBad] = useState(''), picked = b.routes.find((r) => r.id === route), gear = b.gear.filter((g) => !g.retired || g.id === was?.gearId), shoe = [...b.activities].find((a) => a.kind === kind && a.gearId)?.gearId;
  const save = async (f: FormData) => {
    const secs = secsOf(String(f.get('time') || '')); if (!secs) { setBad('Write the time as 28:40, or 1:05:30.'); return null; } setBad('');
    const r = await act('floor-activity-save', { id: was?.id, kind, name: f.get('name'), day: f.get('day'), distance: num(f.get('distance')), secs, climbM: num(f.get('climb')), avgHr: num(f.get('hr')), gearId: f.get('gear') || null, effort: f.get('effort') || null, note: f.get('note') }), id = (r?.activity as { id?: string } | undefined)?.id; if (id) onDone(id); return r;
  };
  return (
    <Slip key={route} label="Activity" keep onSave={save}>
      <Field label="What"><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(MOVES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
      {b.routes.length > 0 && !was && <Field label="A route you saved"><select name="route" value={route} onChange={(e) => setRoute(e.target.value)}><option value="">None</option>{b.routes.map((r) => <option key={r.id} value={r.id}>{r.name}, {far(r.km, dist)}</option>)}</select></Field>}
      <Field label="Name"><input name="name" maxLength={120} defaultValue={was?.name || picked?.name || ''} placeholder={MOVES[kind]} /></Field><Field label="Day"><input name="day" type="date" max={b.today} defaultValue={was?.day || b.today} /></Field>
      <Field label={`Distance, ${dist}`}><input name="distance" inputMode="decimal" readOnly={was?.track} defaultValue={was?.km ? inDist(was.km, dist) : picked ? inDist(picked.km, dist) : ''} /></Field><Field label="Time"><input name="time" required placeholder="28:40" defaultValue={was ? clock(was.secs) : ''} /></Field>
      <Field label="Climb, metres"><input name="climb" inputMode="numeric" defaultValue={was?.climbM || picked?.climbM || ''} /></Field><Field label="Average heart rate"><input name="hr" inputMode="numeric" defaultValue={was?.avgHr || ''} /></Field>
      {gear.length > 0 && <Field label="Shoes or bike"><select name="gear" key={kind} defaultValue={(was ? was.gearId : shoe) || ''}><option value="">None</option>{gear.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
      <Field label="It felt"><select name="effort" defaultValue={was?.effort || ''}><option value="">Not saying</option>{(Object.keys(FEELS) as Feel[]).map((f) => <option key={f} value={f}>{FEELS[f]}</option>)}</select></Field>
      <Field label="Note" wide><textarea name="note" maxLength={1000} defaultValue={was?.note || ''} /></Field>{bad && <p className={css.warn} role="alert" data-wide="">{bad}</p>}<button type="submit" className={css.go} disabled={busy}>Save</button>
    </Slip>
  );
}
const localDay = (iso: string | null) => { if (!iso) return undefined; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
/** One file or a whole watch folder. Each is read here and shown before anything is sent. */
function Files({ b, act, go, busy, sample }: RoomProps) {
  const [got, setGot] = useState<{ file: string; a?: FileActivity; why?: string; done?: boolean }[]>([]), [reading, setReading] = useState(false), ready = got.filter((x) => x.a && !x.done);
  const read = async (files: FileList) => { setReading(true); const out: typeof got = []; for (const f of Array.from(files).slice(0, 200)) { try { out.push({ file: f.name, a: await readActivityFile(f) }); } catch (e) { out.push({ file: f.name, why: (e as Error).message }); } setGot([...out]); } setReading(false); };
  const send = async () => {
    let last: string | null = null; for (const x of got) { if (!x.a || x.done) continue; const a = x.a, plain = a.points.length < 2; let why = '';
      const r = await act('floor-activity-save', { kind: a.kind, name: a.name || '', start: a.start || undefined, fileDay: localDay(a.start), ...(plain ? { distance: a.km ? inDist(a.km, b.settings.dist) : null, avgHr: a.avgHr, maxHr: a.maxHr, climbM: a.climbM } : { points: a.points, deviceKm: a.km }), secs: a.secs, onRefuse: (m: string) => { why = m; } }); if (r) last = (r.activity as { id: string }).id; setGot((l) => l.map((y) => (y === x || y.file === x.file ? { ...y, done: !!r, why: why || undefined } : y))); }
    if (last && ready.length === 1) go('activities', last);
  };
  if (sample) return <Card title="Open a file"><p className={css.note}>With your own account you can open .gpx, .tcx and .fit files here. The sample keeps to what it came with.</p></Card>;
  return (
    <Card title="Open a file">
      <p className={css.note}>A .gpx, .tcx or .fit file, or many at once. Garmin, Wahoo, Coros, Polar, Suunto, Strava and Apple Watch apps all export one of these. It’s read on this device; the route, times, height and heart rate are what’s sent.</p>
      <input type="file" multiple accept=".gpx,.tcx,.fit,.gz" aria-label="Activity files" onChange={(e) => { if (e.target.files?.length) void read(e.target.files); }} />
      {got.length > 0 && <ul className={css.files}>{got.map((x, i) => <li key={`${x.file}${i}`} data-done={x.done || undefined}><b>{x.a?.name || x.file}</b>{x.a && <><select aria-label={`What ${x.file} was`} value={x.a.kind} disabled={x.done} onChange={(e) => setGot((l) => l.map((y) => (y === x ? { ...y, a: { ...x.a!, kind: e.target.value } } : y)))}>{Object.entries(MOVES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><small>{[x.a.start && day(localDay(x.a.start)!), x.a.km && far(x.a.km, b.settings.dist), x.a.secs && clock(x.a.secs), x.a.points.length > 1 ? `${x.a.points.length.toLocaleString()} points` : 'no route'].filter(Boolean).join(' · ')}</small></>}{x.done && <em>Added</em>}{x.why && <span className={css.warn}>{x.why}</span>}</li>)}</ul>}
      {ready.length > 0 && <button type="button" className={css.go} disabled={busy || reading} onClick={() => void send()}>Add {ready.length === 1 ? 'it' : `all ${ready.length}`}</button>}
    </Card>
  );
}
function Shoes({ b, act, busy }: RoomProps) {
  const dist = b.settings.dist, [open, setOpen] = useState<string | null>(null);
  const form = (g: Board['gear'][number] | null, close: () => void) => <Slip label={g ? g.name : 'New gear'} keep={!!g} onSave={async (f) => { const r = await act('floor-gear-save', { id: g?.id, name: f.get('name'), kind: f.get('kind'), used: num(f.get('used')) ?? 0, until: num(f.get('until')) }); if (r) close(); return r; }}><Field label="Name"><input name="name" required maxLength={80} defaultValue={g?.name || ''} /></Field><Field label="Kind"><select name="kind" defaultValue={g?.kind || 'shoes'}><option value="shoes">Shoes</option><option value="bike">Bike</option><option value="other">Other</option></select></Field><Field label={`Used so far, ${dist}`}><input name="used" inputMode="decimal" defaultValue={g ? inDist(g.km, dist) : ''} /></Field><Field label={`Tell me at, ${dist}`}><input name="until" inputMode="decimal" defaultValue={g?.until ? inDist(g.until, dist) : ''} /></Field><button type="submit" className={css.quiet} disabled={busy}>Save</button></Slip>;
  return (
    <Card title="Shoes and bikes">
      {b.gear.length > 0 && <ul className={css.gear}>{[...b.gear].sort((x, y) => Number(x.retired) - Number(y.retired)).map((g) => <li key={g.id} data-off={g.retired || undefined}><button type="button" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}><b>{g.name}</b><span>{far(g.km, dist)}{g.until ? ` of ${far(g.until, dist)}` : ''}</span>{g.until ? <i data-over={g.km >= g.until || undefined}><b style={{ width: `${Math.min(100, (g.km / g.until) * 100)}%` }} /></i> : null}{g.until && g.km >= g.until && !g.retired ? <small className={css.warn}>Past the distance you set</small> : null}</button>
        {open === g.id && <div className={css.stack}>{form(g, () => setOpen(null))}<div className={css.row}><button type="button" className={css.link} disabled={busy} onClick={() => void act('floor-gear-save', { id: g.id, retired: !g.retired })}>{g.retired ? 'Back in use' : 'Put away'}</button><Remove what={g.name} busy={busy} onYes={() => void act('floor-gear-delete', { id: g.id })} /></div></div>}</li>)}</ul>}
      <Fold title="Add shoes or a bike">{(close) => form(null, close)}</Fold>
    </Card>
  );
}
