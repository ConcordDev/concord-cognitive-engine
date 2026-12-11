'use client';

/**
 * TimeTrustRoom — timers, bills, payments, trust accounts, billing
 * calculator and reports. Reuses the existing panels; the billing
 * calculator (law.billingCalculator) is an ad-hoc calculator over
 * session-only entries, disclosed as such by the panel itself.
 */
import { TimeTracker } from '@/components/legal/TimeTracker';
import { InvoicesPanel } from '@/components/legal/InvoicesPanel';
import { PaymentsPanel } from '@/components/legal/PaymentsPanel';
import { TrustAccountsPanel } from '@/components/legal/TrustAccountsPanel';
import { ReportsPanel } from '@/components/legal/ReportsPanel';
import { BillingCalculator } from '@/components/law/BillingCalculator';

function RoomSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="ch-label">{title}</h2>
      {children}
    </section>
  );
}

export function TimeTrustRoom() {
  return (
    <div className="space-y-5">
      <RoomSection title="Time">
        <TimeTracker />
      </RoomSection>
      <RoomSection title="Bills">
        <InvoicesPanel />
      </RoomSection>
      <RoomSection title="Payments">
        <PaymentsPanel />
      </RoomSection>
      <RoomSection title="Trust accounts">
        <TrustAccountsPanel />
      </RoomSection>
      <RoomSection title="Billing calculator">
        <BillingCalculator />
      </RoomSection>
      <RoomSection title="Reports">
        <ReportsPanel />
      </RoomSection>
    </div>
  );
}
