'use client';

/**
 * Aviation: The Kneeboard Chart. Schematic chart from saved plans with
 * sourced coordinates. The earlier tools are in the Flight bag room
 * (AviationTools.tsx). Nothing here files with ATC.
 */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import KneeboardChart, { ROOMS, type Room } from '@/components/aviation/KneeboardChart';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = {
  chart: 'c', briefing: 'b', aircraft: 'a', logbook: 'l', currency: 'u', traffic: 't', tools: 'f',
};

export default function AviationLensPage() {
  useLensNav('aviation');
  const [room, setRoom] = useState<Room>('chart');
  useLensCommand(
    ROOMS.map(([id, description]) => ({
      id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const,
      action: () => setRoom(id),
    })),
    { lensId: 'aviation' },
  );
  return (
    <LensShell lensId="aviation" asMain={false}>
      <KneeboardChart room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="aviation" hideWhenEmpty />
    </LensShell>
  );
}
