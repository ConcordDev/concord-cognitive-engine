'use client';

/**
 * /lenses/finance/redesign — same Envelope Desk as the live finance page,
 * so the two mounts never fork identity. Money off; see EnvelopeDesk.
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import EnvelopeDesk from '@/components/finance/EnvelopeDesk';

export default function FinanceRedesignPage() {
  useLensNav('finance');
  return (
    <LensShell lensId="finance" asMain={false} disableAgentFab={true}>
      <EnvelopeDesk />
    </LensShell>
  );
}
