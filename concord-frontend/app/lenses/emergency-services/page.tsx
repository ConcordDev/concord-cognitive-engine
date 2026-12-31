'use client';

/**
 * Public Safety — The Dispatch Board. Calm coordination board from
 * real incident/unit records. The earlier tools are in the Analysis
 * room (EmergencyServicesTools.tsx). Not an official emergency service
 * — in an emergency call 911; dispatch here sends no page or radio
 * call.
 */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import DispatchBoard, { ROOMS, type Room } from '@/components/emergency-services/DispatchBoard';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = {
  board: 'b', incidents: 'i', units: 'u', triage: 't',
  timeline: 'l', readiness: 'r', quakes: 'q', tools: 'a',
};

export default function EmergencyServicesLensPage() {
  useLensNav('emergency-services');
  const [room, setRoom] = useState<Room>('board');
  useLensCommand(
    ROOMS.map(([id, description]) => ({
      id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const,
      action: () => setRoom(id),
    })),
    { lensId: 'emergency-services' },
  );
  return (
    <LensShell lensId="emergency-services" asMain={false}>
      <DispatchBoard room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="emergency-services" hideWhenEmpty />
    </LensShell>
  );
}
