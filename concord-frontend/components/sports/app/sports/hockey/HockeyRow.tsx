'use client';
import { GamePanel } from '../../shared/game-parts';
import { PeriodLine } from '../../shared/PeriodLine';
import type { Goalie, Half, HockeyEvent } from './types';

const ROLE: Record<Goalie['role'], string> = { expected: 'Expected in goal', confirmed: 'Starting in goal', won: 'Winning goalie', lost: 'Losing goalie' };
const SIDES: Half[] = ['away', 'home'];

export function HockeyRow({ event }: { event: HockeyEvent }) {
  const { shots, goalies } = event.detail || {};
  const line = (s: Half) => {
    const g = goalies?.[s];
    return g ? <span key={s}>{ROLE[g.role]}: {g.name} ({event[s].abbrev}){g.line && ` ${g.line}`}</span> : null;
  };
  return (
    <GamePanel event={event} foot={(shots || goalies) && <>
      {shots && <span>Shots: {event.away.abbrev} {shots.away}, {event.home.abbrev} {shots.home}</span>}
      {/* The winner's goalie first, as a hockey line score has it. */}
      {(goalies?.home?.role === 'won' ? [...SIDES].reverse() : SIDES).map(line)}
    </>}>
      <PeriodLine event={event} unit="Goals" />
    </GamePanel>
  );
}
