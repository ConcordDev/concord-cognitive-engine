'use client';

/** The door. A stub tears only when the server has let that party in; a refused scan leaves the ticket whole. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Admit } from './Stub';
import { scan } from './scan';
import { Card, clock, Field, many, nowThere, Slip } from './kit';
import css from './box.module.css';

export interface DoorGuest { id: string; name: string; code: string; size: number; arrived: number; at: string | null; sure: boolean; tables: string[] }
export interface DoorResult { ok: boolean; error?: string; full?: boolean; /** Kept on this phone until there is signal. */ later?: boolean; id?: string; name?: string; code?: string; n?: number; more?: number; tables?: string[]; note?: string }
export type DoorSend = (op: { do: 'in' | 'out' | 'walk'; id?: string; code?: string; people?: number; name?: string; size?: number; anyway?: boolean }) => Promise<DoorResult>;

export default function Door({ guests, coming, arrived, tz, send, camera = true, host }: { guests: DoorGuest[]; coming: number; arrived: number; tz: string; send: DoorSend; camera?: boolean; host?: boolean }) {
  const [last, setLast] = useState<(DoorResult & { key: number }) | null>(null), [find, setFind] = useState(''), [on, setOn] = useState(false), [said, setSaid] = useState(''), [busy, setBusy] = useState(false), [full, setFull] = useState<{ name: string; size: number } | null>(null);
  const video = useRef<HTMLVideoElement>(null), stop = useRef<(() => void) | null>(null), n = useRef(0), sending = useRef(false), box = useRef<HTMLInputElement>(null);
  const go = useCallback(async (op: Parameters<DoorSend>[0]) => {
    if (sending.current) return null; sending.current = true; setBusy(true); const r = await send(op); setLast({ ...r, key: ++n.current }); sending.current = false; setBusy(false);
    try { navigator.vibrate?.(r.ok ? 60 : [80, 60, 80]); } catch { /* not a phone */ } return r;
  }, [send]);
  const goNow = useRef(go); useEffect(() => { goNow.current = go; }, [go]);
  useEffect(() => () => stop.current?.(), []);
  const open = async () => { if (on) { stop.current?.(); stop.current = null; setOn(false); return; } setSaid(''); setOn(true); try { stop.current = await scan(video.current!, (code) => void goNow.current({ do: 'in', code })); } catch (e) { setOn(false); setSaid((e as Error).message); } };
  const q = find.trim().toLowerCase(), hits = guests.filter((g) => !q || g.name.toLowerCase().includes(q) || g.code.toLowerCase().includes(q)), shown = [...hits].sort((a, b) => Number(a.arrived >= a.size) - Number(b.arrived >= b.size));
  const byCode = async (v: string) => { const g = guests.find((x) => x.code.replace('-', '').toUpperCase() === v.replace(/[-\s]/g, '').toUpperCase()); if (g || !hits.length || /\d/.test(v)) { const r = await go({ do: 'in', code: v }); if (r?.ok) setFind(''); } else if (hits.length === 1) { const r = await go({ do: 'in', id: hits[0].id }); if (r?.ok) setFind(''); } };
  const walk = async (name: string, size: number, anyway?: boolean) => { const r = await go({ do: 'walk', name, size, anyway }); setFull(r && !r.ok && r.full && host ? { name, size } : null); return r?.ok; };
  return (
    <div className={css.door}>
      <div className={css.col}>
        <section className={css.hatch} aria-label="Check people in">
          <p className={css.tally}><b>{arrived}</b> in <span>of {coming} coming</span></p>
          <i className={css.meter}><i style={{ width: `${coming ? Math.min(100, (arrived / coming) * 100) : 0}%` }} /></i>
          <div className={css.stage} aria-live="assertive" data-bad={(last && !last.ok) || undefined}>
            <video ref={video} muted playsInline hidden={!on} aria-label="Camera" />
            {last ? <div key={last.key}><Admit torn={last.ok && !last.later && !!last.name} tearing={last.ok && !last.later && !!last.name} stub={<b>{last.n && last.n > 1 ? `Admit ${last.n}` : 'Admit one'}</b>}>
              <strong>{last.ok ? last.name || last.note : 'Not let in'}</strong><span>{last.ok ? (last.name ? [last.more ? `${last.more} more to come` : null, last.tables?.length && last.tables.join(', ')].filter(Boolean).join(' · ') || 'In' : '') : last.error}</span>{last.code && last.ok && <code>{last.code}</code>}</Admit></div>
              : !on && <Admit stub={<b>Admit one</b>}><strong>Ready</strong><span>Scan a ticket, or find the name</span></Admit>}
          </div>
          <form className={css.scanbar} onSubmit={(e) => { e.preventDefault(); if (find.trim()) void byCode(find.trim()); }}>
            {camera && <button type="button" className={css.go} aria-pressed={on} onClick={() => void open()}>{on ? 'Stop the camera' : 'Scan tickets'}</button>}
            <input ref={box} type="search" aria-label="Name or ticket code" placeholder="Name or ticket code" autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} />
            <button type="submit" className={css.quiet} disabled={busy || !find.trim()}>Let in</button></form>
          {said && <p role="alert" className={css.sorry}>{said}</p>}
        </section>
        <Card title="Someone not on the list"><Slip label="Someone not on the list" onSave={async (f) => walk(String(f.get('name') || ''), Number(f.get('size') || 1))}><Field label="Name"><input name="name" maxLength={120} placeholder="Walk-in" /></Field><Field label="How many"><input name="size" type="number" min={1} max={50} defaultValue={1} /></Field><button type="submit" className={css.quiet} disabled={busy}>Let them in</button></Slip>
          {full && <p>It’s full. <button type="button" className={css.link} onClick={() => void walk(full.name, full.size, true)}>Let them in anyway</button></p>}</Card>
      </div>
      <Card title={q ? many(hits.length, 'match', 'matches') : 'The list'}>
        <ul className={css.arrivals}>{shown.slice(0, 120).map((g) => { const left = g.size - g.arrived; return <li key={g.id} data-in={!left || undefined}><div><b>{g.name}</b><small>{[g.size > 1 && `party of ${g.size}`, g.tables.join(', '), !g.sure && 'didn’t answer', g.arrived > 0 && g.at && `in at ${clock(nowThere(tz, Date.parse(g.at)))}`].filter(Boolean).join(', ')}</small></div>
          {left > 0 && <>{g.size > 1 && left > 1 && <button type="button" className={css.quiet} disabled={busy} aria-label={`Let one of ${g.name}'s party in`} onClick={() => void go({ do: 'in', id: g.id, people: 1 })}>Just one</button>}<button type="button" className={css.go} disabled={busy} aria-label={`Let ${g.name} in`} onClick={() => void go({ do: 'in', id: g.id })}>{left > 1 ? `Let ${left} in` : g.arrived ? 'Let the last one in' : 'Let in'}</button></>}
          {g.arrived > 0 && <button type="button" className={css.link} disabled={busy} aria-label={`Undo ${g.name}`} onClick={() => void go({ do: 'out', id: g.id })}>Undo</button>}</li>; })}</ul>
        {shown.length > 120 && <p>{shown.length - 120} more. Type a name to find them.</p>}{!guests.length && <p>Nobody is on the list yet.</p>}{guests.length > 0 && !shown.length && <p>Nobody by that name or code.</p>}
      </Card>
    </div>
  );
}
