'use client';

/**
 * Housing: a Concordia screen (it sits with Careers and Garage under the game,
 * not under Real estate): claim land in a world, build a house, decorate, visit.
 * Screens live in panels; REST routes + land_claims.list_for_user preserved.
 */

import { useCallback, useState } from 'react';
import { Home, Compass, Hammer } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensCommand } from '@/hooks/useLensCommand';
import { MineHousesPanel } from '@/components/housing/MineHousesPanel';
import { VisitHousesPanel } from '@/components/housing/VisitHousesPanel';

type HousingView = 'mine' | 'visit';

const VIEWS: { id: HousingView; label: string; keys: string; hint: string; icon: typeof Home }[] = [
  { id: 'mine', label: 'My houses', keys: '1', hint: 'Claim land, place a building, decorate, lock the door', icon: Home },
  { id: 'visit', label: 'Visit', keys: '2', hint: 'Walk into public houses', icon: Compass },
];

export default function HousingLensPage() {
  const [active, setActive] = useState<HousingView>('mine');
  const [flash, setFlash] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const onFlash = useCallback((kind: 'ok' | 'err', msg: string) => {
    setFlash({ kind, msg });
    setTimeout(() => setFlash(null), 2500);
  }, []);

  useLensCommand(
    [
      ...VIEWS.map((v) => ({
        id: `housing-${v.id}`,
        keys: v.keys,
        description: v.label,
        category: 'navigation' as const,
        action: () => setActive(v.id),
      })),
      { id: 'housing-build', keys: 'n', description: 'Claim land and build', category: 'actions' as const, action: () => setActive('mine') },
    ],
    { lensId: 'housing' },
  );


  return (
    <LensShell lensId="housing" asMain={false}>
      <NorthStarFrame
        lensId="housing"
        crumb="Housing"
        subtitle="Your houses in Concordia: claim land in a world, place a building, decorate, lock the door."
        tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, keys: v.keys, hint: v.hint, icon: v.icon }))}
        activeTab={active}
        onTab={(id) => setActive(id as HousingView)}
        cta={{ label: 'Claim & build', icon: Hammer, onClick: () => setActive('mine'), title: 'Claim land and build (N)' }}
      >
        {/* FIX-housing-008: mobile bottom clearance so the room place
            controls can scroll clear of the fixed Claim & build CTA. */}
        <div data-testid="housing-content-clearance" className="pb-24 sm:pb-0">
          {flash && (
            <div
              role="status"
              className={`mb-4 rounded-xl px-3 py-2 text-[12px] ${flash.kind === 'ok' ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border border-rose-500/30 bg-rose-500/10 text-rose-200'}`}
            >
              {flash.msg}
            </div>
          )}
          {active === 'mine' ? (
            <MineHousesPanel flash={flash} onFlash={onFlash} />
          ) : (
            <VisitHousesPanel onFlash={onFlash} />
          )}
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
