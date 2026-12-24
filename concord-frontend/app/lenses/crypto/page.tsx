'use client';

/** Crypto: the Coin Cabinet. Nothing is bought, sold or sent from here; the older panels stay unmounted. */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import CoinCabinet, { ROOMS, type Room } from '@/components/crypto/CoinCabinet';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';

const KEY: Record<Room, string> = { holdings: 'c', chart: 'p', wallets: 'w', alerts: 'a', approvals: 'o', activity: 'h' };

export default function CryptoLensPage() {
  useLensNav('crypto');
  const [room, setRoom] = useState<Room>('holdings');
  useLensCommand(ROOMS.map(([id, description]) => ({ id: `nav-${id}`, keys: KEY[id], description, category: 'navigation' as const, action: () => setRoom(id) })), { lensId: 'crypto' });
  return (
    <LensShell lensId="crypto" asMain={false}>
      <CoinCabinet room={room} onRoomChange={setRoom} />
      <CrossLensRecentsPanel lensId="crypto" hideWhenEmpty />
    </LensShell>
  );
}
