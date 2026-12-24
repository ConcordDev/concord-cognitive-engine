'use client';

/** Restaurant: The Pass. Its records are the food domain's pass-* actions. No payments, and suppliers and guests are never contacted. */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import ThePass, { ROOMS, type Room } from '@/components/restaurant/ThePass';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

export default function RestaurantLensPage() {
  useLensNav('restaurant');
  const [room, setRoom] = useState<Room>('pass');
  const wanted = useSearchParams()?.get('room');
  const asked = ROOMS.find((r) => r.id === wanted)?.id;
  useEffect(() => { if (asked) setRoom(asked); }, [asked]);
  useLensCommand(ROOMS.map((r, i) => ({ id: `nav-${r.id}`, keys: String(i + 1), description: r.label, category: 'navigation' as const, action: () => setRoom(r.id) })), { lensId: 'restaurant' });
  return (
    <LensShell lensId="restaurant" asMain={false}>
      <ThePass room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="restaurant" hideWhenEmpty />
    </LensShell>
  );
}
