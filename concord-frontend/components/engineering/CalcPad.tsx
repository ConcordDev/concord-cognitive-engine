'use client';
/**
 * Engineering, The Calc Pad (approved look, 2026-12-22): one beam per sheet,
 * worked end to end by engineering.padCheck, the same call an agent makes.
 * This file is the frame; the sheet is in pad/, the other rooms in Rooms.tsx.
 */
import { useEffect, useRef, useState } from 'react';
import css from './pad/pad.module.css';
import { padFonts } from './pad/padFonts';
import { Inputs } from './pad/Inputs';
import { Paper } from './pad/Paper';
import { usePad } from './pad/usePad';
import { FeaReceipts, RobotsRoom, UnitStrip } from './Rooms';
import { DeterministicPanel } from './DeterministicPanel';
import { FrameDrawing } from './pad/Drawings';
import { EngineeringPane } from './EngineeringPane';
import { calcpadSkin } from '@/components/lens/skins/calcpad';
import type { EngView } from './types';

const ROOMS = [['pad', 'Pad'], ['frames', 'Frames'], ['calcs', 'Calcs'], ['tolerance', 'Tolerance'], ['robots', 'Robots'], ['bom', 'BOM'], ['workshop', 'Workshop']] as const;
type Room = (typeof ROOMS)[number][0];
const VIEWS: [EngView, string][] = [['geometry', 'Geometry'], ['model', 'Model'], ['loads', 'Loads'], ['materials', 'Materials'], ['analysis', 'Analysis'], ['results', 'Results'], ['physics', 'Multi-physics'], ['feed', 'News'], ['actions', 'Your files']];
const Pane = ({ view }: { view: EngView }) => <div className={calcpadSkin}><EngineeringPane active={view} /></div>;

export function CalcPad() {
  const pad = usePad();
  const [room, setRoom] = useState<Room>('pad');
  const [view, setView] = useState<EngView>('model');
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => { // the address says which room is open, so a link or a reload lands on it
    const read = () => { const r = new URLSearchParams(window.location.search).get('room'); setRoom(ROOMS.find(([id]) => id === r)?.[0] ?? 'pad'); };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const open = (r: Room) => { setRoom(r); const u = new URL(window.location.href); u.searchParams.set('room', r); window.history.pushState(null, '', u); };
  const check = async () => {
    const ok = await pad.check();
    if (ok && window.matchMedia?.('(max-width: 900px)').matches) paper.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (!ok) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-calc-pad] form [aria-invalid="true"]')?.focus());
  };
  return (
    <div className={`${css.pad} ${padFonts}`} data-calc-pad>
      <div className={css.rooms} role="tablist" aria-label="Engineering rooms">{ROOMS.map(([id, label]) => <button key={id} role="tab" aria-selected={room === id} onClick={() => open(id)}>{label}</button>)}</div>
      {room === 'pad' && <div className={css.desk}><Inputs pad={pad} onCheck={() => void check()} /><div ref={paper} style={{ display: 'grid', minWidth: 0, minHeight: 0 }}><Paper pad={pad} /></div></div>}
      {room === 'frames' && <><div className={css.sub} role="tablist" aria-label="Frame model views">{VIEWS.map(([id, label]) => <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)}>{label}</button>)}</div><div className={css.room}>{['model', 'loads', 'analysis'].includes(view) ? <div className={css.split}><Pane view={view} /><div className={css.side}><FrameDrawing /><FeaReceipts /></div></div> : <><FeaReceipts /><Pane view={view} /></>}</div></>}
      {room === 'calcs' && <div className={css.room}><UnitStrip /><Pane view="calcs" /></div>}
      {room === 'tolerance' && <div className={css.room}><Pane view="tolerance" /></div>}
      {room === 'robots' && <div className={css.room}><RobotsRoom /></div>}
      {room === 'bom' && <div className={css.room}><Pane view="bom" /></div>}
      {room === 'workshop' && <div className={css.room}><DeterministicPanel /></div>}
    </div>
  );
}
