'use client';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { HockeyRow } from './HockeyRow';
import type { HockeyDetail } from './types';

export function HockeyBoard(props: BoardPageProps) {
  return <BoardPage<HockeyDetail> {...props}>{(events) => <div className="sb-games">{events.map((e) => <HockeyRow key={e.id} event={e} />)}</div>}</BoardPage>;
}
