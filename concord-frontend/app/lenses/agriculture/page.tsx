'use client';

/** Agriculture: Field Rows. Schematic aerial from the operator's own
 * field records; older Farm Desk panels stay unmounted, records preserved. */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import FieldRows, { ROOMS, type Room } from '@/components/agriculture/FieldRows';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = {
  fields: 'f', crops: 'c', livestock: 'l', equipment: 'e',
  water: 'w', harvest: 'h', certifications: 'r', map: 'm',
};

export default function AgricultureLensPage() {
  useLensNav('agriculture');
  const [room, setRoom] = useState<Room>('fields');
  useLensCommand(
    ROOMS.map(([id, description]) => ({
      id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const,
      action: () => setRoom(id),
    })),
    { lensId: 'agriculture' },
  );
  return (
    <LensShell lensId="agriculture" asMain={false}>
      <FieldRows room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="agriculture" hideWhenEmpty />
    </LensShell>
  );
}
