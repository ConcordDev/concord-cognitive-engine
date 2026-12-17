'use client';

/**
 * HR: north-star chrome over a real BambooHR/Rippling-parity HRIS. The ~50
 * `hr` macros are surfaced by purpose-built sections: `HrHrisSection` (11-tab
 * HRIS workbench), `HrActionPanel` (people-ops calculators) and the BLS labor
 * data explorer + wage forecast. No separate CRUD store, no macro-button wall.
 */

import { useCallback, useEffect, useState } from 'react';
import { Users, Calculator, LineChart, UserPlus } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { HrHrisSection } from '@/components/hr/HrHrisSection';
import { HrActionPanel } from '@/components/hr/HrActionPanel';
import { HrWorkerHome } from '@/components/hr/HrWorkerHome';
import { lensRun } from '@/lib/api/client';
import { BlsSeriesExplorer } from '@/components/hr/BlsSeriesExplorer';
import { BlsWageForecast } from '@/components/hr/BlsWageForecast';
import { PipingProvider } from '@/components/panel-polish';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';

type View = 'people' | 'calc' | 'bls';

const VIEWS: { id: View; label: string; keys: string; hint: string; icon: typeof Users }[] = [
  { id: 'people', label: 'People hub', keys: 'g p', hint: 'Records, org chart, time off, payroll, benefits, recruiting, learning', icon: Users },
  { id: 'calc', label: 'Calculators', keys: 'g c', hint: 'Turnover, interview scorecard, time off balance', icon: Calculator },
  { id: 'bls', label: 'Labour data', keys: 'g w', hint: 'US Bureau of Labor Statistics series and wage forecast', icon: LineChart },
];

type Mode = 'checking' | 'worker' | 'owner';

export default function HRLensPage() {
  useLensNav('hr');
  const [mode, setMode] = useState<Mode>('checking');
  const [inviteError, setInviteError] = useState<string | null>(null);

  // A worker opens an invite link (?invite=token), or returns to a page that is
  // already linked to their record. Anyone else gets the owner's hub.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = new URLSearchParams(window.location.search).get('invite');
        if (token) {
          const c = await lensRun('hr', 'worker-claim-invite', { token });
          const res = c.data?.result;
          if (c.data?.ok === false || res?.ok === false) {
            if (!cancelled) setInviteError(res?.message || res?.error || c.data?.error || 'This invite link did not work.');
          } else {
            window.history.replaceState(null, '', window.location.pathname);
          }
        }
        const me = await lensRun('hr', 'me-summary', {});
        if (!cancelled) setMode(me.data?.ok && me.data?.result?.profile ? 'worker' : 'owner');
      } catch {
        if (!cancelled) setMode('owner');
      }
    })();
    return () => { cancelled = true; };
  }, []);
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('hr');
  const [view, setView] = useState<View>('people');

  const addPerson = useCallback(() => {
    setView('people');
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>('[data-lens-theme="hr"] input:not([type="file"]), [data-lens-theme="hr"] textarea');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    });
  }, []);

  useLensCommand(
    [
      ...VIEWS.map((v) => ({
        id: `view-${v.id}`,
        keys: v.keys,
        description: v.label,
        category: 'navigation' as const,
        action: () => setView(v.id),
      })),
      { id: 'hr-add-person', keys: 'n', description: 'Add a person', category: 'actions' as const, action: addPerson },
    ],
    { lensId: 'hr' },
  );


  if (mode === 'checking') {
    return <LensShell lensId="hr" asMain={false}><div className="p-8 text-center text-sm text-zinc-400" role="status">Loading…</div></LensShell>;
  }
  if (mode === 'worker') {
    return <LensShell lensId="hr" asMain={false}><div className="p-4"><HrWorkerHome /></div></LensShell>;
  }

  return (
    <LensShell lensId="hr" asMain={false}>
      {inviteError && <div role="alert" className="m-4 rounded-lg border border-rose-900/50 bg-rose-950/40 px-3 py-2 text-sm text-rose-300">{inviteError}</div>}

      <NorthStarFrame
        lensId="hr"
        crumb="Human Resources"
        subtitle="People, time off, payroll, benefits, recruiting, learning and compliance."
        actions={
          <>
            {/* No LiveIndicator: the lens declares a simulated tier in its
                manifest, and a LIVE pill beside that banner contradicts it
                (HR F1). The tier declaration itself is the shared F-G flip. */}
            <DTUExportButton domain="hr" data={{}} compact />
          </>
        }
        tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, keys: v.keys, hint: v.hint, icon: v.icon }))}
        activeTab={view}
        onTab={(id) => setView(id as View)}
        cta={{ label: 'Add a person', icon: UserPlus, onClick: addPerson, title: 'Add a person (N)' }}
      >
        {view === 'people' && <HrHrisSection />}
        {view === 'calc' && (
          <PipingProvider>
            <HrActionPanel />
          </PipingProvider>
        )}
        {view === 'bls' && (
          <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111] p-5">
            <BlsSeriesExplorer />
            <div className="border-t border-white/10 pt-4">
              <BlsWageForecast />
            </div>
          </section>
        )}

        <div className="mt-6">
          <RealtimeDataPanel domain="hr" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
