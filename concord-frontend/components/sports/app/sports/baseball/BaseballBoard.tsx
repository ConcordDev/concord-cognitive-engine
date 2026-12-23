'use client';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { BaseballRow } from './BaseballRow';
import type { BaseballDetail } from './types';

/** The inning line needs the width, so games hang two across only on a wide screen. */
export function BaseballBoard(props: BoardPageProps) {
  return <BoardPage<BaseballDetail> {...props}>{(events) => <div className="sb-games">{events.map((e) => <BaseballRow key={e.id} event={e} />)}</div>}</BoardPage>;
}
