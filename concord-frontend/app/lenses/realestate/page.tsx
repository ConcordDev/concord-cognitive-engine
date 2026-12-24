'use client';

/** Real Estate: the Estate Agent Window. Buying, paying and sending offers are off; the older panels stay unmounted. */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import AgentWindow, { ROOMS, type Room } from '@/components/realestate/AgentWindow';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { listings: 'l', compare: 'c', places: 'p', viewings: 'v', offers: 'o', documents: 'd' };

export default function RealEstateLensPage() {
  useLensNav('realestate');
  const [room, setRoom] = useState<Room>('listings');
  // A link from another app says which home to open, and in which room.
  const q = useSearchParams(), home = q?.get('home') || null, asked = ROOMS.find(([id]) => id === q?.get('room'))?.[0] || (home ? 'listings' : undefined);
  useEffect(() => { if (asked) setRoom(asked); }, [asked, home]);
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'realestate' });
  return (
    <LensShell lensId="realestate" asMain={false}>
      <AgentWindow key={`${home}`} start={home} room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="realestate" hideWhenEmpty />
    </LensShell>
  );
}
