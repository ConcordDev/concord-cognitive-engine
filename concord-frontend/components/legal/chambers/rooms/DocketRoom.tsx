'use client';

/**
 * DocketRoom — the quick case log + upcoming deadlines (CaseTracker),
 * the full calendar (CalendarPanel), case files (CaseFiles) and the
 * analytics that run over them (CaseAnalytics: law.caseAnalysis +
 * law.deadlineTracker over the real case-file list — never sample data).
 */
import { useCallback, useState } from 'react';
import { CaseTracker } from '@/components/legal/CaseTracker';
import { CalendarPanel } from '@/components/legal/CalendarPanel';
import { CaseFiles } from '@/components/law/CaseFiles';
import { CaseAnalytics } from '@/components/law/CaseAnalytics';
import type { CaseFileSummary } from '@/components/law/case-types';

function RoomSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="ch-label">{title}</h2>
      {children}
    </section>
  );
}

export function DocketRoom() {
  const [caseSummaries, setCaseSummaries] = useState<CaseFileSummary[]>([]);
  const onCasesChange = useCallback((c: CaseFileSummary[]) => setCaseSummaries(c), []);

  return (
    <div className="space-y-5">
      <RoomSection title="Docket">
        <CaseTracker />
      </RoomSection>
      <RoomSection title="Calendar">
        <CalendarPanel />
      </RoomSection>
      <RoomSection title="Case files">
        <CaseFiles onCasesChange={onCasesChange} />
      </RoomSection>
      <RoomSection title="Case analytics">
        <CaseAnalytics cases={caseSummaries} />
      </RoomSection>
    </div>
  );
}
