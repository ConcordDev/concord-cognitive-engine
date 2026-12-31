'use client';

/**
 * Agriculture: Field Rows. Schematic aerial from the operator's own
 * field records. The earlier tools are in the Planner room
 * (AgricultureTools.tsx).
 */
import { useState, type ComponentProps } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import LiveFeed from '@/components/lens/LiveFeed';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import FieldRows, { ROOMS, type Room } from '@/components/agriculture/FieldRows';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = {
  fields: 'f', crops: 'c', livestock: 'l', equipment: 'e',
  water: 'w', harvest: 'h', certifications: 'r', map: 'm', tools: 'p',
};

export default function AgricultureLensPage() {
  useLensNav('agriculture');
  const [room, setRoom] = useState<Room>('fields');
  const { latestData: realtimeData, isLive, lastUpdated } = useRealtimeLens('agriculture');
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
      {room === 'fields' && (
        <div className="mx-auto mt-4 max-w-6xl px-4">
          {/* USDA AMS + USDA Press wire, the same live feed the old Ops desk showed. */}
          <LiveFeed
            articles={
              (realtimeData as { articles?: Array<Record<string, unknown>> } | null)?.articles as ComponentProps<
                typeof LiveFeed
              >['articles']
            }
            domain="agriculture"
            isLive={isLive}
            lastUpdated={lastUpdated}
            limit={10}
          />
        </div>
      )}
      <CrossLensRecentsPanel lensId="agriculture" hideWhenEmpty />
    </LensShell>
  );
}
