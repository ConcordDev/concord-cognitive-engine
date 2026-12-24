'use client';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { SoccerRow } from './SoccerRow';
import type { SoccerDetail } from './types';

export function SoccerBoard(props: BoardPageProps) {
  return <BoardPage<SoccerDetail> {...props}>{(events) => <div className="sb-games">{events.map((e) => <SoccerRow key={e.id} event={e} />)}</div>}</BoardPage>;
}
