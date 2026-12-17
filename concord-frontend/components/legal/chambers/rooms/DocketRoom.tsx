'use client';

/**
 * DocketRoom — the one case list (matters with court details, MatterCourtList),
 * the full calendar (CalendarPanel), case outcomes (CaseFiles) and the
 * analytics that run over them (CaseAnalytics: law.caseAnalysis +
 * law.deadlineTracker over the real case-file list — never sample data).
 */
import { useCallback, useState } from 'react';
import { MatterCourtList } from '@/components/legal/MatterCourtList';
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
      <RoomSection title="Cases">
        <MatterCourtList />
      </RoomSection>
      <RoomSection title="Calendar">
        <CalendarPanel />
      </RoomSection>
      <RoomSection title="Case outcomes">
        <CaseFiles onCasesChange={onCasesChange} />
      </RoomSection>
      <RoomSection title="Case analytics">
        <CaseAnalytics cases={caseSummaries} />
      </RoomSection>
    </div>
  );
}
