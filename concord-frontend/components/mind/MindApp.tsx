'use client';

/**
 * MindApp — one place for mood, journal, practice and help. Five places:
 * Today (a check-in), Journal (journal + worksheets), Practise (timed sit,
 * breathing, library, courses, sounds), Patterns (calendar, mood, sleep,
 * factors, report) and Help (crisis lines, safety plan, things to try).
 *
 * Every place stays mounted (hidden when not active) so a running sit, a
 * half-written journal entry or a worksheet in progress survives a switch.
 * Get help now is in the header on every place.
 */

import { useCallback, useEffect, useState } from 'react';
import { Sun, BookOpen, Wind, LineChart, LifeBuoy } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensCommand } from '@/hooks/useLensCommand';
import { lensRun } from '@/lib/api/client';
import { GetHelpNow } from '@/components/mind/GetHelpNow';
import { CheckIn } from '@/components/mind/CheckIn';
import { JournalPanel } from '@/components/mind/JournalPanel';
import { WorksheetsPanel } from '@/components/mind/WorksheetsPanel';
import { PractisePlayer, type PractisePreset } from '@/components/mind/PractisePlayer';
import { SitHistory } from '@/components/mind/SitHistory';
import { CopingPanel } from '@/components/mind/CopingPanel';
import { BreathingVisual } from '@/components/meditation/BreathingVisual';
import { MeditationStudio } from '@/components/meditation/MeditationStudio';
import { CoursesPanel } from '@/components/meditation/CoursesPanel';
import { SoundscapePlayer } from '@/components/meditation/SoundscapePlayer';
import { InsightsPanel } from '@/components/meditation/InsightsPanel';
import { PatternsPanel } from '@/components/mind/PatternsPanel';
import { WeatherInside } from '@/components/mind/WeatherInside';
import { MhMoodPanel } from '@/components/mental-health/MhMoodPanel';
import { MhSleepPanel } from '@/components/mental-health/MhSleepPanel';
import { MhFactorsPanel } from '@/components/mental-health/MhFactorsPanel';
import { MhRemindersPanel } from '@/components/mental-health/MhRemindersPanel';
import { MhReportPanel } from '@/components/mental-health/MhReportPanel';
import { ScreenersPanel } from '@/components/mind/ScreenersPanel';
import './cairn/cairn.css';
import { cairnFontVars } from './cairn/cairnFonts';
import './cairn/scene.css';
import './room/room.css';
import { CairnScene } from './cairn/CairnScene';
import { MhSafetyPlanPanel } from '@/components/mental-health/MhSafetyPlanPanel';
import { MhCompanionPanel } from '@/components/mental-health/MhCompanionPanel';
import { CrisisPanel } from '@/components/mental-health/CrisisPanel';
import { MentalHealthActionPanel } from '@/components/mental-health/MentalHealthActionPanel';
import { MedlinePlusPanel } from '@/components/health/MedlinePlusPanel';

export type MindPlace = 'today' | 'journal' | 'practise' | 'patterns' | 'help';

const PLACES: { id: MindPlace; label: string; keys: string; icon: typeof Sun }[] = [
  { id: 'today', label: 'Today', keys: '1', icon: Sun },
  { id: 'journal', label: 'Journal', keys: '2', icon: BookOpen },
  { id: 'practise', label: 'Practise', keys: '3', icon: Wind },
  { id: 'patterns', label: 'Patterns', keys: '4', icon: LineChart },
  { id: 'help', label: 'Help', keys: '5', icon: LifeBuoy },
];

function Sub<T extends string>({ label, items, value, onChange }: { label: string; items: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="mn-sub">
      {items.map((i) => (
        <button key={i.id} aria-pressed={value === i.id} onClick={() => onChange(i.id)}
          className="mn-pebble">{i.label}</button>
      ))}
    </div>
  );
}

