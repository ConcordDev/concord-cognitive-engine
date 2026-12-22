'use client';

/**
 * HrApp — the HR lens as one app: The Punch Clock.
 *
 * A steel rail of five rooms (Rack, Clock, Pay Window, Hiring Board, Back
 * Office) beside the active room, filling the space under the platform's
 * left bar and top bar. One navigation state (room + sub-view) drives
 * everything. Rooms stay mounted once visited so a panel keeps its state
 * and never flashes a stale body when you switch. Every view reads and
 * writes through registered `hr` macros; pay runs only calculate.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Users, Clock, FileText, Briefcase, Archive } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useLensCommand } from '@/hooks/useLensCommand';
import { PipingProvider } from '@/components/panel-polish';
import './app/punchclock.css';
import { soundOn, setSound, playThunk } from './punchSound';
import { punchclockFontVars } from './app/punchclockFonts';
import { HrPeoplePanel } from './HrPeoplePanel';
import { HrPerformancePanel } from './HrPerformancePanel';
import { HrClockPanel } from './HrClockPanel';
import { ClockMachine } from './ClockMachine';
import { HrTimeOffPanel } from './HrTimeOffPanel';
import { HrPayrollPanel } from './HrPayrollPanel';
import { HrBenefitsPanel } from './HrBenefitsPanel';
import { HrRecruitingPanel } from './HrRecruitingPanel';
import { HrCompliancePanel } from './HrCompliancePanel';
import { HrLearningPanel } from './HrLearningPanel';
import { BlsWageLookup } from './BlsWageLookup';
import { OrgDesigner } from '@/components/organ/OrgDesigner';
import { OrgAnalysisPanel } from '@/components/organ/OrgAnalysisPanel';
import { HrAnalyticsPanel } from './HrAnalyticsPanel';
import { HrActionPanel } from './HrActionPanel';
import { BlsSeriesExplorer } from './BlsSeriesExplorer';
import { BlsWageForecast } from './BlsWageForecast';
import { RackBoard } from './RackBoard';

export type RoomId = 'rack' | 'clock' | 'pay' | 'hiring' | 'office';
interface Sub { id: string; label: string; render: (refresh: () => void, rackKey: number) => ReactNode }
interface Room { id: RoomId; label: string; key: string; icon: typeof Users; title: string; blurb: string; subs: Sub[] }

const ROOMS: Room[] = [
  { id: 'rack', label: 'Rack', key: '1', icon: Users, title: 'The Rack', blurb: 'Everyone on the team, one time card each.',
    subs: [
      { id: 'people', label: 'People', render: (refresh, rackKey) => (<div className="space-y-6"><RackBoard refreshKey={rackKey} /><HrPeoplePanel onChange={refresh} /></div>) },
      { id: 'reviews', label: 'Reviews and goals', render: () => <HrPerformancePanel /> },
    ] },
  { id: 'clock', label: 'Clock', key: '2', icon: Clock, title: 'The Clock', blurb: 'Punches, shifts waiting for approval, and time off.',
    subs: [
      { id: 'time', label: 'Time clock', render: (_r, key) => (<><ClockMachine refreshKey={key} /><HrClockPanel /></>) },
      { id: 'off', label: 'Time off', render: (refresh) => <HrTimeOffPanel onChange={refresh} /> },
    ] },
  { id: 'pay', label: 'Pay Window', key: '3', icon: FileText, title: 'The Pay Window', blurb: 'Pay is worked out from approved hours. This only calculates; it does not pay anyone.',
    subs: [
      { id: 'runs', label: 'Pay runs', render: () => <HrPayrollPanel /> },
      { id: 'benefits', label: 'Benefits', render: () => <HrBenefitsPanel /> },
    ] },
  { id: 'hiring', label: 'Hiring Board', key: '4', icon: Briefcase, title: 'The Hiring Board', blurb: 'Jobs, applicants and who is next.',
    subs: [{ id: 'board', label: 'Board', render: (refresh) => <HrRecruitingPanel onChange={refresh} /> }] },
  { id: 'office', label: 'Back Office', key: '5', icon: Archive, title: 'The Back Office', blurb: 'Paperwork, training, org design, numbers and labour data.',
    subs: [
      { id: 'paperwork', label: 'Paperwork', render: () => <HrCompliancePanel /> },
      { id: 'training', label: 'Training', render: () => <HrLearningPanel /> },
      { id: 'org', label: 'Org design', render: () => <OrgDesigner /> },
      { id: 'orgcheck', label: 'Org analysis', render: () => <OrgAnalysisPanel /> },
      { id: 'numbers', label: 'Numbers', render: () => <HrAnalyticsPanel /> },
      { id: 'calc', label: 'Calculators', render: () => (<PipingProvider><HrActionPanel /></PipingProvider>) },
      { id: 'labour', label: 'Labour data', render: () => (
        <section className="space-y-4"><BlsWageLookup /><div className="border-t border-[color:var(--pc-rule)] pt-4"><BlsSeriesExplorer /></div><div className="border-t border-[color:var(--pc-rule)] pt-4"><BlsWageForecast /></div></section>
      ) },
    ] },
];

export function HrApp() {
  const [room, setRoom] = useState<RoomId>('rack');
  const [subs, setSubs] = useState<Record<RoomId, string>>({ rack: 'people', clock: 'time', pay: 'runs', hiring: 'board', office: 'paperwork' });
  const [seen, setSeen] = useState<Set<string>>(() => new Set(['rack:people']));
  const [rackKey, setRackKey] = useState(0);
  const [sound, setSoundState] = useState(false);
  useEffect(() => { setSoundState(soundOn()); }, []);
  const toggleSound = () => { const next = !sound; setSound(next); setSoundState(next); if (next) playThunk(); };

  // Mark the active sub as visited whenever room or sub changes.
  const visit = (r: RoomId, s: string) => setSeen((cur) => (cur.has(`${r}:${s}`) ? cur : new Set(cur).add(`${r}:${s}`)));
  const goRoom = (r: RoomId) => { setRoom(r); visit(r, subs[r]); };
  const goSub = (r: RoomId, s: string) => { setSubs((cur) => ({ ...cur, [r]: s })); visit(r, s); };
  const refresh = useCallback(() => setRackKey((k) => k + 1), []);

  // Deep link: /lenses/hr?room=office&sub=org (the old organ page sends people here).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const r = ROOMS.find((x) => x.id === q.get('room'));
    if (!r) return;
    const sub = r.subs.find((x) => x.id === q.get('sub')) || r.subs[0];
    setRoom(r.id);
    setSubs((cur) => ({ ...cur, [r.id]: sub.id }));
    setSeen((cur) => new Set(cur).add(`${r.id}:${sub.id}`));
  }, []);

  useLensCommand(
    [
      ...ROOMS.map((r) => ({ id: `room-${r.id}`, keys: r.key, description: `HR: ${r.label}`, category: 'navigation' as const, action: () => goRoom(r.id) })),
      { id: 'hr-add-person', keys: 'n', description: 'Add a person', category: 'actions' as const, action: () => {
        goRoom('rack'); goSub('rack', 'people');
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>('[data-lens-theme="hr"] .pc-main input:not([type="file"])');
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el?.focus();
        });
      } },
    ],
    { lensId: 'hr' },
  );

  const def = ROOMS.find((r) => r.id === room)!;

  return (
    <div className={cn('pc pc-app', punchclockFontVars)} data-lens-theme="hr">
      <nav aria-label="HR rooms" className="pc-rail">
        <div className="pc-rail-title">Punch Clock</div>
        {ROOMS.map((r) => {
          const Icon = r.icon;
          return (
            <button key={r.id} type="button" className="pc-room" aria-current={room === r.id ? 'page' : undefined} onClick={() => goRoom(r.id)} title={`${r.label} (${r.key})`}>
              <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              <span>{r.label}</span>
              <kbd aria-hidden="true">{r.key}</kbd>
            </button>
          );
        })}
        <div className="pc-rail-foot">
          <button type="button" className="pc-sound" aria-pressed={sound} onClick={toggleSound}><i aria-hidden="true" />Punch sound</button>
        </div>
      </nav>

      <main className="pc-main">
        <header className="pc-head">
          <div>
            <h1 className="pc-title">{def.title}</h1>
            <p className="pc-sub">{def.blurb}</p>
          </div>
        </header>

        {def.subs.length > 1 && (
          <div className="pc-tabs" role="group" aria-label={`${def.label} sections`}>
            {def.subs.map((s) => (
              <button key={s.id} type="button" className="pc-tab" aria-current={subs[room] === s.id ? 'page' : undefined} onClick={() => goSub(room, s.id)}>{s.label}</button>
            ))}
          </div>
        )}

        {ROOMS.map((r) => r.subs.map((s) => {
          const key = `${r.id}:${s.id}`;
          if (!seen.has(key)) return null;
          const active = r.id === room && subs[r.id] === s.id;
          return <div key={key} hidden={!active}>{s.render(refresh, rackKey)}</div>;
        }))}
      </main>
    </div>
  );
}
