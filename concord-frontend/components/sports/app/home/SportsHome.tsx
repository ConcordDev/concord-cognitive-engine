'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { lensCall } from '@/lib/lens-kit/api';
import { SectionBar } from '../shell/SportBar';
import { SportIcon } from '../shell/SportIcon';
import { SPORT_INFO } from '../sports/leagues';
import { useLiveBoard } from '../shared/useLiveBoard';
import { dayName, viewerZone } from '../shared/time';
import type { SportNow } from '../types';
import { TodayView } from './TodayView';
import { PicksHome } from '../picks/PicksHome';
import { AllScoresView } from './AllScoresView';
import { MoreView } from './MoreView';

export function nowLine(s: SportNow | undefined): string {
  if (!s) return '';
  if (s.live === null) return 'Scores unavailable';
  if (s.live > 0) return `${s.live} live`;
  const [one, many] = SPORT_INFO.find((x) => x.id === s.id)?.unit || ['game', 'games'];
  if (s.today) return `${s.today} ${s.today === 1 ? one : many} today`;
  return s.nextStart ? `Next: ${dayName(s.nextStart)}` : `No ${many} today`;
}

/** Every sport and what's on in it now. */
function SportBoard() {
  const board = useLiveBoard<{ sports: SportNow[] }>('now', () => lensCall('sports', 'sport-catalog', { counts: true, tz: viewerZone() }), (d) => d.sports.some((s) => s.live));
  const by = useMemo(() => new Map(board.data?.sports.map((s) => [s.id, s])), [board.data]);
  return (
    <nav aria-label="Pick a sport" className="sb-sportboard">
      {SPORT_INFO.map((s) => {
        const now = by.get(s.id);
        return (
          <Link key={s.id} href={`/lenses/sports/${s.id}`} data-sport={s.id}>
            <SportIcon sport={s.id} size={92} stroke={0.8} className="sb-tilemark" />
            <strong>{s.name}</strong>
            <span className="sb-muted flex min-h-[1.5em] items-center gap-2 text-sm">
              {now?.live ? <span className="sb-lamp" aria-hidden /> : null}{board.error && !board.data ? 'Scores unavailable' : nowLine(now)}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

export function SportsHome() {
  const view = useSearchParams()?.get('view') || 'today';
  const tabs = [
    { id: 'today', label: 'Today', href: '/lenses/sports' },
    { id: 'scores', label: 'All scores', href: '/lenses/sports?view=scores' },
    { id: 'picks', label: 'Pick’em', href: '/lenses/sports?view=picks' },
    { id: 'more', label: 'More', href: '/lenses/sports?view=more' },
  ];
  const active = tabs.some((t) => t.id === view) ? view : 'today';
  return (
    <div>
      <SectionBar label="Sports home" items={tabs.map((t) => ({ ...t, on: t.id === active }))} />
      {active === 'today' && <div className="space-y-6"><SportBoard /><TodayView /></div>}
      {active === 'scores' && <AllScoresView />}
      {active === 'picks' && <PicksHome />}
      {active === 'more' && <MoreView />}
    </div>
  );
}
