'use client';
import { GamePanel } from '../../shared/game-parts';
import { PeriodLine } from '../../shared/PeriodLine';
import type { BasketballEvent } from './types';

export function BasketballRow({ event }: { event: BasketballEvent }) {
  const l = event.detail?.leaders;
  // Before tip-off ESPN sends season averages under the same name as game points.
  const suffix = event.state === 'scheduled' ? ' a game' : ' pts';
  const lead = (['away', 'home'] as const).filter((s) => l?.[s]);
  return (
    <GamePanel event={event} foot={lead.map((s) => <span key={s}>{event[s].abbrev}: {l![s]!.name} {l![s]!.points}{suffix}</span>)}>
      <PeriodLine event={event} />
    </GamePanel>
  );
}
