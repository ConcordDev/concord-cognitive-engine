'use client';

/**
 * Voice — The Sound Spectrograph (approved look 2026-12-22 17:35 ET).
 * Thin route shell only. Previous voice panels (booth, transcripts,
 * meetings, repos, analyze, chat, mesh) remain in components/voice
 * unmounted for this redesign (do-not-rewire); recordings/live/
 * meetings/voiceprints/shares read through existing voice macros
 * plus strip-* in server/domains/voice.js. No floating Record
 * button: the Record room owns recording (main's booth fix intent
 * preserved — no second record control covering the strip).
 */
import Spectrograph from '@/components/voice/Spectrograph';

export default function VoiceLensPage() {
  return <Spectrograph />;
}
