'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { GCalSection } from '@/components/calendar/GCalSection';
import { TimezoneTools } from '@/components/calendar/TimezoneTools';
import { ScheduleAnalyzer } from '@/components/calendar/ScheduleAnalyzer';
import { AppointmentSchedules } from '@/components/calendar/AppointmentSchedules';
import { CalendarParityHub } from '@/components/calendar/CalendarParityHub';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { CalendarActionPanel } from '@/components/calendar/CalendarActionPanel';
import { CalendarGridWorkbench } from '@/components/calendar/CalendarGridWorkbench';
import { PipingProvider } from '@/components/panel-polish';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import '@/components/calendar/almanac.css';
import { almanacFontVars } from '@/components/calendar/almanacFonts';

/**
 * Calendar lens, per docs/lens-northstar/08: the month grid is the page.
 * The other tools (Google sync, booking pages, sharing, conflicts,
 * timezones, scheduler) are full views reached from a quiet "More" menu.
 */
export type CalendarView = 'calendar' | 'google' | 'book' | 'sync' | 'analyze' | 'tools' | 'bench';

const SECONDARY: { id: Exclude<CalendarView, 'calendar'>; label: string; key?: string }[] = [
  { id: 'google', label: 'Google + tasks', key: 'O' },
  { id: 'book', label: 'Booking pages', key: 'B' },
  { id: 'sync', label: 'Sync & share', key: 'S' },
  { id: 'analyze', label: 'Conflicts', key: 'C' },
  { id: 'tools', label: 'Timezones' },
  { id: 'bench', label: 'Scheduler' },
];

function MoreMenu({ onPick, dark, onToggleDark }: { onPick: (v: CalendarView) => void; dark: boolean; onToggleDark: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="text-[14px] font-medium transition-colors hover:opacity-70"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        More
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-52 rounded-xl border p-1 shadow-2xl" style={{ background: 'var(--alm-surface)', borderColor: 'var(--alm-lines)' }}>
          {SECONDARY.map((v) => (
            <button
              key={v.id}
              role="menuitem"
              type="button"
              onClick={() => { setOpen(false); onPick(v.id); }}
              className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--alm-hover)]"
            >
              <span className="flex-1">{v.label}</span>
              {v.key && <kbd className="font-mono text-[11px] text-lattice-muted">{v.key}</kbd>}
            </button>
          ))}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggleDark(); }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--alm-hover)]">
            <span className="flex-1">{dark ? 'Buff paper' : 'Dark paper'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function CalendarLensPage() {
  useLensNav('calendar');
  useLensIdentity('calendar');
  const [activeView, setActive] = useState<CalendarView>('calendar');
  // The Almanac carries its own paper: buff light by default even though
  // the app chrome is dark; dark paper is the reader's in-lens choice.
  const [darkPaper, setDarkPaper] = useState(false);

  useLensCommand(
    [
      { id: 'cal-grid', keys: 'g', description: 'Calendar grid', category: 'navigation', action: () => setActive('calendar') },
      { id: 'cal-google', keys: 'o', description: 'Google + tasks', category: 'navigation', action: () => setActive('google') },
      { id: 'cal-book', keys: 'b', description: 'Booking pages', category: 'navigation', action: () => setActive('book') },
      { id: 'cal-sync', keys: 's', description: 'Sync & share', category: 'navigation', action: () => setActive('sync') },
      { id: 'cal-analyze', keys: 'c', description: 'Conflicts', category: 'navigation', action: () => setActive('analyze') },
    ],
    { lensId: 'calendar' },
  );

  const secondary = SECONDARY.find((v) => v.id === activeView);

  return (
    <LensShell lensId="calendar" asMain={false}>
      <div data-lens-theme="calendar" className={`almanac ${darkPaper ? 'almanac-dark' : ''} ${almanacFontVars} flex min-h-[calc(100vh-4rem)] flex-col`}>
        {activeView === 'calendar' ? (
          <CalendarGridWorkbench headerExtra={<MoreMenu onPick={setActive} dark={darkPaper} onToggleDark={() => setDarkPaper((d) => !d)} />} onNavigate={setActive} />
        ) : (
          <div className="px-8 pt-4 pb-8">
            <button
              type="button"
              onClick={() => setActive('calendar')}
              className="inline-flex items-center gap-1.5 text-[14px] text-lattice-muted transition-colors hover:text-zinc-200"
            >
              <ArrowLeft className="h-4 w-4" />
              Calendar
            </button>
            <h1 className="alm-title mt-2 mb-6 text-[2.25rem] leading-tight">{secondary?.label}</h1>
            {activeView === 'google' && <GCalSection />}
            {activeView === 'book' && <AppointmentSchedules />}
            {activeView === 'sync' && <CalendarParityHub onUseFreeTime={() => setActive('calendar')} />}
            {activeView === 'analyze' && <ScheduleAnalyzer />}
            {activeView === 'tools' && <TimezoneTools />}
            {activeView === 'bench' && (
              <div className="space-y-3">
                <LensFeedButton domain="calendar" />
                <PipingProvider>
                  <CalendarActionPanel />
                </PipingProvider>
              </div>
            )}
          </div>
        )}
      </div>
    </LensShell>
  );
}
