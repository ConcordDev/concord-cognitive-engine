'use client';

/** Real Estate: the Estate Agent Window. Buying, paying and sending offers are off; the older panels stay unmounted. */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import AgentWindow, { ROOMS, type Room } from '@/components/realestate/AgentWindow';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { listings: 'l', compare: 'c', places: 'p', viewings: 'v', offers: 'o', documents: 'd' };

export default function RealEstateLensPage() {
  useLensNav('realestate');
  const [room, setRoom] = useState<Room>('listings');
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'realestate' });
  return (
    <LensShell lensId="realestate" asMain={false}>
      <AgentWindow room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="realestate" hideWhenEmpty />
    </LensShell>
  );
}
