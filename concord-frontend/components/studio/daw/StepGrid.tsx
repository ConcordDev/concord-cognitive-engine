'use client';

import { useRef, useState } from 'react';
import { Plus, X, Volume2, VolumeX } from 'lucide-react';
import type { DAWClip, DAWProject, DAWTrack, DrumPattern, DrumStep } from '@/lib/daw/types';
import {
  emptyPattern, resizePattern, addRow, removeRow, patchRow, patchStep, rowPitch, rowLabel, clampSwing,
  STEP_COUNTS, STEP_RESOLUTIONS, RATCHETS, PAD_PITCHES,
} from '@/lib/daw/drum-steps';
import { DECAY_MAX, DECAY_MIN, padDecay, padFor, padGainDb, padPan, padTune, setPad } from '@/lib/daw/drum-pads';
import { STOCK_CATEGORIES, STOCK_SOUNDS, stockSound } from '@/lib/daw/stock-sounds';
import { EFFECT_GROUPS, effectIdOf, effectsNow, effectStockId, loadEffects, type SoundEffect } from '@/lib/daw/sounds/effects';
import { newId } from '@/lib/daw/project';
import { DRAG_TYPE } from './browser/rows';
import { cn } from '@/lib/utils';
import { useCompact } from './useCompact';
import { EditKeys, type UndoControl } from './EditKeys';

const CELL = 20; // px a step is wide
const CELL_TOUCH = 38; // px on a phone, wide enough for a fingertip
const GAP = 2; // px, matches gap-0.5
const LANE_H = 44; // velocity lane height in px

/** Stock sounds grouped for the pad pickers, in browser order. */
const SOUND_GROUPS = STOCK_CATEGORIES
  .map((c) => ({ label: c.label, sounds: STOCK_SOUNDS.filter((s) => s.category === c.id) }))
  .filter((g) => g.sounds.length);

/** The sound behind a pad id: a one-shot, or an effect once its list is here. */
function padSound(id: string, known: SoundEffect[] | null): { id: string; name: string } | undefined {
  const effect = effectIdOf(id);
  if (!effect) return stockSound(id);
  const e = known?.find((x) => x.id === effect);
  return e && { id, name: e.name };
}

function SoundOptions({ effects }: { effects?: SoundEffect[] | null }) {
  return (
    <>
      {SOUND_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.sounds.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </optgroup>
      ))}
      {effects && EFFECT_GROUPS.map((g) => {
        // Backgrounds are for the timeline; a pad wants something that ends.
        const list = effects.filter((e) => e.group === g.id && !e.loop);
        return list.length ? <optgroup key={g.id} label={`Effects: ${g.label.toLowerCase()}`}>{list.map((e) => <option key={e.id} value={effectStockId(e.id)}>{e.name}</option>)}</optgroup> : null;
      })}
    </>
  );
}

const ROW_KEY = 'h-9 shrink-0 rounded bg-white/10 px-2.5 text-zinc-100 disabled:opacity-35';

const resolutionLabel = (beats: number) => STEP_RESOLUTIONS.find((r) => Math.abs(r.beats - beats) < 1e-6)?.label || '1/16';

