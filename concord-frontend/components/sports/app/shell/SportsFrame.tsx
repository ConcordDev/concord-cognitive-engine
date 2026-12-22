'use client';

/** What stays put while you move around the sports lens: the look, the sport bar, and who you follow. */

import type { ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { FollowsProvider } from '../shared/follows';
import { SPORT_INFO } from '../sports/leagues';
import { FieldLines } from './FieldLines';
import { SportBar } from './SportBar';
import { scoreboardFontVars } from './scoreboardFonts';
import './scoreboard.css';

export function SportsFrame({ children }: { children: ReactNode }) {
  useLensNav('sports');
  const pathname = usePathname() || '';
  const router = useRouter();
  const current = pathname.split('/')[3] || 'home';
  useLensCommand([
    { id: 'go-home', keys: '0', description: 'Sports: Home', category: 'navigation', action: () => router.push('/lenses/sports') },
    ...SPORT_INFO.map((s, i) => ({
      id: `go-${s.id}`, keys: String(i + 1), description: `Sports: ${s.name}`, category: 'navigation' as const,
      action: () => router.push(`/lenses/sports/${s.id}`),
    })),
  ], { lensId: 'sports' });
  return (
    <LensShell lensId="sports" asMain={false} className="h-full">
      <div className={`scoreboard ${scoreboardFontVars}`} data-lens-theme="sports" data-sport={current}>
        <SportBar current={current} />
        <div className="sb-page"><FieldLines sport={current} /><FollowsProvider>{children}</FollowsProvider></div>
      </div>
    </LensShell>
  );
}
