import type { ReactNode } from 'react';
import { SportsFrame } from '@/components/sports/app/shell/SportsFrame';

/** The sport bar stays in place while you move between sports. */
export default function SportsLayout({ children }: { children: ReactNode }) {
  return <SportsFrame>{children}</SportsFrame>;
}
