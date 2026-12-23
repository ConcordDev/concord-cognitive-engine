'use client';

/** Reality Anchor: the sensor journal that used to share a page with claim checking, which moved to Research. */

import Link from 'next/link';
import { Antenna } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { SensorGroundingPanel } from '@/components/grounding/SensorGroundingPanel';
import { useLensCommand } from '@/hooks/useLensCommand';

const toName = () => document.querySelector<HTMLElement>('[data-lens-theme] input')?.focus();

export default function SensorsPage() {
  useLensCommand([{ id: 'add-sensor', keys: 'n', description: 'Add a sensor', category: 'actions' as const, action: toName }], { lensId: 'grounding' });
  return (
    <LensShell lensId="grounding" asMain={false}>
      <NorthStarFrame lensId="grounding" crumb="Sensors" subtitle="Record readings from things you measure, and tie them to what you know." cta={{ label: 'Add a sensor', icon: Antenna, onClick: toName, title: 'Add a sensor (N)' }}>
        <p className="mb-6 text-sm text-zinc-400">Looking for claim checking? <Link className="underline" href="/lenses/research?tab=claims">It’s in Research, under Claims</Link>.</p>
        <SensorGroundingPanel />
      </NorthStarFrame>
    </LensShell>
  );
}
