'use client';

/**
 * /lenses/sports — Sports home: every sport, today's games, all scores, and
 * the older tools under More. Each sport has its own pages at
 * /lenses/sports/<sport>. The frame and sport bar are in ./layout.tsx.
 */

import { SportsHome } from '@/components/sports/app/home/SportsHome';

export default function SportsLensPage() {
  return <SportsHome />;
}
