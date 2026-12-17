'use client';

/**
 * ResearchRoom — case law, dockets, patents, search alerts, community
 * Q&A, jurisdiction-aware Q&A, court-procedure reference, and the Court
 * Wire.
 *
 * The Court Wire is LIVE, not dead chrome: RealtimeDataPanel + LiveFeed
 * are fed by the real `legal:update` RSS tick (CourtListener SCOTUS +
 * Federal Register RULE feeds). Chambers consciously places it here in
 * Research instead of dropping it. LensFeedPanel is likewise live (real
 * DTU feed) and stays, in Research.
 */
import { LegalCaseSearch } from '@/components/legal/LegalCaseSearch';
import { RecapDocketSearch } from '@/components/law/RecapDocketSearch';
import { PatentSearch } from '@/components/law/PatentSearch';
import { SearchAlertsPanel } from '@/components/law/SearchAlertsPanel';
import { PhilosophyStack } from '@/components/ethics/PhilosophyStack';
import { LawFeed } from '@/components/law/LawFeed';
import LegalQA from '@/components/legal/LegalQA';
import { CourtProcedureReference } from '@/components/legal/CourtProcedureReference';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { LensFeedPanel } from '@/components/feeds/LensFeedPanel';
import LiveFeed from '@/components/lens/LiveFeed';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';

export interface ResearchRealtime {
  latestData: Record<string, unknown> | null;
  isLive: boolean;
  lastUpdated: string | null;
  insights: Array<{ domain: string; insight: string; confidence: number; timestamp: string }>;
}

function RoomSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="ch-label">{title}</h2>
      {children}
    </section>
  );
}

export function ResearchRoom({ realtime }: { realtime: ResearchRealtime }) {
  const articles = (realtime.latestData as { articles?: Array<Record<string, unknown>> } | null)?.articles;
  return (
    <div className="space-y-5">
      <RoomSection title="Case law — CourtListener (9M+ opinions)">
        <LegalCaseSearch />
      </RoomSection>
      <RoomSection title="Dockets & filings — CourtListener RECAP Archive">
        <RecapDocketSearch />
      </RoomSection>
      <RoomSection title="Patent search — USPTO PatentsView">
        <PatentSearch />
      </RoomSection>
      <RoomSection title="Court Wire — live opinions & rules">
        <LiveFeed
          articles={articles as React.ComponentProps<typeof LiveFeed>['articles']}
          domain="legal"
          isLive={realtime.isLive}
          lastUpdated={realtime.lastUpdated}
          limit={10}
        />
        <RealtimeDataPanel
          domain="legal"
          data={realtime.latestData}
          isLive={realtime.isLive}
          lastUpdated={realtime.lastUpdated}
          insights={realtime.insights}
          compact
        />
      </RoomSection>
      <RoomSection title="Research Q&A">
        <LegalQA />
      </RoomSection>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <LensFeedButton domain="law" label="Recent court opinions → DTU" />
          <div className="mt-3">
            <LensFeedPanel lensId="law" limit={15} />
          </div>
        </div>
        <RoomSection title="Community Q&A — law.stackexchange.com">
          <LawFeed />
        </RoomSection>
      </div>
      <SearchAlertsPanel />
      <RoomSection title="Ethics frameworks: philosophy Q&A">
        <PhilosophyStack />
      </RoomSection>
      <RoomSection title="Court procedure reference">
        <CourtProcedureReference />
      </RoomSection>
    </div>
  );
}