export function StepGrid({ project, track, clip, onEdit, onAudition, history }: {
  project: DAWProject;
  track: DAWTrack;
  clip: DAWClip;
  onEdit: (fn: (p: DAWProject) => DAWProject) => void;
  /** Play one hit of a row's note on this track. */
  onAudition?: (pitch: number, velocity?: number) => void;
  history?: UndoControl;
}) {
  const compact = useCompact();
  const cell = compact ? CELL_TOUCH : CELL;
  const [tools, setTools] = useState(false);
  const full = !compact || tools;
  const laneFrom = useRef<{ x: number; y: number } | null>(null);
  const pattern = clip.patternId ? project.drumPatterns?.[clip.patternId] : undefined;
  const [sel, setSel] = useState<{ row: number; step: number } | null>(null);
  const [row, setRow] = useState(0);
  const [paint, setPaint] = useState(1); // hits a click places: 1 is a plain hit, more is a roll
  const [drag, setDrag] = useState<Record<number, number> | null>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const [effects, setEffects] = useState(effectsNow);
  const [over, setOver] = useState<number | null>(null);
  const wantEffects = () => { if (!effects) void loadEffects().then(setEffects, () => undefined); };

  /** Write the pattern, and optionally the track's pads, as one edit. */
  const write = (next: DrumPattern, pads?: DAWTrack['drumPads']) => onEdit((p) => ({
    ...p,
    drumPatterns: { ...(p.drumPatterns || {}), [next.id]: next },
    tracks: p.tracks.map((t) => t.id !== track.id ? t : {
      ...t,
      ...(pads !== undefined ? { drumPads: pads } : {}),
      clips: t.clips.map((c) => c.id === clip.id ? { ...c, patternId: next.id } : c),
    }),
  }));
  const writePads = (pads: DAWTrack['drumPads']) => onEdit((p) => ({
    ...p,
    tracks: p.tracks.map((t) => t.id !== track.id ? t : { ...t, drumPads: pads }),
  }));

  if (!pattern) {
    return (
      <div className="flex h-full flex-col items-start gap-2 p-3 text-xs text-zinc-400">
        <p>Steps play instead of notes drawn on this clip. Make a pattern to start.</p>
        <button type="button" className="rounded bg-white/10 px-2 py-1 text-zinc-100" onClick={() => write(emptyPattern(newId('pat'), 16))}>Make 16-step pattern</button>
      </div>
    );
  }

  const current = resizePattern(pattern, pattern.steps);
  const rowIdx = Math.min(row, current.tracks.length - 1);
  const selRow = current.tracks[rowIdx];
  const selPitch = rowPitch(selRow, rowIdx);
  const selPad = padFor(track, selPitch);
  const picked = sel ? current.tracks[sel.row]?.steps[sel.step] : undefined;
  const swing = clampSwing(current.swing);
  const sampler = track.instrumentId === 'drums:sampler';
  const sliceCount = sampler ? track.slices?.length || 0 : 0;
  const usedPitches = new Set(current.tracks.map((r, i) => rowPitch(r, i)));
  const missingSlices = PAD_PITCHES.slice(0, sliceCount).filter((p) => !usedPitches.has(p)).length;
  /** Sampler rows read "Slice N" unless named, since the lane names don't fit chopped audio. */
  const labelFor = (r: DrumPattern['tracks'][number], i: number) => {
    if (r.name) return r.name;
    const n = PAD_PITCHES.indexOf(rowPitch(r, i));
    return sampler && n >= 0 && n < sliceCount ? `Slice ${n + 1}` : rowLabel(r, i);
  };
  const addSliceRows = () => {
    let next = current;
    PAD_PITCHES.slice(0, sliceCount).forEach((pitch, n) => {
      if (!next.tracks.some((r, i) => rowPitch(r, i) === pitch)) next = addRow(next, `Slice ${n + 1}`, pitch);
    });
    write(next);
  };

  const clearRow = (r: number) => ({ ...current, tracks: current.tracks.map((t, i) => (i === r || r < 0 ? { ...t, steps: t.steps.map((s) => ({ ...s, active: false })) } : t)) });
  const clearAll = () => { setSel(null); write(clearRow(-1)); };
  const removeAt = (ri: number) => { write(removeRow(current, ri)); setRow(Math.max(0, ri - 1)); setSel(null); };
  const soundSelect = (ri: number, label: string, className: string) => {
    const pad = padFor(track, rowPitch(current.tracks[ri], ri));
    return (
      <select aria-label={`Sound for ${label}`} value={pad?.sound || ''} onPointerDown={() => { setRow(ri); wantEffects(); }} onFocus={() => { setRow(ri); wantEffects(); }} onChange={(e) => pickSound(ri, e.target.value)} className={cn('shrink-0 rounded bg-black/40 text-zinc-300', className)}>
        <option value="">{sampler ? 'Slice' : 'Kit voice'}</option>
        {pad?.sound && !stockSound(pad.sound) && !(ri === rowIdx && effects) && <option value={pad.sound}>{pad.name || 'Effect'}</option>}
        <SoundOptions effects={ri === rowIdx ? effects : null} />
      </select>
    );
  };

  const clickStep = (r: number, i: number, step: DrumStep) => {
    setSel({ row: r, step: i });
    setRow(r);
    const turnOff = step.active && (step.ratchet || 1) === paint;
    write(patchStep(current, r, i, turnOff ? { active: false } : { active: true, ratchet: paint > 1 ? paint : undefined }));
  };

  const pickSound = (r: number, soundId: string) => {
    const pitch = rowPitch(current.tracks[r], r);
    const s = soundId ? padSound(soundId, effectsNow()) : undefined;
    const was = padFor(track, pitch);
    // Tune carries over either way. A sound can't ring longer than it is, so a longer length is dropped.
    const decay = s && was?.decay && was.decay > 1 ? undefined : was?.decay;
    const pads = setPad(track.drumPads, pitch, { sound: s?.id, name: s?.name, tune: was?.tune, decay });
    write(patchRow(current, r, { name: s?.name }), pads);
    onAudition?.(pitch, 110);
  };

  const addSoundRow = (soundId: string) => {
    const s = padSound(soundId, effectsNow());
    if (!s) return;
    const next = addRow(current, s.name);
    if (next.tracks.length === current.tracks.length) return;
    const at = next.tracks.length - 1;
    write(next, setPad(track.drumPads, rowPitch(next.tracks[at], at), { sound: s.id, name: s.name }));
    setRow(at);
  };

  /** A sound dragged from the library: onto a row it becomes that row's sound, below the rows it makes a new one. */
  const dropSound = (e: React.DragEvent, r: number | null) => {
    setOver(null);
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    let data: { type?: string; stockId?: string; effectId?: string };
    try { data = JSON.parse(raw) as typeof data; } catch { return; }
    const id = data.type === 'stock' ? data.stockId : data.type === 'effect' && data.effectId ? effectStockId(data.effectId) : undefined;
    if (!id) return;
    if (r === null) addSoundRow(id); else pickSound(r, id);
  };
  const allowDrop = (e: React.DragEvent, r: number) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    if (over !== r) setOver(r);
  };

  // Velocity lane: drag across the bars to draw velocities for the selected row; written on release.
  const velAt = (clientY: number) => {
    const rect = laneRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return 100;
    return Math.max(1, Math.min(127, Math.round(((rect.bottom - clientY) / rect.height) * 127)));
  };
  const stepAt = (clientX: number) => {
    const rect = laneRef.current?.getBoundingClientRect();
    if (!rect) return -1;
    return Math.floor((clientX - rect.left) / (cell + GAP));
  };
  const onLaneDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const i = stepAt(e.clientX);
    if (i < 0 || i >= current.steps) return;
    // A finger has to move up or down first: sideways is a scroll.
    laneFrom.current = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY } : null;
    setDrag(laneFrom.current ? {} : { [i]: velAt(e.clientY) });
  };
  const onLaneMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const from = laneFrom.current;
    if (from && !Object.keys(drag).length && (Math.abs(e.clientY - from.y) < 6 || Math.abs(e.clientY - from.y) <= Math.abs(e.clientX - from.x))) return;
    const i = stepAt(e.clientX);
    if (i < 0 || i >= current.steps) return;
    setDrag({ ...drag, [i]: velAt(e.clientY) });
  };
  const onLaneUp = () => {
    if (!drag) return;
    let next = current;
    for (const [k, v] of Object.entries(drag)) next = patchStep(next, rowIdx, Number(k), { velocity: v });
    setDrag(null);
    if (next !== current) write(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-2" data-testid="studio-step-grid">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
        <EditKeys history={history} canClear={current.tracks.some((r) => r.steps.some((s) => s.active))} onClear={clearAll} tools={tools} onTools={compact ? () => setTools((v) => !v) : undefined} />
        {full && <>
        <label>Steps
          <select aria-label="Step count" className="ml-1 rounded bg-black/40 px-1 py-0.5 text-zinc-100" value={current.steps} onChange={(e) => write(resizePattern(current, Number(e.target.value)))}>
            {STEP_COUNTS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>Grid
          <select aria-label="Step size" className="ml-1 rounded bg-black/40 px-1 py-0.5 text-zinc-100" value={resolutionLabel(current.resolution)} onChange={(e) => {
            const r = STEP_RESOLUTIONS.find((x) => x.label === e.target.value);
            if (r) write({ ...current, resolution: r.beats });
          }}>
            {STEP_RESOLUTIONS.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">Swing
          <input aria-label="Pattern swing" type="range" min={0} max={100} value={swing} onChange={(e) => write({ ...current, swing: clampSwing(Number(e.target.value)) })} />
          <span className="w-8 tabular-nums text-zinc-300">{swing}%</span>
        </label>
        <span className="flex items-center gap-0.5" role="group" aria-label="Click places">
          {RATCHETS.map((n) => (
            <button key={n} type="button" aria-pressed={paint === n} onClick={() => setPaint(n)} title={n === 1 ? 'A click places one hit' : `A click places a ${n}-hit roll`} className={cn('rounded px-1.5 py-0.5', paint === n ? 'bg-violet-500/40 text-white' : 'bg-white/5 text-zinc-400 hover:text-zinc-200')}>
              {n === 1 ? 'Hit' : `Roll ×${n}`}
            </button>
          ))}
        </span>
        <button type="button" className="rounded bg-white/10 px-2 py-0.5 text-zinc-200" onClick={() => onEdit((p) => ({
          ...p,
          tracks: p.tracks.map((t) => t.id !== track.id ? t : { ...t, clips: t.clips.map((c) => c.id === clip.id ? { ...c, patternId: undefined } : c) }),
        }))}>Use drawn notes</button>
        </>}
      </div>

      {/* In a short panel the rows keep their height and the whole panel scrolls, so the controls below never cover them. */}
      <div className="min-h-[7.5rem] flex-1 shrink-0 overflow-auto max-sm:min-h-[13rem]">
        {current.tracks.map((r, ri) => {
          const pitch = rowPitch(r, ri);
          const pad = padFor(track, pitch);
          const label = pad?.name || labelFor(r, ri);
          return (
            <div
              key={`${pitch}-${ri}`}
              onDragOver={(e) => allowDrop(e, ri)}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => dropSound(e, ri)}
              className={cn('mb-1 flex items-center gap-1', ri === rowIdx && 'rounded bg-white/[0.03]', over === ri && 'rounded ring-1 ring-violet-400')}
              data-testid="studio-step-row"
            >
              {!compact && <button type="button" aria-label={r.mute ? `Unmute ${label}` : `Mute ${label}`} aria-pressed={!!r.mute} onClick={() => write(patchRow(current, ri, { mute: !r.mute }))} className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-zinc-200">
                {r.mute ? <VolumeX className="h-3 w-3 text-rose-300" /> : <Volume2 className="h-3 w-3" />}
              </button>}
              <button type="button" onClick={() => { setRow(ri); onAudition?.(pitch, 110); }} title="Select this row and hear it" className={cn('shrink-0 truncate text-left', compact ? 'sticky left-0 z-10 h-[38px] w-20 rounded-r bg-[var(--bo-console)] pr-1 text-xs' : 'w-24 text-[10px]', ri === rowIdx ? 'text-zinc-100' : 'text-zinc-500', r.mute && 'line-through')}>
                {label}
              </button>
              {!compact && soundSelect(ri, label, 'w-20 px-0.5 py-0.5 text-[10px]')}
              <div className="flex gap-0.5">
                {r.steps.map((step, i) => {
                  const hits = step.active ? step.ratchet || 1 : 0;
                  const vel = drag && ri === rowIdx && drag[i] !== undefined ? drag[i] : step.velocity || 100;
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-label={`${label} step ${i + 1}${step.active ? `, on${hits > 1 ? `, roll of ${hits}` : ''}` : ', off'}`}
                      aria-pressed={step.active}
                      onClick={() => clickStep(ri, i, step)}
                      style={{ width: cell, height: cell, ...(step.active ? { opacity: 0.35 + 0.65 * (vel / 127) } : {}) }}
                      className={cn('relative shrink-0 rounded-sm', step.active ? 'bg-violet-400' : i % 4 === 0 ? 'bg-white/15' : 'bg-white/5', sel?.row === ri && sel.step === i && 'ring-1 ring-white')}
                    >
                      {hits > 1 && (
                        <span className="absolute inset-x-0.5 bottom-0.5 flex gap-px" aria-hidden>
                          {Array.from({ length: hits }, (_, k) => <span key={k} className="h-1 flex-1 rounded-[1px] bg-black/50" />)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {!compact && <button type="button" aria-label={`Remove ${label} row`} disabled={current.tracks.length <= 1} onClick={() => removeAt(ri)} className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-zinc-600 hover:text-rose-300 disabled:opacity-30">
                <X className="h-3 w-3" />
              </button>}
            </div>
          );
        })}
        {missingSlices > 0 && (
          <button type="button" onClick={addSliceRows} className="mt-1 mr-2 rounded bg-violet-500/20 px-2 py-0.5 text-[10px] text-violet-100">
            Add rows for {missingSlices} more slice{missingSlices === 1 ? '' : 's'}
          </button>
        )}
        <label className={cn('mt-1 flex w-fit items-center gap-1 rounded pr-2 text-[10px] text-zinc-400', over === -1 && 'ring-1 ring-violet-400')} onDragOver={(e) => allowDrop(e, -1)} onDragLeave={() => setOver(null)} onDrop={(e) => dropSound(e, null)}>
          <Plus className="h-3 w-3" />
          <select aria-label="Add a row" value="" onPointerDown={wantEffects} onFocus={wantEffects} onChange={(e) => { if (e.target.value) addSoundRow(e.target.value); }} className="rounded bg-black/40 px-1 py-0.5 text-zinc-300">
            <option value="">Add a row with a sound…</option>
            <SoundOptions effects={effects} />
          </select>
          {!compact && 'or drag one here from the library'}
        </label>
      </div>

      {selRow && compact && (
        <div className="flex flex-shrink-0 items-center gap-1.5 overflow-x-auto border-t border-white/5 pt-2 text-xs text-zinc-300" data-testid="studio-row-keys">
          <span className="max-w-24 shrink-0 truncate text-zinc-100">{selPad?.name || labelFor(selRow, rowIdx)}</span>
          {soundSelect(rowIdx, selPad?.name || labelFor(selRow, rowIdx), 'h-9 w-28 px-1')}
          <button type="button" className={ROW_KEY} aria-pressed={!!selRow.mute} onClick={() => write(patchRow(current, rowIdx, { mute: !selRow.mute }))}>{selRow.mute ? 'Unmute' : 'Mute'}</button>
          <button type="button" className={ROW_KEY} disabled={!selRow.steps.some((s) => s.active)} onClick={() => { setSel(null); write(clearRow(rowIdx)); }}>Clear row</button>
          <button type="button" className={cn(ROW_KEY, 'text-rose-200')} disabled={current.tracks.length <= 1} onClick={() => removeAt(rowIdx)}>Remove row</button>
        </div>
      )}

      {selRow && full && (
        <div className="flex flex-col gap-1 border-t border-white/5 pt-2 text-[10px] text-zinc-400">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-zinc-200">{selPad?.name || labelFor(selRow, rowIdx)}</span>
            <label className="flex items-center gap-1">Tune
              <input aria-label="Pad tune" type="range" min={-24} max={24} value={padTune(selPad)} onChange={(e) => writePads(setPad(track.drumPads, selPitch, { tune: Number(e.target.value) || undefined }))} />
              <span className="w-10 tabular-nums">{padTune(selPad) > 0 ? '+' : ''}{padTune(selPad)} st</span>
            </label>
            <label className="flex items-center gap-1" title={selPad?.sound ? 'A sound can only get shorter than it is' : 'How long the pad rings'}>Length
              <input aria-label="Pad length" type="range" min={Math.log2(DECAY_MIN)} max={Math.log2(selPad?.sound ? 1 : DECAY_MAX)} step={0.05} value={Math.min(Math.log2(padDecay(selPad)), selPad?.sound ? 0 : Math.log2(DECAY_MAX))} onChange={(e) => { const d = Math.round(2 ** Number(e.target.value) * 100) / 100; writePads(setPad(track.drumPads, selPitch, { decay: d === 1 ? undefined : d })); }} />
              <span className="w-10 tabular-nums" data-testid="studio-pad-length">{padDecay(selPad).toFixed(2)}×</span>
            </label>
            <label className="flex items-center gap-1">Level
              <input aria-label="Pad level" type="range" min={-24} max={6} step={0.5} value={padGainDb(selPad)} onChange={(e) => writePads(setPad(track.drumPads, selPitch, { gain: Number(e.target.value) || undefined }))} />
              <span className="w-12 tabular-nums">{padGainDb(selPad).toFixed(1)} dB</span>
            </label>
            <label className="flex items-center gap-1">Pan
              <input aria-label="Pad pan" type="range" min={-100} max={100} value={Math.round(padPan(selPad) * 100)} onChange={(e) => writePads(setPad(track.drumPads, selPitch, { pan: Number(e.target.value) / 100 || undefined }))} />
              <span className="w-8 tabular-nums">{Math.round(padPan(selPad) * 100)}</span>
            </label>
          </div>
          <div className="flex items-end gap-1">
            <span className={cn('shrink-0 pb-1', compact ? 'w-20' : 'w-[13.5rem]')}>Velocity (drag to draw)</span>
            <div
              ref={laneRef}
              role="group"
              aria-label="Velocity lane"
              onPointerDown={onLaneDown}
              onPointerMove={onLaneMove}
              onPointerUp={onLaneUp}
              onPointerCancel={() => setDrag(null)}
              className="flex cursor-crosshair touch-pan-x items-end gap-0.5 rounded bg-black/30"
              style={{ height: LANE_H }}
              data-testid="studio-velocity-lane"
            >
              {selRow.steps.map((st, i) => {
                const v = drag && drag[i] !== undefined ? drag[i] : st.velocity || 100;
                return <span key={i} className={cn('shrink-0 rounded-t-sm', st.active ? 'bg-violet-400/80' : 'bg-white/10')} style={{ width: cell, height: `${Math.max(2, (v / 127) * LANE_H)}px` }} />;
              })}
            </div>
          </div>
        </div>
      )}

      {picked && sel && full && (
        <div className="flex flex-wrap items-center gap-3 border-t border-white/5 pt-2 text-[10px] text-zinc-400">
          <span className="text-zinc-300">Step {sel.step + 1}</span>
          <label className="flex items-center gap-1">Velocity
            <input aria-label="Step velocity" type="range" min={1} max={127} value={picked.velocity || 100} onChange={(e) => write(patchStep(current, sel.row, sel.step, { velocity: Number(e.target.value) }))} />
          </label>
          <label className="flex items-center gap-1">Probability
            <input aria-label="Step probability" type="range" min={0} max={100} value={Math.round((picked.probability ?? 1) * 100)} onChange={(e) => write(patchStep(current, sel.row, sel.step, { probability: Number(e.target.value) / 100 }))} />
            <span>{Math.round((picked.probability ?? 1) * 100)}%</span>
          </label>
          <label className="flex items-center gap-1">Roll
            <select aria-label="Step roll" value={picked.ratchet || 1} onChange={(e) => { const n = Number(e.target.value); write(patchStep(current, sel.row, sel.step, { active: true, ratchet: n > 1 ? n : undefined })); }} className="rounded bg-black/40 px-1 py-0.5 text-zinc-200">
              {RATCHETS.map((n) => <option key={n} value={n}>{n === 1 ? 'Off' : `×${n}`}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1"><input aria-label="Flam" type="checkbox" checked={!!picked.flam} onChange={(e) => write(patchStep(current, sel.row, sel.step, { flam: e.target.checked }))} />Flam</label>
        </div>
      )}
    </div>
  );
}
