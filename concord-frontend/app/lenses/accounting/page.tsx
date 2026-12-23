'use client';

/**
 * Accounting — The Day Book (approved 2026-12-22, Tier 2 #3).
 * Primary surface: Books · Entries · Reconcile · Reports · Tax Pack
 * over the one server-authoritative chart of accounts + journal.
 * Records / reconcile / reports only — no payments, fees, filing or
 * advice; money stays off. Posted entries never edit or delete.
 * Previous books tools remain collapsed below on the same journal.
 * The platform CC wallet strip was removed: a different concept from
 * the books' cash, it read as a balance here.
 */
import { useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';
import { Calculator, ChevronDown } from 'lucide-react';
import DayBook, { type DayBookRoom } from '@/components/accounting/DayBook';
import { BooksSection } from '@/components/accounting/BooksSection';
import AccountingWorkbench from '@/components/accounting/AccountingWorkbench';

export default function AccountingLensPage() {
  useLensNav('accounting');
  const [room, setRoom] = useState<DayBookRoom>('entries');
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useLensCommand(
    [
      { id: 'nav-books', keys: 'b', description: 'Books', category: 'navigation', action: () => setRoom('books') },
      { id: 'nav-entries', keys: 'e', description: 'Entries', category: 'navigation', action: () => setRoom('entries') },
      { id: 'nav-reconcile', keys: 'r', description: 'Reconcile', category: 'navigation', action: () => setRoom('reconcile') },
      { id: 'nav-reports', keys: 'p', description: 'Reports', category: 'navigation', action: () => setRoom('reports') },
      { id: 'nav-taxpack', keys: 't', description: 'Tax Pack', category: 'navigation', action: () => setRoom('taxpack') },
      { id: 'open-workbench', keys: 'w', description: 'Open workbench', category: 'actions', action: () => setWorkbenchOpen(true) },
      { id: 'toggle-more-tools', keys: 'm', description: 'More books tools', category: 'actions', action: () => setMoreOpen((v) => !v) },
    ],
    { lensId: 'accounting' },
  );

  return (
    <LensShell lensId="accounting" asMain={false}>
      <div data-lens-theme="accounting" className="relative min-h-full space-y-4 px-3 pb-10 pt-4 sm:px-6">
        <div className="flex items-center justify-end">
          <DepthBadge lensId="accounting" size="sm" />
        </div>
        <DayBook room={room} onRoomChange={setRoom} />
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-black/25">
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
            className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-sm text-zinc-200 hover:bg-white/[0.04] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-teal-300"
          >
            <ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${moreOpen ? 'rotate-180' : ''}`} />
            More books tools — invoices, bills, customers, vendors, payroll, budgets, inventory, ratios
            <span className="text-xs text-zinc-400">(same journal, collapsed so the Day Book stays the product)</span>
          </button>
          {moreOpen && (
            <div className="border-t border-white/10 p-3">
              <BooksSection />
            </div>
          )}
        </section>
        <button
          type="button"
          onClick={() => setWorkbenchOpen(true)}
          title="Open the accounting workbench (W)"
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#1d2a4a]/40 bg-[#f7f1df] px-5 text-sm font-medium text-[#1d2a4a] transition-colors hover:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d2a4a]"
        >
          <Calculator className="h-4 w-4" />
          Workbench
        </button>
        <CrossLensRecentsPanel lensId="accounting" sinceDays={7} limit={6} hideWhenEmpty className="mt-3" />
      </div>
      <AccountingWorkbench open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />
    </LensShell>
  );
}
