'use client';

/** Travel: the Steamer Trunk. Its records are the travel domain's trunk-* actions. Nothing is booked, sold or priced here. */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import TheTrunk, { ROOMS, type Room } from '@/components/travel/TheTrunk';
import SharedPage, { JoinPage } from '@/components/travel/trunk/SharedPage';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

export default function TravelLensPage() {
  useLensNav('travel');
  const [room, setRoom] = useState<Room>('trunk');
  const query = useSearchParams(), at = query?.get('at'), join = query?.get('join'), wanted = query?.get('room'), trip = query?.get('trip'), open = query?.get('open');
  const asked = ROOMS.find((r) => r.id === wanted)?.id;
  useEffect(() => { if (asked) setRoom(asked); }, [asked]);
  useLensCommand(ROOMS.map((r, i) => ({ id: `nav-${r.id}`, keys: String(i + 1), description: r.label, category: 'navigation' as const, action: () => setRoom(r.id) })), { lensId: 'travel' });
  return (
    <LensShell lensId="travel" asMain={false}>
      {at ? <SharedPage pageId={at} /> : join ? <JoinPage inviteId={join} /> : <><TheTrunk key={`${trip}${open}`} room={room} trip={trip} start={open} onRoomChange={setRoom} /><CrossLensRecentsPanel lensId="travel" hideWhenEmpty /></>}
    </LensShell>
  );
}
