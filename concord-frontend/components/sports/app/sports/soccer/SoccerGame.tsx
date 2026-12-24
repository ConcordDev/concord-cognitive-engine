'use client';
import Link from 'next/link';
import { GamePage } from '../GamePage';
import type { GamePageProps } from '../registry';
import { playerHref, sidesOf } from '../../shared/game-parts';
import { TeamStats } from '../../shared/TeamStats';
import { Lineups } from './Lineups';
import { Ball, Card } from './marks';
import type { Moment, SoccerPage } from './types';

function What({ page, m }: { page: SoccerPage; m: Moment }) {
  // An own goal counts for one side and was scored by a player of the other.
  const plays = m.how === 'Own goal' ? (m.side === 'home' ? 'away' : 'home') : m.side;
  const team = plays && page.event[plays].id;
  const name = !m.name ? null : team && m.playerId ? <Link className="sb-name" href={playerHref(page.event.sport, page.event.league, team, m.playerId)}>{m.name}</Link> : m.name;
  if (!name) return <span>{m.text}</span>;
  const note = m.kind === 'goal' ? [m.how, m.other && m.how !== 'Penalty' && `assist ${m.other}`].filter(Boolean).join(', ')
    : m.kind === 'sub' ? m.other && `for ${m.other}` : m.how;
  return (
    <span className="min-w-0">
      {m.kind === 'goal' && <Ball />}{(m.kind === 'yellow' || m.kind === 'red') && <Card kind={m.kind} />} {m.kind === 'goal' ? <strong>{name}</strong> : name}
      {note && <span className="sb-muted block text-sm">{note}</span>}
    </span>
  );
}

/** The match down the middle: the home side's moments on the left, the visitors' on the right. */
function Timeline({ page }: { page: SoccerPage }) {
  if (!page.timeline.length) return null;
  const [left] = sidesOf(page.event);
  return (
    <section className="sb-panel sb-sheet space-y-2">
      <h2 className="sb-h2">The match</h2>
      <ol className="sb-timeline">
        {page.timeline.map((m) => (m.kind === 'break'
          ? <li key={m.id} className="sb-break"><span>{m.text} <strong className="sb-num">{m.home}–{m.away}</strong></span></li>
          : (
            <li key={m.id} className={`${m.side === left ? 'sb-left' : 'sb-right'}${m.kind === 'goal' ? ' sb-scored' : ''}`}>
              <What page={page} m={m} />
              <span className="sb-num sb-minute">{m.minute}{m.kind === 'goal' && <strong className="block">{m.home}–{m.away}</strong>}</span>
            </li>
          )))}
      </ol>
    </section>
  );
}

function Shootout({ page }: { page: SoccerPage }) {
  if (!page.shootout.length) return null;
  const [left] = sidesOf(page.event), d = page.event.detail?.shootout;
  return (
    <section className="sb-panel sb-sheet space-y-2">
      <h2 className="sb-h2">Shootout{d && <span className="sb-num"> {d.home}–{d.away}</span>}</h2>
      <ol className="sb-timeline">
        {page.shootout.map((k, i) => (
          <li key={k.id} className={`${k.side === left ? 'sb-left' : 'sb-right'}${k.scored ? ' sb-scored' : ''}`}>
            <span className="min-w-0">{k.name} <span className="sb-muted">{k.scored ? 'scored' : 'missed'}</span></span>
            <span className="sb-num sb-minute">{i + 1}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Commentary({ page }: { page: SoccerPage }) {
  if (!page.commentary.length) return null;
  return (
    <details className="sb-drive">
      <summary><h2 className="sb-h2">Minute by minute</h2><span className="sb-muted">{page.commentary.length} entries, latest first</span></summary>
      <ol className="sb-plays sb-minutes">
        {[...page.commentary].reverse().map((c) => <li key={c.id}><span className="sb-num sb-muted">{c.minute}</span><span className="min-w-0">{c.text}</span></li>)}
      </ol>
    </details>
  );
}

export function SoccerGame(props: GamePageProps) {
  return (
    <GamePage<SoccerPage> {...props}>
      {(page) => (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-6"><Shootout page={page} /><Timeline page={page} /></div>
            <TeamStats event={page.event} stats={page.teamStats} />
          </div>
          <Lineups page={page} />
          <Commentary page={page} />
        </>
      )}
    </GamePage>
  );
}
