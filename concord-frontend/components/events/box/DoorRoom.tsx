'use client';

import { useCallback, useMemo } from 'react';
import Door, { type DoorResult, type DoorSend } from './Door';
import { Card, Copy, Remove, whole, type RoomProps } from './kit';
import css from './box.module.css';

/** The host's own door: the same one a helper gets by link, plus the link itself. */
export default function DoorRoom({ b, act, busy, sample }: RoomProps) {
  const { event: e, counts: c } = b;
  const guests = useMemo(() => b.guests.filter((g) => g.reply !== 'no' && !g.queued).map((g) => ({ id: g.id, name: g.name, code: g.code, size: g.size, arrived: g.arrived, at: g.arrivedAt, sure: g.reply === 'yes', tables: g.seats.map((x) => x.label) })), [b.guests]);
  const send: DoorSend = useCallback(async (op) => {
    const { do: what, ...rest } = op; let why = '', full = false;
    const r = await act({ in: 'box-check-in', out: 'box-check-out', walk: 'box-walk-in' }[what], { eventId: e.id, ...rest, onRefuse: (m: string) => { why = m; full = /^(Only|It's full)/.test(m); } }, ' ');
    return r ? { ok: true, ...(r as Omit<DoorResult, 'ok'>) } : { ok: false, error: why || 'That did not save.', full };
  }, [act, e.id]);
  return (
    <div className={css.col}>
      <Door guests={guests} coming={c.coming} arrived={c.arrived} tz={e.tz} send={send} host />
      {!sample && <Card title="Someone else on the door"><p>Send them this link. Any phone opens it with no account, scans tickets, and keeps working when the signal drops. It shows names and tables, never emails.</p>
        <div className={css.row}>{e.doorKey ? <><Copy text={whole(`/e/door#${e.doorKey}`)} label="Copy the door link" /><a className={css.quiet} href={`/e/door#${e.doorKey}`} target="_blank" rel="noreferrer">Open it here</a><button type="button" className={css.quiet} disabled={busy} onClick={() => void act('box-door-link', { eventId: e.id })}>Make a new one</button><Remove what="the door link" label="Switch it off" busy={busy} onYes={() => void act('box-door-link', { eventId: e.id, off: true })} /></> : <button type="button" className={css.go} disabled={busy} onClick={() => void act('box-door-link', { eventId: e.id })}>Make a door link</button>}</div></Card>}
    </div>
  );
}
