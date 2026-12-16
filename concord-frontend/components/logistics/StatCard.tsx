'use client';

import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';

export function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  color = 'text-neon-cyan',
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  sub?: string;
  color?: string;
}) {
  return (
    <div className={ds.panel}>
      <div className="flex items-center gap-2 mb-1">
        <Icon className={cn('w-4 h-4', color)} />
        <span className={ds.textMuted}>{label}</span>
      </div>
      <p className="text-2xl font-bold">{value}</p>
      {/* logistics-011: the sub-caption rendered in textMuted gray-400
          at 12px — nominally ~7.2:1 on the dark surface, but pixel
          measurement of the rendered glyphs read 1.32:1 (Review 5, two
          programs cross-checked) and it is visibly the faintest text on
          the card. The caption now uses the design system's body tone
          (gray-300, ~12.4:1 nominal) so it survives rendered-pixel
          measurement, not just the formula. */}
      {sub && <p className="text-xs mt-0.5 text-gray-300">{sub}</p>}
    </div>
  );
}
