'use client';

/**
 * DepthBadge — honest per-lens data-tier chip.
 *
 * Phase 1 of the 10-dimension UX completeness sprint. The "is this real?"
 * question users have every right to ask. A pharmacy lens populated by
 * an LLM is a working surface, but it is NOT a real formulary. Bloomberg
 * Terminal answers this question on every panel (subscription / live /
 * delayed). We answer it on every lens.
 *
 * Reads dataTier from the lens manifest. Renders nothing if the field
 * is absent (a lens hasn't been audited yet) — better silent than wrong.
 *
 * Tones:
 *   live (REAL_LIVE)    → emerald
 *   free (REAL_FREE)    → sky
 *   sim  (SIM_GRADE_A)  → amber
 *   demo (DEMO)         → zinc
 */

import { createContext, useContext } from 'react';
import { useDepthBadge, TIER_INFO } from '@/hooks/useDepthBadge';
import { cn } from '@/lib/utils';
import { Activity, BookOpen, Sparkles, FlaskConical } from 'lucide-react';

/**
 * True inside the lens layout, whose header toolbar shows this lens's badge.
 * Per-page badges then render nothing, so the chip appears once, in the
 * header row, instead of taking a row of its own above the lens.
 */
export const DepthBadgeHostContext = createContext(false);

export interface DepthBadgeProps {
  lensId: string;
  /** 'sm' for inline next to a title, 'md' default, 'lg' for hero placement. */
  size?: 'sm' | 'md' | 'lg';
  /** Hide the caption tooltip. Default false. */
  hideTooltip?: boolean;
  className?: string;
  /** Rendered by the lens toolbar itself (always shows). */
  inToolbar?: boolean;
}

const TONE_CLASS: Record<string, string> = {
  // FIX-defense-008: /70 (was /60) so the white pill text clears AA in light
  // theme — bg-emerald-950/70 over #fafafa is #4c6a63, white on it 5.67:1
  // (was #657e78, 4.18:1). Dark-theme look barely moves (/60 vs /70 over
  // near-black is a shade of the same dark pill).
  live: 'bg-emerald-950/70 text-emerald-200 border-emerald-500/40',
  free: 'bg-sky-950/60 text-sky-200 border-sky-500/40',
  sim:  'bg-amber-950/60 text-amber-200 border-amber-500/40',
  demo: 'bg-zinc-900/60 text-zinc-300 border-zinc-600/40',
};

const TONE_ICON = {
  live: Activity,
  free: BookOpen,
  sim:  FlaskConical,
  demo: Sparkles,
} as const;

const SIZE_CLASS = {
  sm: 'text-xs px-1.5 py-0.5 gap-1 md:text-[10px]',
  md: 'text-xs px-2 py-0.5 gap-1.5',
  lg: 'text-sm px-2.5 py-1 gap-2',
} as const;

const ICON_SIZE = {
  sm: 'w-2.5 h-2.5',
  md: 'w-3 h-3',
  lg: 'w-3.5 h-3.5',
} as const;

export function DepthBadge({
  lensId,
  size = 'md',
  hideTooltip = false,
  className,
  inToolbar = false,
}: DepthBadgeProps) {
  const info = useDepthBadge(lensId);
  const hostedInToolbar = useContext(DepthBadgeHostContext);
  if (hostedInToolbar && !inToolbar) return null;
  if (!info) return null;
  // Prod polish: never render a "Demo" chip — it reads as unfinished. The honest
  // positive tiers (live / free / sim) still show; demo-grade lenses show nothing.
  if (info.tone === 'demo') return null;
  const Icon = TONE_ICON[info.tone];
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border font-medium',
        TONE_CLASS[info.tone],
        SIZE_CLASS[size],
        className,
      )}
      title={hideTooltip ? undefined : info.caption}
      aria-label={`Data tier: ${info.label}. ${info.caption}`}
    >
      <Icon className={ICON_SIZE[size]} aria-hidden="true" />
      {info.label}
    </span>
  );
}

const BANNER_TONE_CLASS: Record<string, string> = {
  live: 'bg-emerald-950/40 text-emerald-100 border-emerald-500/30',
  free: 'bg-sky-950/40 text-sky-100 border-sky-500/30',
  sim:  'bg-amber-950/40 text-amber-100 border-amber-500/30',
  demo: 'bg-zinc-900/40 text-zinc-200 border-zinc-600/30',
};

/**
 * DepthTierBanner — the visible banner bar carrying the tier sentence.
 *
 * The DepthBadge pill shows only the tier label; the sentence behind it
 * (info.caption) reached sighted users only as a hover tooltip and
 * screen-reader users as the pill's aria-label. Pair 2's batch checks
 * (sub-worlds · lfg · suffering, 2026-12-03) filed that as the standing
 * remainder: the declaration exists but no visible banner bar renders.
 * This bar prints the same sentence — "<label>. <caption>" —
 * as visible text under the lens header, from the same manifest source
 * as the pill. Visibility mirrors the pill's: no tier info (unaudited
 * lens) or a demo tone renders nothing.
 */
export function DepthTierBanner({ lensId }: { lensId: string }) {
  const info = useDepthBadge(lensId);
  if (!info) return null;
  if (info.tone === 'demo') return null;
  // The full-width bar is for sentences that tell the reader something:
  // a simulation warning, or a lens's own description of where its data
  // comes from. The generic real-data boilerplate ("Real, polled live
  // from an external source.") repeated on every core lens read as
  // internal jargon to new visitors; the toolbar chip still discloses the
  // tier (label + the same sentence on hover / to screen readers).
  const lensSpecific = info.caption !== TIER_INFO[info.tier]?.caption;
  if (info.tone !== 'sim' && !lensSpecific) return null;
  const Icon = TONE_ICON[info.tone];
  return (
    <div
      data-testid="depth-tier-banner"
      role="note"
      className={cn(
        'depth-tier-banner flex flex-shrink-0 items-start gap-2 border-b px-3 py-2 text-sm leading-snug sm:px-4',
        BANNER_TONE_CLASS[info.tone],
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <p className="min-w-0 break-words">
        <strong>{info.label}.</strong> {info.caption}
      </p>
    </div>
  );
}

export default DepthBadge;
