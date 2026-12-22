'use client';

/**
 * Healthcare — one clinical ops desk (EHR / Epic Hyperspace shape).
 *
 * Single `active` union drives EpicShell nav. Welded artifact ModeTabs,
 * portal widgets, immunizations, and lookups live as panels under
 * components/healthcare/ (ClinicalArtifactsPanel + EpicSection router).
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  Calendar,
  ClipboardList,
  HeartPulse,
  LayoutDashboard,
  Pill,
  Stethoscope,
  Users,
} from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { ShellPreview } from '@/components/lens/ShellPreview';
import { MobileTabBar } from '@/components/mobile/MobileTabBar';
import { SubLensQuickNav } from '@/components/lens/SubLensQuickNav';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { EpicSection } from '@/components/healthcare/EpicSection';
import '@/components/healthcare/cabinet/cabinet.css';
import { cabinetFontVars } from '@/components/healthcare/cabinet/cabinetFonts';
import { MyHealth } from '@/components/healthcare/MyHealth';
import { PatientChartPanel } from '@/components/healthcare/PatientChartPanel';
import type { EpicNav } from '@/components/healthcare/EpicShell';

const COMMANDS: { id: EpicNav; keys: string; description: string }[] = [
  { id: 'dashboard', keys: 'g d', description: 'Clinical dashboard' },
  { id: 'patients', keys: 'p', description: 'Patients' },
  { id: 'chart', keys: 'c', description: 'Patient chart' },
  { id: 'encounters', keys: 'e', description: 'Encounters' },
  { id: 'schedule', keys: 's', description: 'Schedule' },
  { id: 'inbox', keys: 'i', description: 'Inbox' },
  { id: 'refills', keys: 'r', description: 'Refills' },
  { id: 'artifacts', keys: 'a', description: 'Records desk' },
  { id: 'actions', keys: 'g l', description: 'Lookups / actions' },
];

export default function HealthcareLensPage() {
  useLensNav('healthcare');
  useLensIdentity('healthcare');
  const [active, setActive] = useState<EpicNav>('dashboard');
  // My Health is the default. Clinic is the training/demo desk and sits behind a labelled switch.
  const [mode, setMode] = useState<'my' | 'clinic'>('my');
  const [chartFor, setChartFor] = useState<string | null>(null);
  useEffect(() => { try { if (localStorage.getItem('healthcare-mode') === 'clinic') setMode('clinic'); } catch { /* storage unavailable */ } }, []);
  const pickMode = (m: 'my' | 'clinic') => { setMode(m); setChartFor(null); try { localStorage.setItem('healthcare-mode', m); } catch { /* storage unavailable */ } };

  const go = useCallback((id: EpicNav) => setActive(id), []);

  useLensCommand(
    COMMANDS.map((c) => ({
      id: `hc-${c.id}`,
      keys: c.keys,
      description: c.description,
      category: 'navigation' as const,
      action: () => go(c.id),
    })),
    { lensId: 'healthcare' },
  );

  return (
    <LensShell lensId="healthcare" asMain={false}>

      <div data-lens-theme="healthcare" className={`space-y-4 ${cabinetFontVars}`}>
        <a href="#healthcare-main" className="sr-only focus:not-sr-only focus:ring-2 focus:ring-[var(--lens-accent)]">
          Skip to clinical ops
        </a>
        <ShellPreview lensId="healthcare" defaultOpen={true} />

        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-2 lg:px-3">
          <div className="min-w-0">
            <h1 className="mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Healthcare</h1>
          </div>
          <div className="flex min-w-0 max-w-full items-center gap-3 pt-2">
            <div role="group" aria-label="View" className="flex max-w-full overflow-hidden rounded border border-white/15 text-xs">
              <button onClick={() => pickMode('my')} aria-pressed={mode === 'my'} className={mode === 'my' ? 'bg-white/15 px-3 py-1.5 whitespace-nowrap text-white' : 'px-3 py-1.5 whitespace-nowrap text-gray-400 hover:text-white'}>My Health</button>
              <button onClick={() => pickMode('clinic')} aria-pressed={mode === 'clinic'} className={mode === 'clinic' ? 'bg-white/15 px-3 py-1.5 whitespace-nowrap text-white' : 'px-3 py-1.5 whitespace-nowrap text-gray-400 hover:text-white'}>Clinic (training and demos)</button>
            </div>
            <HeartPulse className="h-4 w-4 text-blue-300" aria-hidden />
          </div>
        </header>

        <main id="healthcare-main" className="min-w-0">
          {mode === 'clinic' ? (
            <EpicSection activeNav={active} onNavChange={go} />
          ) : chartFor ? (
            <div className="space-y-3">
              <button onClick={() => setChartFor(null)} className="text-xs text-gray-300 underline hover:text-white">← Back to My Health</button>
              <PatientChartPanel patientId={chartFor} role="my" />
            </div>
          ) : (
            <MyHealth onOpenChart={setChartFor} />
          )}
        </main>

        {/* No live feed, realtime panel or live indicator here: nothing on this lens is live, and a feed of unrelated items
            (an arXiv paper tagged healthcare) read as clinical content. */}
        <SubLensQuickNav lensId="healthcare" />

        <div className="border-t border-white/5 pt-3 text-center">
          <p className="text-[11px] text-zinc-500">
            Not a medical device. Not medical advice. Your records here are private to you. FDA drug
            labels come from openFDA; provider listings come from the public NPI registry.
          </p>
        </div>
      </div>

      {mode === 'clinic' ? (
        <MobileTabBar
          tabs={[
            { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
            { id: 'patients', label: 'Patients', icon: Users },
            { id: 'encounters', label: 'Visits', icon: ClipboardList },
            { id: 'schedule', label: 'Appts', icon: Calendar },
          ]}
          active={active}
          onSelect={(id) => go(id as EpicNav)}
        />
      ) : !chartFor && (
        <MobileTabBar
          tabs={[
            { id: 'mh-today', label: 'Today', icon: HeartPulse },
            { id: 'mh-meds', label: 'Medicines', icon: Pill },
            { id: 'mh-vax', label: 'Records', icon: Archive },
            { id: 'mh-person', label: 'More', icon: Activity },
          ]}
          active=""
          onSelect={(id) => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })}
        />
      )}
    </LensShell>
  );
}
