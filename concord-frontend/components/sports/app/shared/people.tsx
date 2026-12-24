'use client';

/** Names of people who play for themselves: a flag where a team has its logo, and a link to their page. */

import Link from 'next/link';
import type { Person } from '../types';
import { countryColors } from './countries';
import { Logo, personHref, teamStyle } from './game-parts';

export const Flag = ({ person, size = 24 }: { person: Pick<Person, 'flag' | 'country'>; size?: number }) => (
  person.flag ? <span className="sb-flag"><Logo side={{ logo: person.flag }} size={size} /><span className="sr-only">{person.country} </span></span> : null
);

export function PersonLink({ person, sport, league, short = false }: { person: Person; sport: string; league: string; short?: boolean }) {
  const name = short ? person.short : person.name;
  return person.id ? <Link href={personHref(sport, league, person.id)} className="sb-name">{name}</Link> : <>{name}</>;
}

/** Five sets leave a phone room for the surname, as on a court's scoreboard. */
const surname = (short: string) => short.replace(/^(?:\S\.\s*)+/, '') || short;

/** One side of a match: a player, or a pair, on their country's colour. */
export function PeopleSide({ players, seed, winner, sport, league }: { players: Person[]; seed: number | null; winner: boolean; sport: string; league: string }) {
  const pair = players.length > 1;
  return (
    <div className="sb-side sb-people" style={teamStyle({ color: countryColors(players[0]?.flag)?.[0] })}>
      <span className="sb-flags">{players.map((p, i) => <Flag key={p.id || i} person={p} size={pair ? 18 : 24} />)}</span>
      <span className={`sb-team${winner ? ' sb-winner' : ''}`}>
        {players.map((p, i) => (
          <span key={p.id || i}>{i > 0 && ' / '}{pair ? <PersonLink person={p} sport={sport} league={league} short /> : (
            <><span className="sb-wide"><PersonLink person={p} sport={sport} league={league} /></span><span className="sb-narrow"><PersonLink person={{ ...p, short: surname(p.short) }} sport={sport} league={league} short /></span></>
          )}</span>
        ))}
        {seed ? <span className="sb-seed" title={`Seeded ${seed}`}><span className="sr-only">, seeded </span>{seed}</span> : null}
      </span>
    </div>
  );
}