export function MindApp() {
  const [place, setPlace] = useState<MindPlace>('today');
  const [writing, setWriting] = useState<'journal' | 'worksheets'>('journal');
  const [practise, setPractise] = useState<'sit' | 'breathe' | 'library' | 'courses' | 'sounds' | 'foryou' | 'history'>('sit');
  const [patterns, setPatterns] = useState<'overview' | 'weather' | 'mood' | 'sleep' | 'factors' | 'checkups' | 'report'>('overview');
  const [help, setHelp] = useState<'lines' | 'plan' | 'try' | 'talk' | 'lookup'>('lines');
  const [preset, setPreset] = useState<PractisePreset | null>(null);
  const [tick, setTick] = useState(0);
  // Stable on purpose: panels list this in their effect deps, so a new function each render makes them refetch forever.
  const bump = useCallback(() => setTick((t) => t + 1), []);

  // Bring any rows kept in the older Meditation / Wellness stores into the
  // one store. Safe to repeat: rows already copied are skipped.
  // `copied` tells the history list to read again once the copy is done.
  const [copied, setCopied] = useState(0);
  useEffect(() => { void lensRun('mental-health', 'mind-migrate', {}).finally(() => setCopied((n) => n + 1)); }, [tick]);

  useLensCommand(PLACES.map((p) => ({
    id: `mind-${p.id}`, keys: p.keys, description: p.label, category: 'navigation' as const, action: () => setPlace(p.id),
  })), { lensId: 'mental-health' });

  const beginPractise = (p: PractisePreset) => { setPreset(p); setPractise('sit'); };
  const hid = (on: boolean) => (on ? undefined : true);

  return (
    <LensShell lensId="mental-health" asMain={false}>
      <NorthStarFrame
        lensId="mental-health"
        crumb="Mind"
        subtitle="Check in, write, practise and see your patterns. For self-reflection, not treatment."
        actions={<GetHelpNow />}
        tabs={PLACES.map((p) => ({ id: p.id, label: p.label, icon: p.icon, keys: p.keys }))}
        activeTab={place}
        onTab={(id) => setPlace(id as MindPlace)}
        tabsLabel="Mind places"
      >
        <div data-lens-theme="mind" className={`space-y-4 pb-28 ${cairnFontVars}`}>
          <p role="note" className="text-xs opacity-80">
            Private to you. Not medical advice or treatment. In danger now, call your local emergency number.
          </p>

          {/* On a phone the check-in comes first, above the cairn, so it is on the first screen. */}
          <div data-place="today" hidden={hid(place === 'today')}>
           <div className="flex flex-col gap-6">
            <div className="order-2 sm:order-1"><CairnScene refreshKey={tick} /></div>
            <div className="order-1 mx-auto w-full max-w-2xl space-y-4 sm:order-2" data-testid="mind-checkin-block">
              <h2 className="text-2xl font-semibold">How are you right now?</h2>
              <CheckIn onSaved={bump} />
              <p className="text-sm opacity-80">One small thing: drink a glass of water, then look out a window for a minute.</p>
            </div>
            <div className="order-3"><MhRemindersPanel /></div>
           </div>
          </div>

          <div data-place="journal" hidden={hid(place === 'journal')}>
            <Sub label="Writing" value={writing} onChange={setWriting} items={[{ id: 'journal', label: 'Journal' }, { id: 'worksheets', label: 'Worksheets' }]} />
            <div hidden={hid(writing === 'journal')}><JournalPanel /></div>
            <div hidden={hid(writing === 'worksheets')}><WorksheetsPanel /></div>
          </div>

          <div data-place="practise" hidden={hid(place === 'practise')}>
            <Sub label="Practise" value={practise} onChange={setPractise} items={[
              { id: 'sit', label: 'Timed sit' }, { id: 'breathe', label: 'Breathing' }, { id: 'library', label: 'Library' },
              { id: 'courses', label: 'Courses' }, { id: 'sounds', label: 'Sounds' }, { id: 'foryou', label: 'For you' }, { id: 'history', label: 'Past sits' },
            ]} />
            <div hidden={hid(practise === 'sit')}><PractisePlayer preset={preset} onPresetExit={() => { setPreset(null); setPractise('courses'); }} onLogged={bump} /></div>
            <div hidden={hid(practise === 'breathe')}><BreathingVisual onPractice={bump} /></div>
            <div hidden={hid(practise === 'library')}><MeditationStudio onPractice={bump} /></div>
            <div hidden={hid(practise === 'courses')}><CoursesPanel onPractice={bump} onPractise={beginPractise} /></div>
            <div hidden={hid(practise === 'sounds')}><SoundscapePlayer /></div>
            <div hidden={hid(practise === 'foryou')}><InsightsPanel onPlayed={bump} /></div>
            <div hidden={hid(practise === 'history')}><SitHistory refreshKey={copied} onChange={bump} /></div>
          </div>

          <div data-place="patterns" hidden={hid(place === 'patterns')}>
            <Sub label="Patterns" value={patterns} onChange={setPatterns} items={[
              { id: 'overview', label: 'Overview' }, { id: 'weather', label: 'Weather inside' }, { id: 'mood', label: 'Mood log' }, { id: 'sleep', label: 'Sleep' },
              { id: 'factors', label: 'Your factors' }, { id: 'checkups', label: 'Check-ups' }, { id: 'report', label: 'Report' },
            ]} />
            <div hidden={hid(patterns === 'overview')}><PatternsPanel key={tick} /></div>
            <div hidden={hid(patterns === 'weather')}><WeatherInside key={tick} /></div>
            <div hidden={hid(patterns === 'mood')}><MhMoodPanel onChange={bump} /></div>
            <div hidden={hid(patterns === 'sleep')}><MhSleepPanel onChange={bump} /></div>
            <div hidden={hid(patterns === 'factors')}><MhFactorsPanel onChange={bump} /></div>
            <div hidden={hid(patterns === 'checkups')}><ScreenersPanel /></div>
            <div hidden={hid(patterns === 'report')}><MhReportPanel /></div>
          </div>

          <div data-place="help" hidden={hid(place === 'help')} className="hp-room">
            <h2 className="hp-lead">You don&apos;t have to carry this alone.</h2>
            <p className="hp-sub">Crisis lines are first, because they matter most. The rest is here when you want it.</p>
            <Sub label="Help" value={help} onChange={setHelp} items={[
              { id: 'lines', label: 'Crisis lines' }, { id: 'plan', label: 'Safety plan' }, { id: 'try', label: 'Things to try' },
              { id: 'talk', label: 'Talk it through' }, { id: 'lookup', label: 'Look it up' },
            ]} />
            <div hidden={hid(help === 'lines')}><CrisisPanel /></div>
            <div hidden={hid(help === 'plan')}><MhSafetyPlanPanel /></div>
            <div hidden={hid(help === 'try')}><CopingPanel /></div>
            <div hidden={hid(help === 'talk')}><MhCompanionPanel /></div>
            <div hidden={hid(help === 'lookup')}><MentalHealthActionPanel /><MedlinePlusPanel /></div>
          </div>
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
