'use client';

import { useEffect, useState } from 'react';
import { lensCall } from '@/lib/lens-kit/api';
import { LensError, LensLoading } from '@/components/lens-kit/LensStates';
import { FollowButton } from '../shared/FollowButton';
import { useFollows } from '../shared/follows';
import { Logo } from '../shared/game-parts';
import { leagueLabel, matchesSport, SPORT_INFO } from '../sports/leagues';
import type { Follow, TeamHit } from '../types';

type Hits = { teams: TeamHit[]; failed: string[] };

function useTeams(league: string | null, q: string) {
  const [state, setState] = useState<{ loading: boolean; hits: Hits | null; error: string | null }>({ loading: false, hits: null, error: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!league && q.length < 2) { setState({ loading: false, hits: null, error: null }); return; }
    let stale = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    const t = setTimeout(async () => {
      const r = await lensCall<Hits>('sports', 'espn-teams', { ...(league ? { league } : {}), q });
      if (!stale) setState({ loading: false, hits: r.ok ? r.result || null : null, error: r.ok ? null : r.error || 'No answer.' });
    }, q ? 250 : 0);
    return () => { stale = true; clearTimeout(t); };
  }, [league, q, again]);
  return { ...state, retry: () => setAgain((n) => n + 1) };
}

/** Pick a league, or type a team or a player. With `replaces`, following a team swaps out an old typed-in one. */
export function FollowPicker({ start = '', replaces }: { start?: string; replaces?: string }) {
  const { follows } = useFollows();
  const [league, setLeague] = useState<string | null>(null);
  const [text, setText] = useState(start);
  const q = text.trim().toLowerCase();
  const { loading, hits, error, retry } = useTeams(league, q);
  // "Football" is two sports, so typing it offers both sports' leagues.
  const sports = q && SPORT_INFO.some((s) => matchesSport(s, q)) ? SPORT_INFO.filter((s) => matchesSport(s, q)) : SPORT_INFO;
  const mine = follows.filter((f) => f.teamId);
  return (
    <section className="sb-panel space-y-4" aria-label="Pick teams and players">
      {!replaces && mine.length > 0 && !league && !q && (
        <ul className="sb-teams">{mine.map((f) => <li key={f.id}><Logo side={{ logo: f.logo ?? null }} size={28} /><span className="min-w-0 flex-1 truncate">{f.name}</span><FollowButton league={f.league} team={{ id: f.teamId!, name: f.name }} /></li>)}</ul>
      )}
      <input type="search" className="sb-input w-full max-w-md" aria-label="Search teams and players" placeholder="Team, player or sport" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="sb-tools" role="group" aria-label="Leagues">
        {sports.flatMap((s) => s.leagues.map((l) => (
          <button key={l.id} type="button" className="sb-button" aria-pressed={league === l.id}
            onClick={() => { setLeague((v) => (v === l.id ? null : l.id)); if (q && matchesSport(s, q)) setText(''); }}>{leagueLabel(s, l)}</button>
        )))}
      </div>
      {loading && !hits && <LensLoading label="Loading" rows={4} />}
      {error && <LensError title="The list didn’t load" error={error} onRetry={retry} />}
      {hits && (
        <>
          {hits.failed.length > 0 && <p role="status" className="sb-warn text-sm">Couldn’t search {hits.failed.join(', ')}.</p>}
          {hits.teams.length === 0 && <p className="sb-muted">No one called “{text.trim()}” here.</p>}
          <ul className="sb-teams" aria-busy={loading}>
            {hits.teams.map((t) => {
              const s = SPORT_INFO.find((x) => x.id === t.sport);
              return (
                <li key={`${t.league}-${t.id}`}>
                  <Logo side={t} size={28} />
                  <span className="min-w-0 flex-1">{t.name}{!league && s && <span className="sb-muted block text-sm">{leagueLabel(s, { name: t.leagueName })}</span>}</span>
                  <FollowButton league={t.league} team={t} replaces={replaces} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** A team followed by name before the lens knew real teams. It can't show scores until it's matched. */
export function MatchOldFollow({ follow }: { follow: Follow }) {
  const { removeTyped } = useFollows();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-2">
        <span>You follow “{follow.name}”, but it isn’t linked to a real team yet.</span>
        <button type="button" className="sb-button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Match this team</button>
        <button type="button" className="sb-button" onClick={async () => setNote(await removeTyped(follow))}>Remove</button>
        {note && <span role="alert" className="sb-warn">{note}</span>}
      </p>
      {open && <FollowPicker start={follow.name} replaces={follow.id} />}
    </div>
  );
}
