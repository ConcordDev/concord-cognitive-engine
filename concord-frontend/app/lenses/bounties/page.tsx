'use client';

/** Bounties: the Commission Board. Rewards are not open, so the older reward and staking panels stay unmounted. */
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import CommissionBoard, { ROOMS, type Room } from '@/components/bounties/CommissionBoard';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { board: 'b', mine: 'm', milestones: 's', disputes: 'd', finished: 'f', post: 'n' };

export default function BountiesLensPage() {
  useLensNav('bounties');
  const [room, setRoom] = useState<Room>('board');
  const start = useSearchParams()?.get('commission') || null;
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'bounties' });
  return (
    <LensShell lensId="bounties" asMain={false}>
      <CommissionBoard room={room} onRoomChange={setRoom} start={start} />
      <CrossLensRecentsPanel lensId="bounties" hideWhenEmpty />
    </LensShell>
  );
}
