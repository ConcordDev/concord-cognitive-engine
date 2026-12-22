'use client';

/**
 * One team's own place in the lens: /lenses/sports/<sport>/team/<id>, then
 * /roster, /stats, /schedule and /player/<id>. The colours, light, lettering and staging all
 * come from worldFor(team); the layout underneath is the same for everyone.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronLeft, ChevronUp } from 'lucide-react';
import { lensCall } from '@/lib/lens-kit/api';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { FollowButton } from '../shared/FollowButton';
import { Logo, playerHref, teamHref } from '../shared/game-parts';
import { useLiveBoard, type LiveBoard } from '../shared/useLiveBoard';
import type { SportDef } from '../sports/registry';
import { SectionBar } from '../shell/SportBar';
import { leagueLabel } from '../sports/leagues';
import { GameLine, Portrait, RankLine, resultMark, resultWord, SeasonChart, TableSlice } from './pieces';
import { PlayerView } from './PlayerView';
import { COLUMNS, figure, headline, leaders } from './numbers';
import type { Player, Team, TeamPageData } from './types';
import { useWorld } from './WorldContext';
import { worldFor, type World } from './world';
import './team.css';

export const TEAM_VIEWS = ['roster', 'stats', 'schedule'] as const;
export type TeamView = 'overview' | (typeof TEAM_VIEWS)[number];
const VIEW_NAMES: Record<TeamView, string> = { overview: 'Overview', roster: 'Roster', stats: 'Stats', schedule: 'Schedule' };
const NOUNS: Record<string, [string, string]> = { baseball: ['Runs', 'runs'], hockey: ['Goals', 'goals'], soccer: ['Goals', 'goals'] };
const everyone = (d: TeamPageData) => d.roster?.flatMap((g) => g.players) || [];

function Hero({ data, world, board }: { data: TeamPageData; world: World; board: LiveBoard<TeamPageData> }) {
  const t = data.team;
  const done = data.games?.filter((g) => g.state === 'final') || [];
  const next = data.games?.find((g) => g.state === 'live') || data.games?.find((g) => g.state === 'scheduled');
  const words = t.nick.split(/\s+/);
  const longest = Math.max(...words.map((w) => w.length), Math.ceil(t.nick.length / 2.2));
  const facts = [
    t.record.total && ['Record', t.record.total], t.record.home && ['Home', t.record.home], t.record.road && ['Away', t.record.road],
    data.coach && ['Coach', data.coach], t.venue && ['Home ground', t.venue.name],
  ].filter(Boolean) as [string, string][];
  return (
    <header className="tw-hero" data-stage={world.stage} data-voice={world.voice}>
      <div className="tw-crest" aria-hidden><Logo side={t} size={250} /></div>
      <div className="tw-names">
        <h1 style={{ ['--len' as string]: longest }}>{t.place && <><span className="tw-place-name">{t.place}</span>{' '}</>}<span className="tw-nick">{t.nick}</span></h1>
        <div className="tw-under">
          {t.standing && <span>{t.standing}</span>}
          {data.offSeason && <span>{data.season?.name} season finished</span>}
          <FollowButton league={t.league} team={t} />
          <UpdatedAt at={data.fetchedAt} error={board.error} onRefresh={board.refresh} />
        </div>
      </div>
      <div className="tw-deck">
        <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {done.length > 0 && <div className="tw-form"><p>Last five</p><ol>{done.slice(-5).map((g) => <li key={g.id} className={`tw-result tw-${g.result}`} aria-label={`${resultWord(g.result, t.sport)} against ${g.opponent.name}`}>{resultMark(g.result, t.sport)}</li>)}</ol></div>}
        {next && <div className="tw-next"><p>{next.state === 'live' ? 'Playing now' : 'Next game'}</p><ul><GameLine game={next} team={t} hasPages={false} /></ul></div>}
      </div>
    </header>
  );
}

function Overview({ data, hasPages }: { data: TeamPageData; hasPages: boolean }) {
  const t = data.team, [Noun, noun] = NOUNS[t.sport] || ['Points', 'points'];
  const games = data.games || [], season = data.season?.year;
  const played = games.filter((g) => g.state === 'final'), ahead = games.filter((g) => g.state === 'scheduled').slice(0, 5);
  const top = useMemo(() => leaders(t.sport, everyone(data)), [t.sport, data]);
  return (
    <div className="tw-grid">
      {played.length > 1 && <section className="sb-panel tw-wide"><SeasonChart key={season} games={played} unit={noun} sport={t.sport} /></section>}
      {ahead.length > 0 && <section className="sb-panel tw-side"><h2 className="sb-h2">Coming up</h2><ul>{ahead.map((g) => <GameLine key={g.id} game={g} team={t} hasPages={hasPages} />)}</ul></section>}
      {top.length > 0 && (
        <section className="tw-full" aria-labelledby="tw-top">
          <h2 id="tw-top" className="sb-h2">Leading the team</h2>
          <ul className="tw-leaders">{top.map((l) => (
            <li key={l.name}><Portrait player={l.player} big /><div><strong>{l.value}</strong><span className="tw-what">{l.name}</span><Link href={playerHref(t.sport, t.league, t.id, l.player.id)} className="tw-who tw-cover">{l.player.name}</Link></div></li>
          ))}</ul>
        </section>
      )}
      {data.table && <section className="sb-panel tw-wide"><TableSlice table={data.table} team={t} /></section>}
      {data.ranks.length > 0 && <section className="sb-panel tw-side"><h2 className="sb-h2">Against the league</h2>{data.ranks.map((r) => <RankLine key={r.id} rank={r} noun={Noun} />)}</section>}
    </div>
  );
}

function PlayerCard({ p, team }: { p: Player; team: Team }) {
  const nums = headline(team.sport, p);
  return (
    <li className="tw-player">
      <Portrait player={p} />
      <div className="tw-bio">
        <h3><Link href={playerHref(team.sport, team.league, team.id, p.id)} className="tw-cover">{p.name}</Link></h3>
        <p className="sb-muted">{[p.number && `No. ${p.number}`, p.positionName].filter(Boolean).join(', ')}</p>
        <p className="sb-muted">{[p.height, p.weight, p.age && `age ${p.age}`].filter(Boolean).join(', ')}</p>
        {(p.college || p.from) && <p className="sb-muted">{p.college || p.from}</p>}
        {p.injury && <p className="sb-warn">{p.injury.status}</p>}
      </div>
      {nums.length > 0 && <dl>{nums.map((n) => <div key={n.label}><dt>{n.label}</dt><dd>{n.value}</dd></div>)}</dl>}
    </li>
  );
}
function Roster({ data }: { data: TeamPageData }) {
  if (!data.roster?.length) return <p>ESPN lists no players for {data.team.name} right now.</p>;
  return <div className="space-y-8">{data.roster.map((g) => <section key={g.name}><h2 className="sb-h2">{g.name}</h2><ul className="tw-players">{g.players.map((p) => <PlayerCard key={p.id} p={p} team={data.team} />)}</ul></section>)}</div>;
}

function StatGroup({ group, players, team }: { group: (typeof COLUMNS)[string][number]; players: Player[]; team: Team }) {
  const lines = players.filter((p) => p.stats[group.group] && (!group.needs || figure(p.stats[group.group][group.needs]?.value)));
  const cols = group.stats.filter((s) => lines.some((p) => p.stats[group.group][s]));
  const [sort, setSort] = useState<{ by: string; down: boolean }>({ by: cols.find((c) => /avgPoints|Yards$|totalTackles|^points$|^hits$|^innings$|^games$|totalGoals|fieldGoalsMade/.test(c)) || cols[0], down: true });
  if (!lines.length) return null;
  const at = (p: Player) => figure(p.stats[group.group][sort.by]?.value) ?? -Infinity;
  const rows = [...lines].sort((a, b) => (sort.down ? at(b) - at(a) : at(a) - at(b)));
  return (
    <section className="sb-panel">
      <div className="sb-scroll" tabIndex={0} role="region" aria-label={group.name}>
        <table className="sb-stats tw-table">
          <caption className="sb-h2">{group.name}</caption>
          <thead><tr><th scope="col">Player</th>{cols.map((c) => (
            <th key={c} scope="col" aria-sort={sort.by === c ? (sort.down ? 'descending' : 'ascending') : undefined}>
              <button type="button" onClick={() => setSort((s) => ({ by: c, down: s.by === c ? !s.down : true }))}>{lines.find((p) => p.stats[group.group][c])!.stats[group.group][c].label}{sort.by === c && (sort.down ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />)}</button>
            </th>
          ))}</tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><th scope="row"><Link href={playerHref(team.sport, team.league, team.id, p.id)} className="tw-link">{p.name}</Link> <span className="sb-muted">{p.position}</span></th>{cols.map((c) => <td key={c} data-on={sort.by === c || undefined}>{p.stats[group.group][c]?.value ?? '–'}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}
function Stats({ data }: { data: TeamPageData }) {
  const players = everyone(data);
  if (!players.some((p) => Object.keys(p.stats).length)) return <p>ESPN has no player numbers for {data.team.name} yet.</p>;
  return <div className="space-y-6">{(COLUMNS[data.team.sport] || []).map((g) => <StatGroup key={g.group} group={g} players={players} team={data.team} />)}</div>;
}

const month = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
function Schedule({ data, hasPages }: { data: TeamPageData; hasPages: boolean }) {
  if (!data.games?.length) return <p>ESPN lists no games for {data.team.name} right now.</p>;
  const months = [...new Set(data.games.map((g) => month(g.start)))];
  return <div className="tw-months">{months.map((m) => <section key={m} className="sb-panel"><h2 className="sb-h2">{m}</h2><ul>{data.games!.filter((g) => month(g.start) === m).map((g) => <GameLine key={g.id} game={g} team={data.team} hasPages={hasPages} />)}</ul></section>)}</div>;
}

export function TeamPage({ sport, league, teamId, view, playerId }: { sport: SportDef; league: string; teamId: string; view: TeamView; playerId?: string }) {
  const board = useLiveBoard<TeamPageData>(`team:${league}:${teamId}`, () => lensCall<TeamPageData>('sports', 'sport-team', { league, teamId }), (d) => !!d.games?.some((g) => g.state === 'live'));
  const t = board.data?.team;
  const key = t && [t.id, t.league, t.color, t.alt, t.name].join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const world = useMemo(() => (t ? { ...worldFor(t), photo: t.venue?.photo || null, crest: { logo: t.logo, abbrev: t.abbrev, color: t.color } } : null), [key]);
  useWorld(world);
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  return (
    <div className="tw">
      {playerId
        ? <Link href={teamHref(sport.id, league, teamId, 'roster')} className="sb-open tw-back"><ChevronLeft size={18} aria-hidden />{t ? `${t.nick} roster` : 'Roster'}</Link>
        : <Link href={`/lenses/sports/${sport.id}?league=${league}`} className="sb-open tw-back"><ChevronLeft size={18} aria-hidden />{leagueLabel(sport, l)}</Link>}
      <BoardFrame<TeamPageData> board={board} isEmpty={() => false} empty={{ title: '', why: '' }} loading="Loading team" failed="This team’s page didn’t load">
        {(d) => world && (playerId ? <PlayerView key={playerId} team={d.team} playerId={playerId} world={world} hasPages={!!sport.Game} /> : (
          <>
            <Hero data={d} world={world} board={board} />
            <SectionBar label={`${d.team.name} pages`} items={(['overview', ...TEAM_VIEWS] as TeamView[]).map((v) => ({ id: v, label: VIEW_NAMES[v], href: teamHref(sport.id, league, teamId, v === 'overview' ? undefined : v), on: v === view }))} />
            {d.missing.length > 0 && <p role="status" className="sb-warn text-sm">Missing right now because ESPN didn’t answer: {d.missing.join(', ')}.</p>}
            <div key={view} className="tw-view">
              {view === 'overview' && <Overview data={d} hasPages={!!sport.Game} />}
              {view === 'roster' && <Roster data={d} />}
              {view === 'stats' && <Stats data={d} />}
              {view === 'schedule' && <Schedule data={d} hasPages={!!sport.Game} />}
            </div>
          </>
        ))}
      </BoardFrame>
    </div>
  );
}
