'use client';

/** What stays put while you move around the sports lens: the look, the sport bar, and who you follow. */

/* eslint-disable @next/next/no-img-element */

import { useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { FollowsProvider } from '../shared/follows';
import { SPORT_INFO } from '../sports/leagues';
import { Atmosphere } from '../team/Atmosphere';
import { teamFontVars } from '../team/teamFonts';
import { WorldContext } from '../team/WorldContext';
import type { World } from '../team/world';
import { FieldLines } from './FieldLines';
import { SportBar } from './SportBar';
import { scoreboardFontVars } from './scoreboardFonts';
import './scoreboard.css';

export function SportsFrame({ children }: { children: ReactNode }) {
  useLensNav('sports');
  const [world, setWorld] = useState<World | null>(null);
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
      <div className={`scoreboard ${scoreboardFontVars} ${teamFontVars}`} data-lens-theme="sports" data-sport={current} data-world={world?.id} style={world?.vars}>
        <SportBar current={current} />
        <div className="sb-page">
          {world ? (
            <div aria-hidden key={world.id} className="tw-stage" data-stage={world.stage} data-photo={world.photo ? '' : undefined}>
              {world.photo && <img src={world.photo} alt="" className="tw-photo" />}
              {world.photo && <div className="tw-tint" />}
              <Atmosphere world={world} />
              <div className="tw-shade" />
            </div>
          ) : <FieldLines sport={current} />}
          <WorldContext.Provider value={setWorld}><FollowsProvider>{children}</FollowsProvider></WorldContext.Provider>
        </div>
      </div>
    </LensShell>
  );
}
