'use client';

/**
 * Voice — The Sound Spectrograph (approved look 2026-12-22 17:35 ET).
 * Thin route shell. LensShell supplies the lens plumbing (active-lens
 * registration, the main landmark, reduced-motion and contrast
 * attributes) and draws nothing; the Spectrograph draws everything.
 * Previous voice panels (booth, transcripts, meetings, repos, analyze)
 * remain in components/voice unmounted (do not rewire); recordings,
 * live sessions, meetings, voiceprints and shares read through the
 * voice macros plus strip-* in server/domains/voice.js. The Record
 * room owns recording, so no second floating record control.
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import Spectrograph from '@/components/voice/Spectrograph';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';

export default function VoiceLensPage() {
  useLensNav('voice');
  const { latestData: realtimeData, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('voice');
  return (
    <LensShell lensId="voice" asMain={false}>
      <Spectrograph
        exportSlot={<DTUExportButton domain="voice" data={{}} compact />}
        feedSlot={realtimeData ? (
          <RealtimeDataPanel
            domain="voice"
            data={realtimeData}
            isLive={isLive}
            lastUpdated={lastUpdated}
            insights={realtimeInsights}
            compact
          />
        ) : null}
      />
    </LensShell>
  );
}
