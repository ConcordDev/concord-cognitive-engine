'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Card, Field, many, num, Remove, Slip, type RoomProps, type Table } from './kit';
import css from './box.module.css';

/** Seats around the edge of a table, as points in its own box. */
function seatsAt(t: Table) { return Array.from({ length: t.seats }, (_, i) => { if (t.shape === 'round') { const a = (i / t.seats) * Math.PI * 2 - Math.PI / 2; return [50 + Math.cos(a) * 46, 50 + Math.sin(a) * 46]; } const top = Math.ceil(t.seats / 2), row = i < top ? 0 : 1, n = row ? t.seats - top : top, k = row ? i - top : i; return [((k + 0.5) / n) * 84 + 8, row ? 94 : 6]; }); }
export default function FloorRoom({ b, act, busy }: RoomProps) {
  const id = b.event.id, [at, setAt] = useState<Record<string, [number, number]>>({}), [table, setTable] = useState<string | null>(null), [guest, setGuest] = useState<string | null>(null), floor = useRef<HTMLDivElement>(null), drag = useRef<{ id: string; moved: boolean; x: number; y: number } | null>(null);
  const standing = b.guests.filter((g) => g.reply === 'yes' && !g.queued && g.seated < g.size), who = b.guests.find((g) => g.id === guest), t = b.tables.find((x) => x.id === table), seats = b.tables.reduce((n, x) => n + x.seats, 0), sat = b.tables.reduce((n, x) => n + x.people.length, 0);
  const spot = (x: Table): [number, number] => at[x.id] || [x.x, x.y], put = async (x: Table, [px, py]: [number, number]) => { setAt((o) => ({ ...o, [x.id]: [px, py] })); await act('box-table-save', { eventId: id, id: x.id, x: px, y: py }); setAt((o) => { const n = { ...o }; delete n[x.id]; return n; }); };
  const seat = async (tableId: string) => { const r = await act('box-seat', { eventId: id, guestId: guest, tableId }); if (r) setGuest(null); };
  const down = (e: PointerEvent<HTMLButtonElement>, x: Table) => { if (guest) return; drag.current = { id: x.id, moved: false, x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent, x: Table) => { const d = drag.current, r = floor.current?.getBoundingClientRect(); if (!d || d.id !== x.id || !r) return; if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return; d.moved = true; const lim = (v: number) => Math.round(Math.min(94, Math.max(6, v)) * 10) / 10; setAt((o) => ({ ...o, [x.id]: [lim(((e.clientX - r.left) / r.width) * 100), lim(((e.clientY - r.top) / r.height) * 100)] })); };
  const up = (x: Table) => { const d = drag.current; drag.current = null; if (d?.moved && at[x.id]) void put(x, at[x.id]); };
  const nudge = (e: KeyboardEvent, x: Table) => { const by = ({ ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] } as Record<string, [number, number]>)[e.key]; if (!by) return; e.preventDefault(); const [px, py] = spot(x); void put(x, [Math.min(94, Math.max(6, px + by[0])), Math.min(94, Math.max(6, py + by[1]))]); };
  const moved = useRef(false);
  return (
    <div className={css.floorroom}>
      <Card title={b.tables.length ? `${sat} seated, ${many(seats - sat, 'seat')} free` : 'The floor'} aside={standing.length > 0 && b.tables.length > 0 && <button type="button" className={css.go} disabled={busy} onClick={() => void act('box-seat-all', { eventId: id })}>Seat everyone left</button>}>
        {who && <p className={css.onNow} role="status">Choose a table for <b>{who.name}</b>{who.size > 1 && `, party of ${who.size}`}. <button type="button" className={css.link} onClick={() => setGuest(null)}>Never mind</button></p>}
        <div ref={floor} className={css.floor} data-picking={guest ? '' : undefined}>
          {b.tables.map((x) => { const [px, py] = spot(x), room = x.seats - x.people.length - 0; return <button key={x.id} type="button" className={css.table} data-shape={x.shape} data-on={table === x.id || undefined} data-off={(who && room < who.size) || undefined} style={{ left: `${px}%`, top: `${py}%`, '--n': x.seats } as React.CSSProperties} aria-label={`${x.label}, ${x.people.length} of ${x.seats} seated${guest ? `. Seat ${who?.name} here` : '. Arrow keys move it'}`}
            onPointerDown={(e) => { moved.current = false; down(e, x); }} onPointerMove={(e) => { move(e, x); if (drag.current?.moved) moved.current = true; }} onPointerUp={() => up(x)} onPointerCancel={() => up(x)} onKeyDown={(e) => nudge(e, x)} onClick={() => { if (moved.current) { moved.current = false; return; } if (guest) void seat(x.id); else setTable(table === x.id ? null : x.id); }}>
            {seatsAt(x).map(([sx, sy], i) => <i key={i} data-taken={i < x.people.length || undefined} style={{ left: `${sx}%`, top: `${sy}%` }} />)}<b>{x.label}</b><small>{x.people.length}/{x.seats}</small></button>; })}
          {!b.tables.length && <p>No tables yet. Standing room is fine too.</p>}
        </div>
      </Card>
      <div className={css.col}>
        {t && <Card title={t.label} aside={<button type="button" className={css.link} onClick={() => setTable(null)}>Close</button>}>
          {t.people.length ? <ul className={css.rows}>{[...new Map(t.people.map((p) => [p.guestId || p.name, p])).values()].map((p) => { const g = b.guests.find((x) => x.id === p.guestId), here = t.people.filter((x) => x.guestId === p.guestId); return <li key={p.guestId || p.name}><span><b>{g?.name || p.name}</b>{here.length > 1 && ` and ${here.length - 1}`}{g?.access && <small>{g.access}</small>}</span>{g && <><button type="button" className={css.link} onClick={() => setGuest(g.id)}>Move</button><button type="button" className={css.link} disabled={busy} onClick={() => void act('box-seat', { eventId: id, guestId: g.id })}>Stand up</button></>}</li>; })}</ul> : <p>Nobody here yet.</p>}
          <Slip key={t.id} label={`Change ${t.label}`} keep onSave={(f) => act('box-table-save', { eventId: id, id: t.id, label: f.get('label'), seats: num(f.get('seats')), shape: f.get('shape') }, 'Saved.')}><Field label="Its name"><input name="label" maxLength={40} defaultValue={t.label} required /></Field><Field label="Seats"><input name="seats" type="number" min={1} max={60} defaultValue={t.seats} required /></Field><Field label="Shape"><Shapes start={t.shape} /></Field><button type="submit" className={css.quiet} disabled={busy}>Save</button></Slip>
          <Remove what={t.label} busy={busy} onYes={() => void act('box-table-delete', { eventId: id, id: t.id }).then((r) => r && setTable(null))} /></Card>}
        <Card title={standing.length ? `${many(standing.reduce((n, g) => n + g.size - g.seated, 0), 'guest')} to seat` : 'Everyone has a seat'}>
          {standing.length ? <ul className={css.toSeat}>{standing.slice(0, 80).map((g) => <li key={g.id}><button type="button" aria-pressed={guest === g.id} disabled={!b.tables.length} onClick={() => setGuest(guest === g.id ? null : g.id)}><b>{g.name}</b>{g.size > 1 && ` +${g.size - 1}`}{g.access && <small>{g.access}</small>}</button></li>)}</ul> : <p>{b.counts.coming ? 'Tap a table to see who is there.' : 'People show up here once they say they’re coming.'}</p>}
        </Card>
        <Card title="Add tables"><Slip label="Add tables" onSave={(f) => act('box-table-save', { eventId: id, count: num(f.get('count')), seats: num(f.get('seats')), shape: f.get('shape'), label: f.get('label') })}><Field label="How many"><input name="count" type="number" min={1} max={60} defaultValue={1} required /></Field><Field label="Seats at each"><input name="seats" type="number" min={1} max={60} defaultValue={8} required /></Field><Field label="Shape"><Shapes /></Field><Field label="Name, if it’s just one"><input name="label" maxLength={40} /></Field><button type="submit" className={css.quiet} disabled={busy}>Put on the floor</button></Slip></Card>
      </div>
    </div>
  );
}
const Shapes = ({ start = 'round' }: { start?: string }) => <select name="shape" defaultValue={start}><option value="round">Round</option><option value="rectangle">Long</option><option value="square">Square</option></select>;
