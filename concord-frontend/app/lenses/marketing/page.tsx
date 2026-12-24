'use client';

/** Marketing: the Campaign Board. Nothing is posted, sent or bought from here; the older panels stay unmounted. */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import CampaignBoard, { ROOMS, type Room } from '@/components/marketing/CampaignBoard';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { campaigns: 'c', audience: 'a', content: 'w', results: 'r', budget: 'b' };

export default function MarketingLensPage() {
  useLensNav('marketing');
  const [room, setRoom] = useState<Room>('campaigns');
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'marketing' });
  return (
    <LensShell lensId="marketing" asMain={false}>
      <CampaignBoard room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="marketing" hideWhenEmpty />
    </LensShell>
  );
}
