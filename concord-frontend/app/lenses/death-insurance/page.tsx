'use client';

/** Death Insurance: the Sealed Envelope. Money is off, so the older pact and payout panels stay unmounted. */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import SealedEnvelope, { ROOMS, type Room } from '@/components/death-insurance/SealedEnvelope';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { plan: 'p', people: 'b', documents: 'd', wishes: 'w', review: 'k', others: 'o' };

export default function DeathInsurancePage() {
  useLensNav('death-insurance');
  const [room, setRoom] = useState<Room>('plan');
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'death-insurance' });
  return (
    <LensShell lensId="death-insurance" asMain={false}>
      <SealedEnvelope room={room} onRoomChange={setRoom} />
    </LensShell>
  );
}
