'use client';

/** One tournament, on the front page of golf and on its own page. */

import { formatValue, sourced } from '@/lib/lens-kit/sourced';
import { countryColors } from '../../shared/countries';
import { teamStyle } from '../../shared/game-parts';
import { Flag } from '../../shared/people';
import { dateRange } from '../../shared/time';
import { Leaderboard, Names, par } from './Leaderboard';
import type { GolfEvent } from './types';

export function GolfStatus({ event: e }: { event: GolfEvent }) {
  if (e.state === 'live') return <span className="sb-live"><span className="sb-lamp" aria-hidden />{e.statusText || 'Live'}</span>;
  return <span>{e.state === 'scheduled' ? dateRange(e.start, e.end) : e.state === 'canceled' ? 'Cancelled' : e.statusText}</span>;
}

function Facts({ event: e, at }: { event: GolfEvent; at: string }) {
  const count = (n: number) => { const s = sourced({ value: n, style: 'integer', source: { kind: 'feed', name: 'ESPN', at }, uncertainty: { kind: 'exact', why: 'measured' } }); return s.ok ? formatValue(s.n) : String(n); };
  const d = e.detail;
  const facts = [
    ...d.courses.map((c) => ['Course', [c.name, c.par && `par ${c.par}`, c.yards && `${count(c.yards)} yards`].filter(Boolean).join(', ')]),
    ['Prize money', d.purse], ['Last year’s winner', d.defending], ['Players', d.field || null],
  ].filter(([, v]) => v) as [string, string | number][];
  if (!facts.length) return null;
  return <dl className="sb-facts">{facts.map(([k, v], i) => <div key={`${k}-${i}`}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export function Tournament({ event: e, at }: { event: GolfEvent; at: string }) {
  const d = e.detail;
  const top = d.players.filter((p) => p.winner || (e.state !== 'final' && p.position === '1')).slice(0, 1)[0];
  const tied = !top && e.state !== 'final' ? d.players.filter((p) => p.position === 'T1') : [];
  return (
    <>
      <header className={`sb-panel sb-head space-y-4${e.state === 'live' ? ' sb-is-live' : ''}`} style={teamStyle({ color: countryColors(top?.players[0]?.flag)?.[0] }, '--home')}>
        <div className="sb-tourhead">
          <div className="min-w-0 space-y-1">
            <h1 className="sb-title">{e.name}</h1>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1">{d.major && <span className="sb-tag">Major</span>}<GolfStatus event={e} />{e.state !== 'scheduled' && <span className="sb-muted">{dateRange(e.start, e.end)}</span>}</p>
          </div>
          {top && (
            <div className="sb-champion">
              <span className="sb-flags">{top.players.map((p, i) => <Flag key={p.id || i} person={p} size={top.players.length > 1 ? 34 : 52} />)}</span>
              <p><span className="sb-muted block text-sm">{e.state === 'final' ? (top.players.length > 1 ? 'Winners' : 'Winner') : 'Leader'}</span><span className="sb-headname sb-winner"><Names player={top} sport={e.sport} league={e.league} /></span></p>
              <span className="sb-plate sb-xl sb-win">{par(top.score)}</span>
            </div>
          )}
          {tied.length > 1 && <div className="sb-champion"><p><span className="sb-muted block text-sm">Leading</span><span className="sb-headname">{tied.length} players tied</span></p><span className="sb-plate sb-xl">{par(tied[0].score)}</span></div>}
        </div>
        <Facts event={e} at={at} />
      </header>
      {d.format === 'match' && <p>This is a team event played as head-to-head matches. ESPN doesn’t send its scores as a leaderboard, so there’s nothing to list here.</p>}
      {d.format === 'none' && <p>{e.state === 'canceled' ? 'This tournament was cancelled.' : e.state === 'scheduled' ? 'ESPN hasn’t listed the players yet.' : 'ESPN has no leaderboard for this tournament.'}</p>}
      {d.players.length > 0 && <Leaderboard event={e} />}
    </>
  );
}
