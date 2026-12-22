'use client';

/**
 * Every tool the lens had before it was organised by sport, unchanged and still
 * reachable. Each moves out of here only once its replacement works.
 */

import type { ComponentType } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { SectionBar } from '../shell/SportBar';

const TOOLS: { id: string; label: string; about: string; Panel: ComponentType }[] = [
  { id: 'fan', label: 'Fan hub', about: 'Watchlist, pick’em and the scores you’ve entered.', Panel: dynamic(() => import('@/components/sports/SportsFanSection').then((m) => m.SportsFanSection)) },
  { id: 'matches', label: 'Matches', about: 'Games you play in: log them, edit them, keep the result.', Panel: dynamic(() => import('@/components/sports/SportsMatchesPanel').then((m) => m.SportsMatchesPanel)) },
  { id: 'record', label: 'Record', about: 'Your wins, draws, losses and form.', Panel: dynamic(() => import('@/components/sports/SportsStatsPanel').then((m) => m.SportsStatsPanel)) },
  { id: 'training', label: 'Training', about: 'Your training sessions.', Panel: dynamic(() => import('@/components/sports/SportsTrainingPanel').then((m) => m.SportsTrainingPanel)) },
  { id: 'spectator', label: 'Spectator', about: 'News, schedules, tables, rosters, reminders and brackets. Win probability is an estimate, and it assumes basketball.', Panel: dynamic(() => import('@/components/sports/SportsSpectatorHub').then((m) => m.SportsSpectatorHub)) },
  { id: 'leagues', label: 'League simulator', about: 'Made-up leagues with simulated results, not real games.', Panel: dynamic(() => import('@/components/sports/SportsLeaguesPanel').then((m) => m.SportsLeaguesPanel)) },
  { id: 'workbench', label: 'Workbench', about: 'Fantasy and training calculators.', Panel: dynamic(() => import('@/components/sports/SportsActivityView').then((m) => m.SportsActivityView)) },
  { id: 'feeds', label: 'Feeds and saving', about: 'Save a scoreboard to your library, and the lens’s live feeds.', Panel: dynamic(() => import('./FeedsTool').then((m) => m.FeedsTool)) },
];

export function MoreView() {
  const wanted = useSearchParams()?.get('tool');
  const tool = TOOLS.find((t) => t.id === wanted) || TOOLS[0];
  return (
    <div className="space-y-4">
      <SectionBar label="More tools" items={TOOLS.map((t) => ({ id: t.id, label: t.label, href: `/lenses/sports?view=more&tool=${t.id}`, on: t.id === tool.id }))} />
      <header><h1 className="sb-title">{tool.label}</h1><p className="sb-muted">{tool.about}</p></header>
      <div className="sb-tool"><tool.Panel key={tool.id} /></div>
    </div>
  );
}
