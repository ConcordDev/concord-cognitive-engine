'use client';

/** /lenses/sports/<sport>, …/game/<id>, …/team/<id> with its roster, stats and schedule, and …/team/<id>/player/<id>. */

import { useParams, useSearchParams } from 'next/navigation';
import { SectionBar } from './shell/SportBar';
import { sportById } from './sports/registry';
import { SPORT_INFO } from './sports/leagues';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { TeamView } from './team/TeamPage';

const TeamPage = dynamic(() => import('./team/TeamPage').then((m) => m.TeamPage));
const PlayerPage = dynamic(() => import('./team/PlayerPage').then((m) => m.PlayerPage));
const TEAM_VIEWS: Record<string, TeamView> = { '': 'overview', roster: 'roster', stats: 'stats', schedule: 'schedule' };

function NotHere({ what }: { what: string }) {
  return (
    <div className="space-y-4">
      <h1 className="sb-title">{what}</h1>
      <p className="sb-muted">Pick a sport:</p>
      <nav aria-label="Pick a sport" className="sb-tools">{SPORT_INFO.map((s) => <Link key={s.id} href={`/lenses/sports/${s.id}`} className="sb-button">{s.name}</Link>)}</nav>
    </div>
  );
}

export function SportRoute() {
  const params = useParams<{ sport: string; view?: string[] }>();
  const query = useSearchParams();
  const sport = sportById(params?.sport);
  if (!sport) return <NotHere what="That sport isn’t here yet" />;

  const asked = query?.get('league');
  const known = sport.leagues.some((l) => l.id === asked);
  const league = known ? asked! : sport.leagues[0].id;
  const [view, id, sub, who] = params?.view || [];
  // Leagues reuse the same team numbers, so guessing the league here would show a different team.
  if (view && asked && !known) return <NotHere what="That league isn’t here yet" />;

  const raw = query?.get('date') || '';
  const day = /^\d{4}-\d\d-\d\d$/.test(raw) ? raw : null;
  const solo = sport.follows === 'player';
  if (view === 'game' && id && (solo ? /^\d+(-\d{4})?$/ : /^\d+$/).test(id) && sport.Game) return <sport.Game key={`${league}-${id}`} sport={sport} league={league} eventId={id} date={day} />;
  if (solo && view === 'player' && id && /^\d+$/.test(id)) return <PlayerPage key={`${league}-${id}`} sport={sport} league={league} playerId={id} />;
  if (!solo && view === 'team' && id && /^\d+$/.test(id) && sub === 'player' && /^\d+$/.test(who || '')) return <TeamPage key={`${league}-${id}`} sport={sport} league={league} teamId={id} view="roster" playerId={who} />;
  if (!solo && view === 'team' && id && /^\d+$/.test(id) && TEAM_VIEWS[sub || '']) return <TeamPage key={`${league}-${id}`} sport={sport} league={league} teamId={id} view={TEAM_VIEWS[sub || '']} />;
  const own = sport.views.more.find((v) => v.id === view && !id);
  if (view && !own) return <NotHere what="There’s no page at that address" />;

  const date = sport.nav === 'day' ? day : null;
  const askedWeek = query?.get('week') || '';
  const week = sport.nav === 'week' && /^\d{4}-[1-3]-(\d{1,2}|999)$/.test(askedWeek) ? askedWeek : null;
  return (
    <div>
      <div className="sb-navs">
        <SectionBar label={`${sport.name} leagues`} items={sport.leagues.map((l) => ({ id: l.id, label: l.name, href: `/lenses/sports/${sport.id}${own ? `/${own.id}` : ''}?league=${l.id}`, on: l.id === league }))} />
        <SectionBar label={`${sport.name} pages`} items={[{ id: '', label: sport.views.first }, ...sport.views.more].map((v) => ({ id: v.id || 'scores', label: v.label, href: `/lenses/sports/${sport.id}${v.id ? `/${v.id}` : ''}?league=${league}`, on: v.id === (own?.id || '') }))} />
      </div>
      {own ? <own.View key={league} sport={sport} league={league} date={date} week={week} /> : <sport.Board sport={sport} league={league} date={date} week={week} />}
    </div>
  );
}
