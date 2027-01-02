'use client';

/**
 * RackBoard — the rack: one manila time card per person in a steel slot.
 * Each card shows who is IN right now (since when) or OUT, read from the
 * real timeclock list. A card is stamped with motion only when a punch the
 * server has confirmed arrives (the `hr:punch` event); nothing animates on load.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { fmtInZone, adoptDeviceZone } from './hrFormat';
import { StampMark, PUNCH_EVENT, type PunchDetail } from './StampMark';

interface Person { id: string; name: string; title: string | null; department: string; status: string }
interface Entry { id: string; employeeId: string; clockIn: string; clockOut: string | null }


/** Stable small number from an id, so each card hangs at its own slight angle. */
function tilt(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((Math.abs(h) % 21) - 10) / 10; // -1.0 .. 1.0 degrees
}

/** Hours worked per day for the last seven days in the lens time zone, from real entries only. */
function weekStrip(entries: Entry[], employeeId: string, tz: string, asOf: number) {
  const dayKey = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
  const letter = (ms: number) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'narrow' }).format(new Date(ms));
  const days = Array.from({ length: 7 }, (_, i) => asOf - (6 - i) * 86_400_000);
  const hours = new Map<string, number>();
  for (const e of entries) {
    if (e.employeeId !== employeeId) continue;
    const start = Date.parse(e.clockIn);
    const end = e.clockOut ? Date.parse(e.clockOut) : asOf;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const k = dayKey(start);
    hours.set(k, (hours.get(k) || 0) + (end - start) / 3_600_000);
  }
  return days.map((ms) => ({ key: dayKey(ms), letter: letter(ms), hours: hours.get(dayKey(ms)) || 0 }));
}

/** Ink-bleed filter for the rubber stamps. Defined once; stamps reference it by id. */
export function InkFilter() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
      <filter id="pc-ink" x="-5%" y="-10%" width="110%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" />
      </filter>
    </svg>
  );
}

export function RackBoard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [tz, setTz] = useState('UTC');
  const [fresh, setFresh] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [asOf, setAsOf] = useState<number>(0);

  const load = useCallback(async () => {
    try {
      const [e, t] = await Promise.all([lensRun('hr', 'employee-list', {}), lensRun('hr', 'timeclock-list', {})]);
      setPeople(((e.data?.result?.employees as Person[]) || []).filter((p) => p.status !== 'terminated'));
      setEntries((t.data?.result?.entries as Entry[]) || []);
      setTz(await adoptDeviceZone((t.data?.result?.timeZone as string) || 'UTC', t.data?.result?.timeZoneSet as boolean | undefined, (z) => lensRun('hr', 'hr-settings-set', { timeZone: z })));
      setAsOf(Date.now());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    const onPunch = (ev: Event) => {
      const d = (ev as CustomEvent<PunchDetail>).detail;
      setFresh(d?.employeeId ?? null);
      void load();
    };
    window.addEventListener(PUNCH_EVENT, onPunch);
    return () => window.removeEventListener(PUNCH_EVENT, onPunch);
  }, [load]);

  if (failed) return <p role="alert" className="text-xs">The rack could not load. Try again in a moment.</p>;
  if (people === null) return <p className="pc-note" role="status">Loading the rack…</p>;
  if (people.length === 0) {
    return <p className="pc-note">The rack is empty. Add your first person below and their time card appears here.</p>;
  }

  const inCount = people.filter((p) => entries.some((e) => e.employeeId === p.id && !e.clockOut)).length;

  return (
    <section aria-label="Today on the floor">
      <InkFilter />
      <p className="pc-note mb-2">{inCount} of {people.length} clocked in now. Times are in {tz}.</p>
      <div className="pc-rack pc-rack-grid">
        {people.map((p) => {
          const open = entries.find((e) => e.employeeId === p.id && !e.clockOut);
          const last = !open ? entries.filter((e) => e.employeeId === p.id && e.clockOut).sort((a, b) => String(b.clockOut).localeCompare(String(a.clockOut)))[0] : null;
          const isFresh = fresh === p.id;
          const week = weekStrip(entries, p.id, tz, asOf);
          const total = week.reduce((n, d) => n + d.hours, 0);
          return (
            <div key={p.id} className="pc-slot-cell" data-state={open ? 'in' : 'out'}>
              <article
                className={cn('pc-card pc-rack-card', isFresh && 'pc-card-move')}
                style={{ ['--pc-tilt' as string]: `${tilt(p.id)}deg` }}
                aria-label={`${p.name}, ${open ? 'clocked in' : 'clocked out'}`}
              >
                <h3 className="pc-rack-name">{p.name}</h3>
                <p className="pc-rack-meta">{[p.title, p.department].filter(Boolean).join(' · ') || 'No title yet'}</p>
                <div className="pc-rack-time">
                  {open ? (
                    <><span className="pc-chip pc-chip-in">In</span><StampMark kind="IN" time={fmtInZone(open.clockIn, tz).replace(/^.*, /, '')} fresh={isFresh} /></>
                  ) : last ? (
                    <><span className="pc-chip">Out</span><StampMark kind="OUT" time={fmtInZone(last.clockOut, tz).replace(/^.*, /, '')} fresh={isFresh} /></>
                  ) : (
                    <span className="pc-chip">No punches yet</span>
                  )}
                </div>
                <ol className="pc-week" aria-label="Hours in the last seven days">
                  {week.map((d) => (
                    <li key={d.key} className={cn('pc-day', d.hours > 0 && 'pc-day-worked')} title={`${d.key}: ${d.hours.toFixed(1)} h`}>
                      <span className="pc-hole" aria-hidden="true" />
                      <span className="pc-day-l">{d.letter}</span>
                      <span className="pc-day-h">{d.hours > 0 ? d.hours.toFixed(1) : '·'}</span>
                    </li>
                  ))}
                </ol>
                <p className="pc-week-total">{total.toFixed(1)} h in the last 7 days</p>
              </article>
              <div className="pc-lip" aria-hidden="true" />
            </div>
          );
        })}
      </div>
    </section>
  );
}
