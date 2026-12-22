'use client';

/**
 * Organ — one ChartHop + Concord self-model app.
 *
 * Single view union (designer | analysis | self-model | anatomy). Accordion
 * booleans for OrgDesigner/AnatomyExplorer are folded into active. Page is a
 * thin shell.
 */

import { useEffect, useMemo, useState, type ComponentType } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Heart, BookOpen } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { SelfModelPanel } from '@/components/organ/SelfModelPanel';
import { AnatomyExplorer } from '@/components/organ/AnatomyExplorer';

type OrganView = 'self-model' | 'anatomy';

const VIEWS: { id: OrganView; label: string; keys: string; hint: string; icon: typeof Heart }[] = [
  { id: 'self-model', label: 'Self-model', keys: '1', hint: 'Concord organ registry', icon: Heart },
  { id: 'anatomy', label: 'Anatomy', keys: '2', hint: 'Wikipedia reference', icon: BookOpen },
];

const PANELS: Record<OrganView, ComponentType> = {
  'self-model': SelfModelPanel,
  anatomy: AnatomyExplorer,
};

export default function OrganLensPage() {
  useLensNav('organ');
  const { alerts: realtimeAlerts, isLive, lastUpdated } = useRealtimeLens('organ');
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState<OrganView>('self-model');

  // Org design (org chart, headcount plans, comp rollup) lives in HR's Back Office on the one
  // employee store. Old links to the designer or analysis views go there.
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('view');
    if (v === 'anatomy') setActive('anatomy');
    if (v === 'designer' || v === 'analysis') window.location.replace(`/lenses/hr?room=office&sub=${v === 'analysis' ? 'orgcheck' : 'org'}`);
  }, []);

  useLensCommand(
    [
      ...VIEWS.map((v) => ({
        id: `view-${v.id}`,
        keys: v.keys,
        description: `${v.label} — ${v.hint}`,
        category: 'navigation' as const,
        action: () => setActive(v.id),
      })),
      { id: 'organ-grid', keys: 'v', description: 'Self-model grid view', category: 'view' as const, action: () => setActive('self-model') },
      { id: 'organ-timeline', keys: 'g', description: 'Self-model timeline view', category: 'view' as const, action: () => setActive('self-model') },
    ],
    { lensId: 'organ' },
  );

  const Panel = PANELS[active];
  const motionProps = useMemo(
    () => (reduceMotion
      ? { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 1 }, transition: { duration: 0 } }
      : {
          initial: { opacity: 0, y: 8 },
          animate: { opacity: 1, y: 0 },
          exit: { opacity: 0, y: -6 },
          transition: { duration: 0.16 },
        }),
    [reduceMotion],
  );

  return (
    <LensShell lensId="organ" asMain={false}>

      <DepthBadge lensId="organ" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="organ"
        crumb="Organ"
        subtitle="Concord's own self-model organ registry and anatomy reference"
        actions={
          <>
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            {/* FIX-organ-002: the .dtu export carries the caller’s own lens records — with an empty payload the button loads them itself. The realtime feed is not the user’s data. */}
            <DTUExportButton domain="organ" data={{}} compact />
            {realtimeAlerts.length > 0 && (
              <span className="rounded bg-yellow-500/10 px-2 py-0.5 text-xs text-yellow-400">
                {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
              </span>
            )}
          </>
        }
        tabs={VIEWS}
        activeTab={active}
        onTab={(id) => setActive(id as OrganView)}
        tabsLabel="Organ views"
        cta={{ label: 'Open self-model', icon: Heart, onClick: () => setActive('self-model'), title: 'Concord organ registry' }}
      >
        <p className="mt-3 rounded border border-white/10 px-3 py-2 text-sm" role="note">
          Org design (org chart, headcount plans, comp rollup) moved to <Link href="/lenses/hr?room=office&sub=org" className="underline">HR, Back Office</Link>, where it works on the same people as the time clock and pay.
        </p>
        <AnimatePresence mode="wait">
          <motion.div key={active} {...motionProps} className="pt-4">
            <Panel />
          </motion.div>
        </AnimatePresence>
      </NorthStarFrame>
    </LensShell>
  );
}
