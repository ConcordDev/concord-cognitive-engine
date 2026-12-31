'use client';

import { LensShell } from '@/components/lens/LensShell';
import FiveYearDiary from '@/components/daily/FiveYearDiary';
import { useLensNav } from '@/hooks/useLensNav';

/**
 * Daily — The Five-Year Diary (approved look 2026-12-22, Tier 1).
 * One date page, five year slots, blank years blank, no streak.
 * Entries are private to the account, stored on Concord's server,
 * not encrypted; the passcode hides on this device only. Older
 * Today/Studio entries read back in the same slots; habits, focus
 * sessions, reminders, quotes and AI reflection are unsurfaced here
 * (saved records still export from Settings) — do not re-wire the
 * old Today/Studio/Inspiration panels into this page.
 */
export default function DailyLensPage() {
  useLensNav('daily');
  return (
    <LensShell lensId="daily" asMain={false} disableAgentFab={true}>
      <FiveYearDiary />
    </LensShell>
  );
}
