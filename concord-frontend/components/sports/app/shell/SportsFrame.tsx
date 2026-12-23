'use client';

/** What stays put while you move around the sports lens: the look, the sport bar, and who you follow. */

/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { FollowsProvider } from '../shared/follows';
import { Logo } from '../shared/game-parts';
import { KeptBoards } from '../shared/useLiveBoard';
import { SPORT_INFO } from '../sports/leagues';
import { Atmosphere } from '../team/Atmosphere';
import { teamFontVars } from '../team/teamFonts';
import { WorldContext } from '../team/WorldContext';
import type { World } from '../team/world';
import { FieldLines } from './FieldLines';
import { SportBar } from './SportBar';
import { useKeptPlace } from './useKeptPlace';
import { scoreboardFontVars } from './scoreboardFonts';
import './scoreboard.css';

/** The way in: the team's colours part around its crest. Once per visit, not on every tab. */
function Curtain({ world }: { world: World }) {
  return <div className="tw-curtain" aria-hidden><i /><i />{world.crest && <Logo side={world.crest} size={150} />}</div>;
}
const ARRIVING_MS = 1700;

export function SportsFrame({ children }: { children: ReactNode }) {
  useLensNav('sports');
  const [world, setWorld] = useState<World | null>(null);
  // The same team keeps the same world object, so its light never restarts.
  const enter = useCallback((next: World | null) => setWorld((now) => (now && next && now.id === next.id && now.photo === next.photo ? now : next)), []);
  const [settled, setSettled] = useState<World | null>(null);
  useEffect(() => { const t = setTimeout(() => setSettled(world), ARRIVING_MS); return () => clearTimeout(t); }, [world]);
  const [kept] = useState(() => new Map<string, unknown>());
  const pathname = usePathname() || '';
  const router = useRouter();
  const page = useRef<HTMLDivElement>(null);
  useKeptPlace(page, pathname);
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
      <div className={`scoreboard ${scoreboardFontVars} ${teamFontVars}`} data-lens-theme="sports" data-sport={current} data-world={world?.id} data-arriving={world && settled !== world ? '' : undefined} style={world?.vars}>
        <SportBar current={current} />
        <div ref={page} className="sb-page">
          {world ? (
            <div aria-hidden key={world.id} className="tw-stage" data-stage={world.stage} data-photo={world.photo ? '' : undefined}>
              {world.photo && <img src={world.photo} alt="" className="tw-photo" />}
              {world.photo && <div className="tw-tint" />}
              <Atmosphere world={world} />
              <div className="tw-shade" />
            </div>
          ) : <FieldLines sport={current} />}
          <KeptBoards.Provider value={kept}><WorldContext.Provider value={enter}><FollowsProvider>{children}</FollowsProvider></WorldContext.Provider></KeptBoards.Provider>
        </div>
        {world && <Curtain key={world.id} world={world} />}
      </div>
    </LensShell>
  );
}
