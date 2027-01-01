/**
 * Apps show no data-tier label: no chip, no "Simulated" strip (owner,
 * 2026-12-31). The tier itself stays in lib/lenses/manifest.ts, and a figure
 * that is an estimate says so where it is shown. Pages still mount this, so it
 * stays as an empty element until they are next edited.
 */
export interface DepthBadgeProps {
  lensId: string;
  size?: 'sm' | 'md' | 'lg';
  hideTooltip?: boolean;
  className?: string;
}

export function DepthBadge(_props: DepthBadgeProps) {
  return null;
}

export default DepthBadge;
