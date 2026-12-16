'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { AutomationCurve, AutomationLane, AutomationPoint, DAWProject, DAWTrack } from '@/lib/daw/types';
import { automationTargets, writeLanePoint, type AutomationTarget } from '@/lib/daw/automation-targets';

export const AUTO_H = 60;
const PAD = 6;

/** Hz knobs are drawn on a log scale, so the low end is not squashed. */
function scaleFor(target: AutomationTarget) {
  const log = target.unit === 'Hz' && target.min > 0;
  const lo = log ? Math.log(target.min) : target.min;
  const hi = log ? Math.log(target.max) : target.max;
  const norm = (v: number) => {
    const x = log ? Math.log(Math.max(target.min, v)) : v;
    return hi > lo ? Math.max(0, Math.min(1, (x - lo) / (hi - lo))) : 0;
  };
  const denorm = (u: number) => {
    const x = lo + Math.max(0, Math.min(1, u)) * (hi - lo);
    return log ? Math.exp(x) : x;
  };
  return { norm, denorm };
}

export function formatLaneValue(target: AutomationTarget, v: number): string {
  if (target.path === 'pan') {
    if (Math.abs(v) < 0.005) return 'C';
    return `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}`;
  }
  if (target.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
  if (target.unit === 'dB') return `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
  if (target.unit === 's') return `${v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s'}`;
  if (target.unit === ':1') return `${v.toFixed(1)}:1`;
  if (target.max <= 1 && target.min >= 0) return `${Math.round(v * 100)}%`;
  return v.toFixed(2);
}

/** Points drawn as a line, with step points holding until the next one. */
export function lanePolyline(points: AutomationPoint[], width: number, beatWidth: number, yOf: (v: number) => number): string {
  const sorted = points.slice().sort((a, b) => a.beat - b.beat);
  if (!sorted.length) return '';
  const cmds: string[] = [`0,${yOf(sorted[0].value)}`];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    cmds.push(`${a.beat * beatWidth},${yOf(a.value)}`);
    if (b && a.curve === 'step') cmds.push(`${b.beat * beatWidth},${yOf(a.value)}`);
  }
  cmds.push(`${width},${yOf(sorted[sorted.length - 1].value)}`);
  return cmds.join(' ');
}

export interface AutomationLaneRowProps {
  project: DAWProject;
  track: DAWTrack;
  path: string;
  headerWidth: number;
  width: number;
  beatWidth: number;
  /** Snap for new and dragged points, in beats. Alt drags freely. */
  grid: number;
  onPath: (path: string) => void;
  onLanes: (lanes: AutomationLane[], key?: string) => void;
}

/**
 * One automation lane under a track in the arrangement. Double-click adds a
 * point, drag moves it, Delete removes the selected point.
 */
export function AutomationLaneRow({ project, track, path, headerWidth, width, beatWidth, grid, onPath, onLanes }: AutomationLaneRowProps) {
  const targets = automationTargets(project, track);
  const target = targets.find((t) => t.path === path) || targets[0];
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; beat: number; value: number } | null>(null);
  if (!target) return null;
  const lane = track.automationLanes.find((l) => l.parameterPath === target.path);
  const stored = lane?.points || [];
  const points = stored.map((pt) => (drag && pt.id === drag.id ? { ...pt, beat: drag.beat, value: drag.value } : pt));
  const selected = points.find((pt) => pt.id === sel) || null;
  const { norm, denorm } = scaleFor(target);
  const yOf = (v: number) => PAD + (1 - norm(v)) * (AUTO_H - PAD * 2);
  const valueOfY = (y: number) => denorm(1 - (y - PAD) / (AUTO_H - PAD * 2));
  const snap = (beat: number, free: boolean) => Math.max(0, free ? Math.round(beat * 100) / 100 : Math.round(beat / grid) * grid);
  const setPoints = (next: AutomationPoint[], key: string) => {
    if (!lane) return;
    onLanes(track.automationLanes.map((l) => (l.id === lane.id ? { ...l, points: next.slice().sort((a, b) => a.beat - b.beat) } : l)), key);
  };
  const remove = (id: string) => {
    setPoints(stored.filter((pt) => pt.id !== id), `lane-del-${id}`);
    setSel(null);
  };
  const shown = selected ? selected.value : target.value;

  return (
    <div className="flex border-b border-white/5" style={{ height: AUTO_H }} data-testid="studio-automation-lane">
      <div className="sticky left-0 z-10 flex flex-col justify-center gap-1 border-r border-white/5 bg-[var(--bo-console)] px-2" style={{ width: headerWidth }}>
        <div className="flex items-center gap-1">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: track.color }} />
          <select
            aria-label={`${track.name} lane parameter`}
            value={target.path}
            onChange={(e) => { setSel(null); onPath(e.target.value); }}
            className="min-w-0 flex-1 truncate rounded bg-white/5 px-1 py-0.5 text-[10px] text-zinc-200"
          >
            {targets.map((t) => {
              const has = track.automationLanes.some((l) => l.parameterPath === t.path && l.points.length > 0);
              return <option key={t.path} value={t.path}>{has ? `• ${t.name}` : t.name}</option>;
            })}
          </select>
        </div>
        <div className="flex items-center gap-1 text-[10px] text-zinc-400">
          <span className="min-w-0 flex-1 truncate font-mono text-zinc-200" data-testid="studio-automation-value">{formatLaneValue(target, shown)}</span>
          {selected && (
            <>
              <button
                type="button"
                className={cn('rounded px-1 py-0.5', selected.curve === 'step' ? 'bg-amber-500/25 text-amber-200' : 'bg-white/5 text-zinc-400')}
                title="Step holds the value until the next point; Ramp slides to it"
                onClick={() => {
                  const curve: AutomationCurve = selected.curve === 'step' ? 'linear' : 'step';
                  setPoints(stored.map((pt) => (pt.id === selected.id ? { ...pt, curve } : pt)), `lane-curve-${selected.id}`);
                }}
              >{selected.curve === 'step' ? 'Step' : 'Ramp'}</button>
              <button type="button" className="rounded px-1 py-0.5 text-zinc-400 hover:bg-white/10" onClick={() => remove(selected.id)}>Delete</button>
            </>
          )}
          {!selected && stored.length > 0 && (
            <button type="button" className="rounded px-1 py-0.5 text-zinc-500 hover:bg-white/10" title="Remove every point on this lane" onClick={() => setPoints([], `lane-clear-${lane?.id}`)}>Clear</button>
          )}
        </div>
      </div>
      <div
        className="relative cursor-crosshair bg-[var(--bo-room)]"
        style={{ width }}
        title={`Double-click to add a ${target.name} point. Drag to move it; Alt moves freely. Delete removes the selected point.`}
        data-testid="studio-automation-body"
        onDoubleClick={(e) => {
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const beat = snap((e.clientX - rect.left) / beatWidth, e.altKey);
          const value = valueOfY(e.clientY - rect.top);
          onLanes(writeLanePoint(track, target, beat, value, { curve: 'linear' }), `lane-add-${target.path}`);
        }}
        onPointerDown={(e) => { if (e.target === e.currentTarget) setSel(null); }}
      >
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          {points.length > 0
            ? <polyline fill="none" stroke={track.color} strokeWidth="1.5" points={lanePolyline(points, width, beatWidth, yOf)} />
            : <line x1={0} x2={width} y1={yOf(target.value)} y2={yOf(target.value)} stroke="rgba(255,255,255,0.15)" strokeDasharray="4 4" />}
        </svg>
        {points.map((pt) => (
          <button
            key={pt.id}
            type="button"
            data-testid="studio-automation-point"
            aria-label={`${target.name} ${formatLaneValue(target, pt.value)} at beat ${pt.beat}`}
            aria-pressed={pt.id === sel}
            className={cn('absolute z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70', pt.id === sel ? 'bg-white' : 'bg-zinc-500')}
            style={{ left: pt.beat * beatWidth, top: yOf(pt.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); remove(pt.id); }
            }}
            onClick={(e) => { e.stopPropagation(); setSel(pt.id); }}
            onDoubleClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              e.preventDefault();
              setSel(pt.id);
              const origin = { x: e.clientX, y: e.clientY, beat: pt.beat, u: norm(pt.value) };
              let latest = { id: pt.id, beat: pt.beat, value: pt.value };
              let moved = false;
              const move = (ev: PointerEvent) => {
                moved = true;
                const beat = snap(origin.beat + (ev.clientX - origin.x) / beatWidth, ev.altKey);
                const value = denorm(origin.u - (ev.clientY - origin.y) / (AUTO_H - PAD * 2));
                latest = { id: pt.id, beat, value: Math.max(target.min, Math.min(target.max, value)) };
                setDrag(latest);
              };
              const up = () => {
                window.removeEventListener('pointermove', move);
                setDrag(null);
                if (!moved) return;
                setPoints(stored.map((p) => (p.id === latest.id ? { ...p, beat: latest.beat, value: latest.value } : p)), `lane-move-${pt.id}`);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up, { once: true });
            }}
          />
        ))}
      </div>
    </div>
  );
}
