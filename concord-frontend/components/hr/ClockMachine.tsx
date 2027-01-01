'use client';

/**
 * ClockMachine — the wall clock of the Clock room: an enamel case, a manila
 * dial face with the current time in the business time zone, and the real
 * count of people clocked in now. The minute readout re-arms itself at each
 * minute boundary; the "on the floor" numbers come from the real time clock list.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { adoptDeviceZone } from './hrFormat';
import { PUNCH_EVENT } from './StampMark';

interface Entry { id: string; employeeId: string; clockOut: string | null }

function timeIn(tz: string, ms: number) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  }
}

export function ClockMachine({ refreshKey = 0 }: { refreshKey?: number }) {
  const [now, setNow] = useState(() => Date.now());
  const [tz, setTz] = useState('UTC');
  const [inNow, setInNow] = useState<number | null>(null);
  const [total, setTotal] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [e, t] = await Promise.all([lensRun('hr', 'employee-list', {}), lensRun('hr', 'timeclock-list', {})]);
      const people = ((e.data?.result?.employees as { id: string; status: string }[]) || []).filter((p) => p.status !== 'terminated');
      const entries = (t.data?.result?.entries as Entry[]) || [];
      setTotal(people.length);
      setInNow(people.filter((p) => entries.some((x) => x.employeeId === p.id && !x.clockOut)).length);
      setTz(await adoptDeviceZone((t.data?.result?.timeZone as string) || 'UTC', t.data?.result?.timeZoneSet as boolean | undefined, (z) => lensRun('hr', 'hr-settings-set', { timeZone: z })));
    } catch {
      setTotal(null);
      setInNow(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(PUNCH_EVENT, on);
    return () => window.removeEventListener(PUNCH_EVENT, on);
  }, [load]);

  // Tick at each minute boundary only.
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const arm = () => {
      const t = Date.now();
      setNow(t);
      id = setTimeout(arm, 60_000 - (t % 60_000) + 50);
    };
    id = setTimeout(arm, 60_000 - (Date.now() % 60_000) + 50);
    return () => clearTimeout(id);
  }, []);

  return (
    <section className="pc-machine" aria-label="Time clock">
      <div className="pc-machine-case">
        <span className="pc-rivet" aria-hidden="true" /><span className="pc-rivet pc-rivet-r" aria-hidden="true" />
        <div className="pc-machine-dial">
          <p className="pc-machine-time" data-testid="machine-time">{timeIn(tz, now)}</p>
          <p className="pc-machine-tz">{tz}</p>
        </div>
        <div className="pc-machine-slot" aria-hidden="true" />
        <p className="pc-machine-floor">
          {inNow === null || total === null ? 'Floor count unavailable' : <><b>{inNow}</b> of {total} on the floor</>}
        </p>
      </div>
    </section>
  );
}
