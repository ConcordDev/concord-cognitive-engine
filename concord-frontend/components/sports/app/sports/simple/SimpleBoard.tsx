'use client';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { SimpleRow } from './SimpleRow';

export function SimpleBoard(props: BoardPageProps) {
  return <BoardPage {...props}>{(events) => <div className="sb-games sb-games-3">{events.map((e) => <SimpleRow key={e.id} event={e} />)}</div>}</BoardPage>;
}
