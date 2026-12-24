'use client';
import { useState } from 'react';
import { countryColors } from '../../shared/countries';
import { teamStyle } from '../../shared/game-parts';
import { Flag, PersonLink } from '../../shared/people';
import { dateRange } from '../../shared/time';
import { TournamentFrame } from '../../shared/TournamentFrame';
import type { GamePageProps } from '../registry';
import { DrawPicker, drawsIn, Round } from './parts';
import type { TennisEvent, TennisPage } from './types';

function Tournament({ event: e }: { event: TennisEvent }) {
  const draws = drawsIn([e.detail]);
  const [picked, setPicked] = useState(draws[0]);
  const matches = e.detail.matches.filter((m) => m.draw === picked);
  const rounds = e.detail.rounds[picked] || [];
  const isEarly = (r: string) => /^Qualif/.test(r);
  const early = rounds.filter(isEarly), main = rounds.filter((r) => !isEarly(r));
  const champion = e.detail.champions[picked];
  const show = (r: string) => <Round key={`${picked}-${r}`} name={r} heading="h2" matches={matches.filter((m) => m.round === r)} sport={e.sport} league={e.league} />;
  return (
    <>
      <header className="sb-panel sb-head sb-tourhead" style={teamStyle({ color: countryColors(champion?.players[0]?.flag)?.[0] }, '--home')}>
        <div className="min-w-0 space-y-1">
          <h1 className="sb-title">{e.name}</h1>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1">{e.detail.major && <span className="sb-tag">Grand Slam</span>}<span className="sb-muted">{dateRange(e.start, e.end)}</span>{e.venue && <span className="sb-muted">{e.venue}</span>}</p>
        </div>
        {champion && (
          <div className="sb-champion">
            <span className="sb-flags">{champion.players.map((p, i) => <Flag key={p.id || i} person={p} size={champion.players.length > 1 ? 34 : 52} />)}</span>
            <p><span className="sb-muted block text-sm">{champion.players.length > 1 ? 'Champions' : 'Champion'}</span><span className="sb-headname sb-winner">{champion.players.map((p, i) => <span key={p.id || i}>{i > 0 && ' / '}<PersonLink person={p} sport={e.sport} league={e.league} /></span>)}</span></p>
          </div>
        )}
      </header>
      <DrawPicker draws={draws} on={picked} onPick={setPicked} />
      {!matches.length && <p>ESPN hasn’t listed any matches for this tournament yet.</p>}
      {main.map(show)}
      {early.length > 0 && <details className="sb-more" key={picked}><summary>Qualifying</summary><div className="space-y-8">{early.map(show)}</div></details>}
    </>
  );
}

export function TennisTournament(props: GamePageProps) {
  return <TournamentFrame<TennisPage> {...props} back="scores">{(p) => <Tournament event={p.event} />}</TournamentFrame>;
}
