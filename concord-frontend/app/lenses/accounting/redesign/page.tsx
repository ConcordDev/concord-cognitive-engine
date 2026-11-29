'use client';

/**
 * /lenses/accounting/redesign — the lens-kit rebuild of accounting, side by side with the live page.
 *
 * The live /lenses/accounting is untouched. This mount exists so the rebuild can be driven
 * and checked (specs/accounting/) before the owner approves its identity and it replaces
 * the live page. A thin mount: the lens owns everything below the shared bars.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { AccountingApp } from '@/components/accounting/accounting/AccountingApp';

export default function AccountingRedesignPage() {
  useLensNav('accounting');
  return (
    <LensShell lensId="accounting" asMain={false} className="h-full">
      <AccountingApp />
    </LensShell>
  );
}
