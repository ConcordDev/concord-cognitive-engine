'use client';

import { OperatorGate } from '@/components/lens/OperatorGate';
import { LensShell } from '@/components/lens/LensShell';
import { DebugWorkspace } from '@/components/debug/DebugWorkspace';
import { useLensNav } from '@/hooks/useLensNav';

function DebugLensPageInner() {
  useLensNav('debug');

  return (
    <LensShell lensId="debug" asMain={false}>
      <DebugWorkspace />
    </LensShell>
  );
}

// Operator screen: members see the admin-required state, not server internals.
export default function DebugLensPage() {
  return (
    <OperatorGate lensId="debug">
      <DebugLensPageInner />
    </OperatorGate>
  );
}
