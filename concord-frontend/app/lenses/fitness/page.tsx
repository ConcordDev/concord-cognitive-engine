'use client';

/** Fitness: the Platform. Its records are the fitness domain's floor-* actions. */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import ThePlatform, { ROOMS, type Room } from '@/components/fitness/ThePlatform';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

export default function FitnessLensPage() {
  useLensNav('fitness');
  const [room, setRoom] = useState<Room>('today');
  const query = useSearchParams(), wanted = query?.get('room'), open = query?.get('open'), take = query?.get('take'), asked = ROOMS.find((r) => r.id === wanted)?.id;
  useEffect(() => { if (asked) setRoom(asked); }, [asked]);
  useLensCommand(ROOMS.map((r, i) => ({ id: `nav-${r.id}`, keys: String(i + 1), description: r.label, category: 'navigation' as const, action: () => setRoom(r.id) })), { lensId: 'fitness' });
  return (
    <LensShell lensId="fitness" asMain={false}>
      <ThePlatform key={open || ''} room={room} open={open} take={take} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="fitness" hideWhenEmpty />
    </LensShell>
  );
}
