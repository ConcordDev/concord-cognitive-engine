'use client';

/**
 * IntakeConflictsRoom — the sixth room (Ramaj's ruling, 2026-12-11
 * ~00:14 ET): Intake and Conflicts. Intake stays out of Matters;
 * conflicts gets its first home here.
 *
 * IntakeFormsPanel covers intake-forms-*, intake-submit, intake-convert
 * and intake-submissions-list. ConflictsPanel covers legal.conflict-search
 * and legal.conflictCheck.
 */
import { IntakeFormsPanel } from '@/components/legal/IntakeFormsPanel';
import { ConflictsPanel } from '../ConflictsPanel';
import { DecisionToolkit } from '@/components/ethics/DecisionToolkit';
import { ComplianceSuite } from '@/components/audit/ComplianceSuite';
import { DataControlsPanel } from '@/components/privacy/DataControlsPanel';

function RoomSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="ch-label">{title}</h2>
      {children}
    </section>
  );
}

export function IntakeConflictsRoom() {
  return (
    <div className="space-y-5">
      <RoomSection title="Intake">
        <IntakeFormsPanel />
      </RoomSection>
      <RoomSection title="Conflicts">
        <ConflictsPanel />
      </RoomSection>
      <RoomSection title="Ethics review">
        <DecisionToolkit />
      </RoomSection>
      <RoomSection title="Compliance">
        <div className="space-y-4">
          <ComplianceSuite />
          <DataControlsPanel />
        </div>
      </RoomSection>
    </div>
  );
}
