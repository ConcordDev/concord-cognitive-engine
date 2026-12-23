'use client';

/** Insurance: the Policy Folder. Records only; the old quote, scoring and agency panels stay unmounted while money and advice are off. */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import PolicyFolder, { ROOMS, type Room } from '@/components/insurance/PolicyFolder';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { cover: 'v', policies: 'p', claims: 'c', documents: 'd', belongings: 'b', renewals: 'r' };

export default function InsuranceLensPage() {
  useLensNav('insurance');
  useLensIdentity('insurance');
  const [room, setRoom] = useState<Room>('cover');
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'insurance' });
  return (
    <LensShell lensId="insurance" asMain={false}>
      <div data-lens-theme="insurance">
        <PolicyFolder room={room} onRoomChange={setRoom} />
        <CrossLensRecentsPanel lensId="insurance" hideWhenEmpty />
      </div>
    </LensShell>
  );
}
