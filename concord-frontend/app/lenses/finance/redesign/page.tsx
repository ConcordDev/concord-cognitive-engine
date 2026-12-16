'use client';

/**
 * /lenses/finance/redesign — the lens-kit rebuild of finance, side by side with the live page.
 *
 * The live /lenses/finance is untouched. This mount exists so the rebuild can be driven
 * and checked (specs/finance/) before the owner approves its identity and it replaces
 * the live page. A thin mount: the lens owns everything below the shared bars.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { FinanceApp } from '@/components/finance/finance/FinanceApp';

export default function FinanceRedesignPage() {
  useLensNav('finance');
  return (
    <LensShell lensId="finance" asMain={false} className="h-full">
      <FinanceApp />
    </LensShell>
  );
}
