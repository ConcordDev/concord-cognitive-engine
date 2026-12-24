'use client';
import { GamePanel } from '../../shared/game-parts';
import { PeriodLine } from '../../shared/PeriodLine';
import { Field } from './Field';
import type { FootballEvent, FootballLeader } from './types';

const KIND: Record<FootballLeader['kind'], string> = { passing: 'Passing', rushing: 'Rushing', receiving: 'Receiving' };

export function FootballRow({ event }: { event: FootballEvent }) {
  // One name each for passing, rushing and receiving is as much as a board row can carry.
  const top = (Object.keys(KIND) as FootballLeader['kind'][]).flatMap((k) => event.detail?.leaders.find((l) => l.kind === k) || []);
  // Before kickoff ESPN sends season totals under the same names as game ones.
  const season = event.state === 'scheduled' ? ' this season' : '';
  return (
    <GamePanel event={event} foot={top.map((l) => <span key={l.kind}>{KIND[l.kind]}{season}: {l.name}{l.side ? ` (${event[l.side].abbrev})` : ''} {l.line}</span>)}>
      <PeriodLine event={event} />
      <Field event={event} />
    </GamePanel>
  );
}
