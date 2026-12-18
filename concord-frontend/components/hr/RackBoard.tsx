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
import { fmtInZone } from './hrFormat';
import { StampMark, PUNCH_EVENT, type PunchDetail } from './StampMark';

interface Person { id: string; name: string; title: string | null; department: string; status: string }
interface Entry { id: string; employeeId: string; clockIn: string; clockOut: string | null }

export function RackBoard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [tz, setTz] = useState('UTC');
  const [fresh, setFresh] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const [e, t] = await Promise.all([lensRun('hr', 'employee-list', {}), lensRun('hr', 'timeclock-list', {})]);
      setPeople(((e.data?.result?.employees as Person[]) || []).filter((p) => p.status !== 'terminated'));
      setEntries((t.data?.result?.entries as Entry[]) || []);
      setTz((t.data?.result?.timeZone as string) || 'UTC');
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
      <p className="pc-note mb-2">{inCount} of {people.length} clocked in now. Times are in {tz}.</p>
      <div className="pc-rack pc-rack-grid">
        {people.map((p) => {
          const open = entries.find((e) => e.employeeId === p.id && !e.clockOut);
          const last = !open ? entries.filter((e) => e.employeeId === p.id && e.clockOut).sort((a, b) => String(b.clockOut).localeCompare(String(a.clockOut)))[0] : null;
          const isFresh = fresh === p.id;
          return (
            <article key={p.id} className={cn('pc-card pc-rack-card', isFresh && 'pc-card-move')} aria-label={`${p.name}, ${open ? 'clocked in' : 'clocked out'}`}>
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
            </article>
          );
        })}
      </div>
    </section>
  );
}
