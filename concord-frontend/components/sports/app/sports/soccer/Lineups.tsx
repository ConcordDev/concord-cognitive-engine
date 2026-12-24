'use client';
import Link from 'next/link';
import { playerHref, sidesOf, teamStyle } from '../../shared/game-parts';
import { Ball, Card } from './marks';
import type { Half, Lineup, LineupPlayer, SoccerPage } from './types';

type Props = { page: SoccerPage; side: Half; lineup: Lineup };

function Name({ page, side, player, short = false }: { page: SoccerPage; side: Half; player: LineupPlayer; short?: boolean }) {
  const team = page.event[side].id;
  // On the pitch there's room for a surname; the full name is what's read out.
  const text = short ? (player.short || player.name).replace(/^\p{L}\. /u, '') : player.name;
  return team && player.id
    ? <Link className="sb-name" href={playerHref(page.event.sport, page.event.league, team, player.id)} aria-label={player.name}>{text}</Link>
    : <span>{text}</span>;
}

const Marks = ({ p }: { p: LineupPlayer }) => <>{p.goals > 0 && <Ball count={p.goals} />}{p.yellow && !p.red && <Card kind="yellow" />}{p.red && <Card kind="red" />}</>;

function Pitch({ page, side, lineup }: Props) {
  return (
    <div className="sb-pitch" style={teamStyle(page.event[side])}>
      <svg viewBox="0 0 100 110" preserveAspectRatio="none" aria-hidden className="sb-pitch-lines">
        <path d="M2 2H98V108H2ZM22 108V88H78V108M38 108V100H62V108M36 2A14 12 0 0 0 64 2M42 88A9 6 0 0 1 58 88" />
      </svg>
      <ol aria-label={`${page.event[side].name} line-up, ${lineup.formation}`}>
        {/* Drawn attacking up the page, so the forwards come first. */}
        {[...lineup.rows!].reverse().map((row) => (
          <li key={row[0].id || row[0].name}>
            {row.map((p) => (
              <span key={p.id || p.name} className="sb-spot">
                <span className="sb-shirt"><span aria-hidden={!p.number}>{p.number}</span><span className="sb-spotmarks"><Marks p={p} /></span></span>
                <Name page={page} side={side} player={p} short />
                {p.off && <span className="sb-muted sb-off">Off {p.off}</span>}
              </span>
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Team({ page, side, lineup }: Props) {
  const came = lineup.bench.filter((p) => p.on), stayed = lineup.bench.filter((p) => !p.on);
  const listed = (p: LineupPlayer) => <li key={p.id || p.name}><span className="sb-num sb-muted">{p.number}</span><span className="min-w-0"><Name page={page} side={side} player={p} /> <Marks p={p} />{p.on && <span className="sb-muted"> {p.on}{p.for && ` for ${p.for}`}</span>}</span></li>;
  return (
    <div className="min-w-0 space-y-3">
      <h3 className="flex items-baseline justify-between gap-3 font-semibold"><span>{page.event[side].name}</span>{lineup.formation && <span className="sb-num sb-muted">{lineup.formation}</span>}</h3>
      {lineup.rows ? <Pitch page={page} side={side} lineup={lineup} /> : <ul className="sb-squad">{lineup.starters.map(listed)}</ul>}
      {came.length > 0 && <><h4 className="sb-muted text-sm">Came on</h4><ul className="sb-squad">{came.map(listed)}</ul></>}
      {stayed.length > 0 && <p className="sb-muted text-sm">{came.length ? 'Unused' : 'Bench'}: {stayed.map((p) => p.name).join(', ')}</p>}
    </div>
  );
}

export function Lineups({ page }: { page: SoccerPage }) {
  const sides = sidesOf(page.event).filter((s) => page.lineups[s]);
  if (!sides.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="sb-h2">Line-ups</h2>
      <div className="sb-elevens">{sides.map((s) => <Team key={s} page={page} side={s} lineup={page.lineups[s]!} />)}</div>
    </section>
  );
}
