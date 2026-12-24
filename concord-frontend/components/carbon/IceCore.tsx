'use client';

/**
 * Carbon: The Ice Core. One year is one layer of a core in its tray, and every
 * record is a bubble of trapped air sized by its tonnes. A bubble freezes in only
 * when the server has saved it. Corrections leave a drill mark and the original
 * stays. Totals are gross; credits sit beside them and are never subtracted.
 */
import { useMemo, useState } from 'react';
import { GuestWelcome, useGuestBlocked } from '@/components/auth/GuestWelcome';
import { useLensCommand } from '@/hooks/useLensCommand';
import { coreYears } from './ice/Core';
import { iceFonts } from './ice/iceFonts';
import { Inventory } from './ice/Inventory';
import { Plan } from './ice/Plan';
import { Records } from './ice/Records';
import { ReportRoom } from './ice/ReportRoom';
import { Credits, Factors, Suppliers, Trail } from './ice/Rooms';
import { thisYear, yearOf } from './ice/data';
import { useIce } from './ice/useIce';
import s from './ice/ice.module.css';

const ROOMS = [
  { id: 'inventory', label: 'Inventory' }, { id: 'activities', label: 'Records' }, { id: 'suppliers', label: 'Suppliers' }, { id: 'factors', label: 'Factors' },
  { id: 'targets', label: 'Targets' }, { id: 'credits', label: 'Credits' }, { id: 'report', label: 'Report' }, { id: 'audit', label: 'Audit trail' },
] as const;
type Room = (typeof ROOMS)[number]['id'];

export default function IceCore() {
  const ice = useIce();
  const visitor = useGuestBlocked(ice.failure);
  const [room, setRoom] = useState<Room>('inventory'), [year, setYear] = useState(thisYear());
  const [chosen, setChosen] = useState<string | null>(null), [fresh, setFresh] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const years = useMemo(() => coreYears(ice.activities, year), [ice.activities, year]);
  const show = (id: string) => { const a = ice.activities.find((x) => x.id === id); if (!a) return; setYear(yearOf(a)); setChosen(id); setRoom('inventory'); };
  useLensCommand(ROOMS.map((r, i) => ({ id: `room-${r.id}`, keys: String(i + 1), description: `Carbon: ${r.label}`, category: 'navigation' as const, action: () => setRoom(r.id) })), { lensId: 'carbon' });

  if (ice.state === 'failed' && visitor) return <div data-ice className={`${s.ice} ${iceFonts}`}><GuestWelcome /></div>;

  return (
    <div data-ice className={`${s.ice} ${iceFonts}`}>
      <div className={s.rooms}>
        <div role="tablist" aria-label="Carbon">{ROOMS.map((r, i) => <button key={r.id} type="button" role="tab" id={`ice-${r.id}`} aria-selected={room === r.id} aria-controls="ice-room" title={`${r.label} (${i + 1})`} onClick={() => setRoom(r.id)}>{r.label}</button>)}</div>
        <label className={s.yearPick}><span>Year</span><select aria-label="Reporting year" value={year} onChange={(e) => { setYear(e.target.value); setChosen(null); }}>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
      </div>
      {ice.said && <p role={ice.said.bad ? 'alert' : 'status'} className={s.said} data-bad={ice.said.bad || undefined}><span>{ice.said.text}</span><button type="button" className={s.close} aria-label="Dismiss" onClick={() => ice.setSaid(null)}>×</button></p>}
      <div id="ice-room" role="tabpanel" aria-labelledby={`ice-${room}`} className={s.room}>
        {ice.state === 'loading' ? <p className={s.wait} role="status">Bringing the core up</p>
          : ice.state === 'failed' ? <div className={s.wait} role="alert"><h2>The core could not be opened</h2><p>{ice.failure}</p><button type="button" className={s.go} onClick={ice.retry}>Try again</button></div>
          : room === 'inventory' ? <Inventory ice={ice} year={year} onYear={(y) => { setYear(y); setChosen(null); }} chosen={chosen} onChoose={(id) => { setChosen(id); const a = ice.activities.find((x) => x.id === id); if (a) setYear(yearOf(a)); }} fresh={fresh} onFresh={(a) => { setFresh(a.id); setYear(yearOf(a)); setChosen(null); }} adding={adding} onAdding={setAdding} go={setRoom} />
          : room === 'activities' ? <Records ice={ice} year={year} onShow={show} />
          : room === 'suppliers' ? <Suppliers ice={ice} />
          : room === 'factors' ? <Factors ice={ice} />
          : room === 'targets' ? <Plan ice={ice} />
          : room === 'credits' ? <Credits ice={ice} />
          : room === 'report' ? <ReportRoom ice={ice} year={year} />
          : <Trail ice={ice} onShow={show} />}
      </div>
    </div>
  );
}
