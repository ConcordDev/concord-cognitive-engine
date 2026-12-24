'use client';

/** Accounting: the Day Book. One set of double entries and the pages you read it by. */
import { useEffect, useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensNav } from '@/hooks/useLensNav';
import DayBook, { type DayBookRoom } from '@/components/accounting/DayBook';
import AccountingWorkbench from '@/components/accounting/AccountingWorkbench';

const KEYS: [DayBookRoom, string, string][] = [['entries', 'e', 'Entries'], ['owed', 'i', 'Invoices and bills'], ['reconcile', 'r', 'Reconcile'], ['reports', 'p', 'Reports'], ['taxpack', 't', 'Tax pack'], ['books', 'b', 'Books'], ['more', 'm', 'More tools']];

export default function AccountingLensPage() {
  useLensNav('accounting');
  useLensIdentity('accounting');
  const [room, setRoom] = useState<DayBookRoom>('entries');
  const [invoice, setInvoice] = useState<string | null>(null);
  const [bill, setBill] = useState<string | null>(null);
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  // A link from another app opens on its page, with its invoice or bill out.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const at = KEYS.find(([id]) => id === q.get('room'));
    if (at) setRoom(at[0]);
    setInvoice(q.get('invoice'));
    setBill(q.get('bill'));
  }, []);
  useLensCommand(
    [
      ...KEYS.map(([id, keys, description]) => ({ id: `nav-${id}`, keys, description, category: 'navigation' as const, action: () => setRoom(id) })),
      { id: 'open-workbench', keys: 'w', description: 'Open workbench', category: 'actions' as const, action: () => setWorkbenchOpen(true) },
    ],
    { lensId: 'accounting' },
  );
  return (
    <LensShell lensId="accounting" asMain={false}>
      <div data-lens-theme="accounting">
        <DayBook room={room} invoice={invoice} bill={bill} onRoomChange={setRoom} onWorkbench={() => setWorkbenchOpen(true)} />
        <CrossLensRecentsPanel lensId="accounting" hideWhenEmpty />
      </div>
      <AccountingWorkbench open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />
    </LensShell>
  );
}
