'use client';

/** One activity: its course, splits, hills and heart rate, each only where the file really had them. */
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { ActivityForm } from './ActivitiesRoom';
import { toGpx } from './files';
import { clock, Course, day, download, far, FEELS, Field, Fold, inDist, MILE, MOVES, num, Remove, run, Slip, speed, type Activity, type Line, type RoomProps, type Zones } from './kit';
import css from './platform.module.css';

const MapView = dynamic(() => import('@/components/common/MapView'), { ssr: false });
interface Split { n: number; m: number; secs: number | null; climbM?: number; hr?: number | null }
interface Got { activity: Omit<Activity, 'photos'> & { photos: { id: string; dataUrl: string | null }[] }; line: Line; profile: [number, number][] | null; splits: Split[]; bests: { name: string; secs: number }[]; zones: Zones['zones'] | null; zoneHow: string | null; hasHr: boolean; points?: { lat: number; lon: number; ele: number | null; t: number | null; hr: number | null }[] }
export default function ActivitySheet(p: RoomProps & { a: Activity }) {
  const { a, b, act, look, busy, go, say, sample } = p, dist = b.settings.dist, [got, setGot] = useState<Got | null>(null), [why, setWhy] = useState(''), [map, setMap] = useState<{ lat: number; lng: number }[] | null>(null), [edit, setEdit] = useState(false);
  useEffect(() => { let on = true; look<Got>('floor-activity', { id: a.id }).then((r) => { if (on) setGot(r); }, (e: Error) => { if (on) setWhy(e.message); }); return () => { on = false; }; }, [a, look]);
  const points = async () => (await look<Got>('floor-activity', { id: a.id, points: true })).points || [];
  const onMap = async () => { if (map) { setMap(null); return; } try { setMap((await points()).map((x) => ({ lat: x.lat, lng: x.lon }))); } catch (e) { say((e as Error).message, true); } };
  const gpx = async () => { try { download(`${a.day}-${a.name.replace(/[^\w-]+/g, '-').toLowerCase()}.gpx`, toGpx(a.name, await points(), a.start), 'application/gpx+xml'); } catch (e) { say((e as Error).message, true); } };
  const photo = async (f: File) => { try { const bmp = await createImageBitmap(f), k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = bmp.width * k; c.height = bmp.height * k; c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); await run('activity-photo-add', { id: a.id, dataUrl: c.toDataURL('image/jpeg', 0.8) }); setGot(await look<Got>('floor-activity', { id: a.id })); say('Photo added.'); } catch { say('That photo could not be added. Try a JPEG or PNG.', true); } };
  const gear = b.gear.find((g) => g.id === a.gearId), full = got?.splits.filter((s) => s.secs) || [], slow = Math.max(...full.map((s) => s.secs! / s.m), 0.001), quick = Math.min(...full.map((s) => s.secs! / s.m)), stretches = b.stretches.filter((s) => s.times.some((t) => t.activityId === a.id));
  const facts = [['Distance', a.km ? far(a.km, dist) : null], ['Time', clock(a.secs)], [['ride', 'ski'].includes(a.kind) ? 'Speed' : 'Pace', speed(a, dist)], ['Climb', a.climbM ? `${a.climbM.toLocaleString()} m` : null], ['Average heart rate', a.avgHr || null], ['Highest', a.maxHr || null]].filter((x) => x[1]);
  return (
    <>
      <section className={css.track} aria-label={a.name}>
        <div className={css.call}><div><p>{[MOVES[a.kind], day(a.day, a.day.slice(0, 4) === b.today.slice(0, 4) ? { weekday: 'long' } : { weekday: 'long', year: 'numeric' }), a.start && new Date(a.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')}</p><h1>{a.name}</h1><p>{[a.effort && FEELS[a.effort], gear?.name].filter(Boolean).join(' · ')}</p></div></div>
        <dl className={css.facts}>{facts.map(([k, v]) => <div key={String(k)}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {a.track && (map ? <div className={css.map}><MapView route={map} accent="#0e7f86" className="h-full w-full" /></div> : <div className={css.ground}><Course line={got?.line || a.line} label={`The course of ${a.name}, north up`} /></div>)}
        {a.note && <p>{a.note}</p>}{why && <p className={css.warn} role="alert">{why}</p>}
        <div className={css.row}>{a.track && !sample && <button type="button" className={css.quiet} aria-pressed={!!map} onClick={() => void onMap()}>{map ? 'Hide the map' : 'Show on a map'}</button>}{a.track && !sample && <button type="button" className={css.quiet} onClick={() => void gpx()}>Save as GPX</button>}<button type="button" className={css.quiet} aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? 'Close' : 'Change it'}</button><Remove what={a.name} busy={busy} onYes={() => void act('floor-activity-delete', { id: a.id }).then((r) => { if (r) go('activities'); })} /></div>
        {edit && <div className={css.panel}><ActivityForm b={b} act={act} busy={busy} was={a} onDone={() => setEdit(false)} /></div>}
      </section>
      {got && <div className={css.three}>
        {full.length > 0 && <section className={css.card} aria-label="Splits"><header><h2>Splits</h2><span className={css.note}>per {dist}</span></header><ol className={css.splits}>{full.map((s) => { const per = s.secs! / s.m, unit = dist === 'mi' ? MILE * 1000 : 1000, part = s.m < unit * 0.98; return <li key={s.n}><span>{part ? inDist(s.m / 1000, dist) : s.n}</span><i><b style={{ width: `${30 + 70 * (slow === quick ? 1 : (quick / per - quick / slow) / (1 - quick / slow))}%` }} data-best={per === quick || undefined} /></i><b>{clock(per * unit)}</b>{s.hr ? <small>{s.hr} bpm</small> : null}</li>; })}</ol></section>}
        {got.profile && got.profile.length > 2 && <section className={css.card} aria-label="Height"><header><h2>Height</h2><span className={css.note}>{Math.min(...got.profile.map((x) => x[1]))} to {Math.max(...got.profile.map((x) => x[1]))} m</span></header><Hill at={got.profile} /></section>}
        {got.zones && <section className={css.card} aria-label="Heart rate"><header><h2>Heart rate</h2></header><ol className={css.zones}>{got.zones.map((z) => <li key={z.n} data-zone={z.n}><span>{z.name}</span><i><b style={{ width: `${((z.secs || 0) / Math.max(1, ...got.zones!.map((x) => x.secs || 0))) * 100}%` }} /></i><b>{clock(z.secs || 0)}</b></li>)}</ol><p className={css.note}>{got.zoneHow}</p></section>}
        {!got.zones && got.hasHr && <section className={css.card} aria-label="Heart rate"><header><h2>Heart rate</h2></header><p className={css.note}>This has heart rate in it. Add your age or highest heart rate under Units and plates to see your zones.</p></section>}
        {got.bests.length > 0 && <section className={css.card} aria-label="Fastest in this run"><header><h2>Fastest in this run</h2></header><ul className={css.pairs}>{got.bests.map((x) => <li key={x.name}><span>{x.name}</span><b>{clock(x.secs)}</b></li>)}</ul></section>}
        {a.track && <section className={css.card} aria-label="Stretches"><header><h2>Stretches</h2></header>
          {stretches.map((s) => { const mine = s.times.find((t) => t.activityId === a.id)!; return <div key={s.id} className={css.stretch}><p><b>{s.name}</b> {far(s.m / 1000, dist)}: {clock(mine.secs)}{s.times.length > 1 && `, ${s.times.indexOf(mine) === 0 ? 'your quickest' : `number ${s.times.indexOf(mine) + 1}`} of ${s.times.length}`}</p><ol>{s.times.slice(0, 5).map((t, i) => <li key={i} data-this={t === mine || undefined}><time>{day(t.day, {})}</time><b>{clock(t.secs)}</b></li>)}</ol><Remove what={s.name} busy={busy} onYes={() => void act('floor-stretch-delete', { id: s.id })} /></div>; })}
          {!stretches.length && <p className={css.note}>Pick a hill or a straight and every route that covers it gets timed. Only you see it.</p>}
          <Fold title="Time a stretch of this">{(close) => <Slip label="New stretch" onSave={async (f) => { const r = await act('floor-stretch-save', { activityId: a.id, name: f.get('name'), from: num(f.get('from')), to: num(f.get('to')) }); if (r) close(); return r; }}><Field label="Name" wide><input name="name" required maxLength={80} placeholder="The river straight" /></Field><Field label={`Starts at, ${dist}`}><input name="from" inputMode="decimal" required defaultValue="0" /></Field><Field label={`Ends at, ${dist}`}><input name="to" inputMode="decimal" required defaultValue={Math.min(1, inDist(a.km, dist))} /></Field><button type="submit" className={css.go} disabled={busy}>Save</button></Slip>}</Fold></section>}
        {!sample && <section className={css.card} aria-label="Photos"><header><h2>Photos</h2></header>{got.activity.photos.length > 0 && <ul className={css.photos}>{got.activity.photos.filter((x) => x.dataUrl).map((x) => <li key={x.id}><img src={x.dataUrl!} alt={`From ${a.name}`} /><Remove what="this photo" busy={busy} onYes={() => void run('activity-photo-remove', { id: a.id, photoId: x.id }).then(async () => { setGot(await look<Got>('floor-activity', { id: a.id })); say('Photo deleted.'); }, (e: Error) => say(e.message, true))} /></li>)}</ul>}<label className={css.quiet}>Add a photo<input name="photo" type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void photo(f); }} /></label></section>}
      </div>}
    </>
  );
}
function Hill({ at }: { at: [number, number][] }) {
  const lo = Math.min(...at.map((x) => x[1])), hi = Math.max(...at.map((x) => x[1])), end = at.at(-1)![0] || 1, d = at.map(([x, y], i) => `${i ? 'L' : 'M'}${((x / end) * 300).toFixed(1)} ${(92 - ((y - lo) / Math.max(20, hi - lo)) * 80).toFixed(1)}`).join('');
  return <svg className={css.hill} viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={`Height from ${lo} to ${hi} metres`}><path d={`${d}L300 100L0 100Z`} data-fill="" /><path d={d} /></svg>;
}
