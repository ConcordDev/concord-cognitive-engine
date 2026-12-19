'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { HouseholdHome } from '@/components/household/HouseholdHome';

/** The one door for Home: household, house projects, DIY and kids are rooms inside it.
 *  /lenses/home-improvement, /lenses/diy and /lenses/parenting redirect here with ?room=. */
function Door() {
  const room = useSearchParams().get('room') ?? undefined;
  return <HouseholdHome initialRoom={room} />;
}

export default function HouseholdLensPage() {
  return (
    <LensShell lensId="household" asMain={false}>
      <Suspense fallback={null}>
        <Door />
      </Suspense>
    </LensShell>
  );
}
