'use client';

/**
 * MattersRoom — Today in chambers, matters and contacts.
 *
 * Reuses the existing panels: LegalDashboard ("Today in chambers" —
 * briefs, knots, deadlines, trust) + MattersPanel + ContactsPanel.
 * Intake stays out of Matters (sixth room); conflicts has its own home
 * there too. Dashboard jumps map from Clio nav to Chambers rooms:
 * matters → Matters, time / invoices / trust → Time & Trust,
 * calendar → Docket.
 */
import { LegalDashboard } from '@/components/legal/LegalDashboard';
import { MattersPanel } from '@/components/legal/MattersPanel';
import { ContactsPanel } from '@/components/legal/ContactsPanel';
import { CasesPanel } from '@/components/disputes/CasesPanel';
import type { ClioNav } from '@/components/legal/chambers/matterNav';
import type { ChambersRoomId } from '../chambersRooms';

function RoomSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="ch-label">{title}</h2>
      {children}
    </section>
  );
}

export function MattersRoom({ onNavigate }: { onNavigate?: (room: ChambersRoomId) => void }) {
  function jump(nav: ClioNav) {
    if (!onNavigate) return;
    if (nav === 'matters' || nav === 'contacts') onNavigate('matters');
    else if (nav === 'time' || nav === 'invoices' || nav === 'payments' || nav === 'trust') onNavigate('time');
    else if (nav === 'calendar') onNavigate('docket');
  }

  return (
    <div className="space-y-5">
      <RoomSection title="Today in chambers">
        <LegalDashboard onJumpTo={jump} />
      </RoomSection>
      <RoomSection title="Matters">
        <MattersPanel />
      </RoomSection>
      <RoomSection title="Contacts">
        <ContactsPanel />
      </RoomSection>
      <RoomSection title="Dispute resolution desk">
        <CasesPanel />
      </RoomSection>
    </div>
  );
}
