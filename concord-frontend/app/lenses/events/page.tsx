'use client';

/** Events: the Box Office. Its records are the events domain's box-* actions. No ticket money is taken here. */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import TheBoxOffice, { ROOMS, type Room } from '@/components/events/TheBoxOffice';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

export default function EventsLensPage() {
  useLensNav('events');
  const [room, setRoom] = useState<Room>('lobby');
  const query = useSearchParams(), wanted = query?.get('room'), event = query?.get('event'), open = query?.get('open'), asked = ROOMS.find((r) => r.id === wanted)?.id;
  useEffect(() => { if (asked) setRoom(asked); }, [asked]);
  useLensCommand(ROOMS.map((r, i) => ({ id: `nav-${r.id}`, keys: String(i + 1), description: r.label, category: 'navigation' as const, action: () => setRoom(r.id) })), { lensId: 'events' });
  return (
    <LensShell lensId="events" asMain={false}>
      <TheBoxOffice key={`${event}${open}`} room={room} event={event} start={open} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="events" hideWhenEmpty />
    </LensShell>
  );
}
