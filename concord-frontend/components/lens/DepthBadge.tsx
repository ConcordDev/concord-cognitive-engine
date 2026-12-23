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
 * Reads dataTier from the lens manifest. Only simulated lenses say
 * anything: real data is what people expect, so labelling it on every lens
 * was clutter (owner, 2026-12-22). The tier itself stays in the manifest.
 */

import { createContext, useContext } from 'react';
import { useDepthBadge } from '@/hooks/useDepthBadge';
import { cn } from '@/lib/utils';
import { FlaskConical } from 'lucide-react';

/**
 * True inside the lens layout, which shows a simulated lens's notice itself.
 * Per-page badges then render nothing, so the notice appears once.
 */
export const DepthBadgeHostContext = createContext(false);

export interface DepthBadgeProps {
  lensId: string;
  /** 'sm' for inline next to a title, 'md' default, 'lg' for hero placement. */
  size?: 'sm' | 'md' | 'lg';
  /** Hide the caption tooltip. Default false. */
  hideTooltip?: boolean;
  className?: string;
}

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
}: DepthBadgeProps) {
  const info = useDepthBadge(lensId);
  const hostedByLayout = useContext(DepthBadgeHostContext);
  if (hostedByLayout) return null;
  if (info?.tone !== 'sim') return null;
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border font-medium',
        'bg-amber-950/60 text-amber-200 border-amber-500/40',
        SIZE_CLASS[size],
        className,
      )}
      title={hideTooltip ? undefined : info.caption}
      aria-label={`Data tier: ${info.label}. ${info.caption}`}
    >
      <FlaskConical className={ICON_SIZE[size]} aria-hidden="true" />
      {info.label}
    </span>
  );
}

/**
 * DepthTierBanner — one line under the header of a simulated lens, so nobody
 * mistakes a simulation for real data. Every other lens shows nothing.
 */
export function DepthTierBanner({ lensId }: { lensId: string }) {
  const info = useDepthBadge(lensId);
  if (info?.tone !== 'sim') return null;
  return (
    <div
      data-testid="depth-tier-banner"
      role="note"
      className={cn(
        'depth-tier-banner flex flex-shrink-0 items-start gap-2 border-b px-3 py-2 text-sm leading-snug sm:px-4',
        'bg-amber-950/40 text-amber-100 border-amber-500/30',
      )}
    >
      <FlaskConical className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <p className="min-w-0 break-words">
        <strong>{info.label}.</strong> {info.caption}
      </p>
    </div>
  );
}

export default DepthBadge;
