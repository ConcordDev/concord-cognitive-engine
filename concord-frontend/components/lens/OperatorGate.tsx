'use client';

/**
 * OperatorGate — the System lens's role gate, shared by every operator
 * screen (Bridge, Debug, Lock, Platform and the rest). A signed-in member who
 * is not an operator sees the "admin required" state instead of the screen,
 * and none of the screen's data hooks run. The server still refuses operator
 * actions on its own; this keeps members from landing on screens that only
 * show server internals or fail with "Insufficient permissions".
 */
import type { ReactNode } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { AdminRequiredState } from '@/components/common/EmptyState';
import { useAuth } from '@/hooks/useAuth';
import {
  canViewPlatformInternalLens,
  PLATFORM_INTERNAL_LENS_ROLES,
} from '@/components/lens/platform-internal-access';

export function OperatorGate({ lensId, children }: { lensId: string; children: ReactNode }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <LensShell lensId={lensId} asMain={false}>
        <div className="flex items-center justify-center h-full p-8">
          <p role="status" className="text-sm text-zinc-400">Checking access…</p>
        </div>
      </LensShell>
    );
  }

  if (!canViewPlatformInternalLens(user)) {
    return (
      <LensShell lensId={lensId} asMain={false}>
        <AdminRequiredState roles={[...PLATFORM_INTERNAL_LENS_ROLES]} />
      </LensShell>
    );
  }

  return <>{children}</>;
}
