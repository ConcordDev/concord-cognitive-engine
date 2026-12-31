'use client';

/**
 * Defense — Military Operations & Readiness. Battalion staff board
 * from operator-entered records. The earlier tools are in the Analysis
 * room (DefenseTools.tsx). Planning aid — not an official command
 * system; do not enter classified information.
 */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import BattalionBoard, { ROOMS, type Room } from '@/components/defense/BattalionBoard';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = {
  dashboard: 'd', units: 'u', personnel: 'p', equipment: 'e', training: 't',
  orders: 'o', logistics: 'l', intelligence: 'i', contracts: 'c', tools: 'a',
};

export default function DefenseLensPage() {
  useLensNav('defense');
  const [room, setRoom] = useState<Room>('dashboard');
  useLensCommand(
    ROOMS.map(([id, description]) => ({
      id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const,
      action: () => setRoom(id),
    })),
    { lensId: 'defense' },
  );
  return (
    <LensShell lensId="defense" asMain={false}>
      <BattalionBoard room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="defense" hideWhenEmpty />
    </LensShell>
  );
}
