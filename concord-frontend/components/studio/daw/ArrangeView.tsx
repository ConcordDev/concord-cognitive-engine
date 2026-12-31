'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Pencil, Plus, Mic, Piano, Drum, Volume2, Headphones, Layers, Spline, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DAWProject, DAWTrack, DAWClip } from '@/lib/daw/types';
import type { NewTrackKind } from '@/lib/daw/project';
import { trackKind } from '@/lib/daw/project';
import { beatsPerBar, bpmAt, clampTempo, projectTempoPoints, TEMPO_MAX, TEMPO_MIN, type TempoPoint } from '@/lib/daw/tempo-map';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { useBeatFrame } from './engine-hooks';
import { useCompact } from './useCompact';
import { MidiThumb, WaveThumb } from './ClipShapes';
import { TakesLanes } from './TakesLanes';
import { AutomationLaneRow } from './AutomationLaneRow';
import { clipDropAction } from './ops';
import { meterZone } from '../booth/tokens';

export const HEADER_W = 208;
export const RULER_H = 26;
export const TRACK_H = 64;
export const TEMPO_H = 52;
/** On a phone the headers give the timeline more than half the screen. */
export const HEADER_W_COMPACT = 160;
export const TRACK_H_COMPACT = 72;

export interface ArrangeViewProps {
  project: DAWProject;
  beatWidth: number;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  recordingTrackIds: string[];
  onSelectTrack: (id: string) => void;
  onSelectClip: (id: string | null) => void;
  onAddTrack: (kind: NewTrackKind) => void;
  onCreateClip: (trackId: string, startBeat: number) => void;
  onMoveClip: (clipId: string, trackId: string, startBeat: number) => void;
  onResizeClip: (clipId: string, lengthBeats: number) => void;
  onPatchClip: (clipId: string, patch: Partial<DAWClip>) => void;
  onSeek: (beat: number) => void;
  onSetLoop: (start: number, end: number) => void;
  onTrackChange: (id: string, patch: Partial<DAWTrack>, coalesceKey?: string) => void;
  onDropFiles: (trackId: string | null, beat: number, files: File[]) => void;
  onDropItem: (trackId: string | null, beat: number, payload: string) => void;
  onZoom: (beatWidth: number) => void;
  onTempo: (points: TempoPoint[]) => void;
  audition: { trackId: string; takeId: string } | null;
  onAuditionTake: (trackId: string, takeId: string) => void;
  onSwipeTake: (trackId: string, takeId: string, startBeat: number, endBeat: number) => void;
  onRenameTake: (trackId: string, takeId: string, name: string) => void;
  onDeleteTake: (trackId: string, takeId: string) => void;
  onStarTake: (trackId: string, takeId: string) => void;
  onCycleTake: (trackId: string, beat: number, dir: 1 | -1) => void;
  onFlattenComp: (trackId: string) => void;
  onDuplicateClip?: (clipId: string) => void;
  onDeleteClip?: (clipId: string) => void;
  /** On a phone, open the picked clip or its track's devices full screen. */
  onOpen?: (tab: 'editor' | 'devices') => void;
}

/** How long a finger rests on a clip before it lifts, and how far it may wander first. */
export const HOLD_MS = 280;
const HOLD_SLOP = 8;

const snapTo = (b: number, grid: number) => Math.round(b / grid) * grid;

/** What a lane says it takes, shown as its tooltip. */
export function laneHint(type: DAWTrack['type'], hasClips: boolean): string {
  if (type === 'audio') return 'Arm and record, or drop audio files here';
  if (type !== 'midi') return 'Return and bus tracks process audio from sends. They hold no clips.';
  return hasClips ? 'Double-click to add a MIDI clip at that bar' : 'Double-click to add a MIDI clip. The first clip on a track starts at bar 1.';
}

function TrackIcon({ t }: { t: DAWTrack }) {
  const k = trackKind(t);
  const I = k === 'audio' ? Mic : k === 'drums' ? Drum : Piano;
  return <I className="h-3.5 w-3.5 flex-shrink-0 text-zinc-500" />;
}

const TrackMeter = memo(function TrackMeter({ trackId }: { trackId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useBeatFrame(() => {
    const db = getStudioEngine().trackPeakDb(trackId);
    const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
    if (ref.current) {
      ref.current.style.height = `${pct}%`;
      ref.current.dataset.zone = meterZone(db);
    }
  });
  return <div className="relative h-10 w-1.5 overflow-hidden rounded-sm bg-black/50"><div ref={ref} className="bo-meter-fill absolute bottom-0 w-full" /></div>;
});

function TrackHeader({ t, height, compact, selected, recording, takesOpen, onToggleTakes, autoOpen, onToggleAuto, onSelect, onChange }: { t: DAWTrack; height: number; compact: boolean; selected: boolean; recording: boolean; takesOpen: boolean; onToggleTakes: () => void; autoOpen: boolean; onToggleAuto: () => void; onSelect: () => void; onChange: (patch: Partial<DAWTrack>, key?: string) => void }) {
  const [editing, setEditing] = useState(false);
  const key = compact ? 'h-7 w-[26px] flex-shrink-0' : 'h-5 w-5 flex-shrink-0';
  const word = compact ? 'flex h-7 w-[26px] flex-shrink-0 items-center justify-center rounded' : 'h-5 flex-shrink-0 rounded px-1 text-[10px]';
  return (
    <div
      className={cn('bo-tight flex items-stretch border-b border-white/5', selected ? 'bg-white/[0.07]' : 'bg-[var(--bo-panel)] hover:bg-white/[0.04]')}
      style={{ height }}
      data-testid="studio-track-header"
    >
      <div className="w-1" style={{ background: t.color }} />
      <div className={cn('flex min-w-0 flex-1 flex-col justify-center gap-1', compact ? 'px-1' : 'px-2')}>
        <div className="flex items-center gap-1.5">
          <TrackIcon t={t} />
          {editing ? (
            <input
              autoFocus
              defaultValue={t.name}
              onBlur={(e) => { onChange({ name: e.target.value.trim() || t.name }); setEditing(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(false); e.stopPropagation(); }}
              className="min-w-0 flex-1 rounded bg-black/40 px-1 text-xs text-white outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={onSelect}
              onDoubleClick={() => setEditing(true)}
              onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); setEditing(true); } }}
              aria-pressed={selected}
              aria-label={`Select ${t.name}`}
              title="Select (double-click or F2 to rename)"
              className="bo-scribble min-w-0 truncate px-1.5 text-left text-sm leading-5"
              data-testid="studio-track-name"
            >
              {t.name}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={(e) => { e.stopPropagation(); onChange({ mute: !t.mute }); }} className={cn(key, 'rounded text-[10px] font-bold', t.mute ? 'bg-amber-500 text-black' : 'bg-white/5 text-zinc-400')} title="Mute" aria-label={`${t.name} mute`}>M</button>
          <button onClick={(e) => { e.stopPropagation(); onChange({ solo: !t.solo }); }} className={cn(key, 'rounded text-[10px] font-bold', t.solo ? 'bg-sky-400 text-black' : 'bg-white/5 text-zinc-400')} title="Solo" aria-label={`${t.name} solo`}>S</button>
          {t.type === 'audio' && (
            <button onClick={(e) => { e.stopPropagation(); onChange({ armed: !t.armed }); }} className={cn('flex items-center justify-center rounded', key, t.armed ? 'bg-red-500 text-white' : 'bg-white/5 text-red-400', recording && 'animate-pulse')} title="Arm for recording" aria-label={`${t.name} arm for recording`} data-testid="studio-arm">
              <span className="h-2 w-2 rounded-full bg-current" />
            </button>
          )}
          {t.type === 'audio' && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onToggleTakes(); }} className={cn(word, takesOpen ? 'bg-white/20 text-white' : 'bg-white/5 text-zinc-400')} aria-pressed={takesOpen} aria-label={`${t.name} takes`} title="Show take lanes">
              {compact ? <Layers className="h-3 w-3" aria-hidden /> : 'Takes'}
            </button>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggleAuto(); }}
            className={cn(word, autoOpen ? 'bg-white/20 text-white' : 'bg-white/5 text-zinc-400', !autoOpen && t.automationLanes?.some((l) => l.points?.length) && 'text-violet-300')}
            aria-pressed={autoOpen}
            aria-label={`${t.name} automation`}
            title="Show automation: volume, pan, sends and device knobs"
            data-testid="studio-automation-toggle"
          >
            {compact ? <Spline className="h-3 w-3" aria-hidden /> : 'Auto'}
          </button>
          {!compact && <input
            type="range" min={-60} max={6} step={0.5}
            value={Number.isFinite(t.volume) ? Math.max(-60, t.volume) : -60}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => { const v = Number(e.target.value); onChange({ volume: v <= -60 ? -Infinity : v }, `vol-${t.id}`); }}
            className="ml-1 h-1 w-16 min-w-0 accent-zinc-300"
            title={`Volume ${Number.isFinite(t.volume) ? t.volume.toFixed(1) : '-∞'} dB`}
          />}
        </div>
      </div>
      <div className={cn('flex items-center', compact ? 'pr-1' : 'pr-2')}><TrackMeter trackId={t.id} /></div>
    </div>
  );
}

interface DragState {
  clipId: string;
  mode: 'move' | 'resize' | 'trim' | 'slip';
  startX: number;
  startY: number;
  origStart: number;
  origLen: number;
  origOffset: number;
  origTrackIndex: number;
  beat: number;
  len: number;
  offset: number;
  trackIndex: number;
  /** Vertical offset of the target lane from the clip's own lane, in px. */
  dy: number;
  clip: Pick<DAWClip, 'type' | 'audioBufferId' | 'trackId'>;
}

const CLIP_KEY = 'flex h-9 flex-shrink-0 items-center gap-1 rounded bg-white/10 px-2.5';

const DROP_HINT: Record<'sample' | 'none-audio' | 'none-midi', string> = {
  sample: 'Load into this sampler',
  'none-audio': 'Audio clips go on audio tracks or into a sampler',
  'none-midi': 'MIDI clips go on instrument and drum tracks',
};

/**
 * Where the arrange view should scroll so the playhead at lane x stays in view,
 * or null to leave it. The track headers cover the first HEADER_W pixels, so
 * only clientWidth - HEADER_W of lane is visible from scrollLeft.
 */
export function followScrollLeft(x: number, scrollLeft: number, clientWidth: number, headerW = HEADER_W): number | null {
  const view = Math.max(0, clientWidth - headerW);
  if (view <= 0) return null;
  const lead = Math.min(80, view / 4);
  const right = Math.max(lead + 1, view - Math.min(40, view / 8));
  if (x < scrollLeft || x - scrollLeft > right) return Math.max(0, x - lead);
  return null;
}

export function ArrangeView(p: ArrangeViewProps) {
  const { project, beatWidth: bw } = p;
  const compact = useCompact();
  const headerW = compact ? HEADER_W_COMPACT : HEADER_W;
  const trackH = compact ? TRACK_H_COMPACT : TRACK_H;
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  // Fingers scroll. A tap picks a clip, and holding the picked one lifts it.
  const touch = useRef(false);
  const lifted = useRef(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const letGo = useCallback(() => { if (hold.current) clearTimeout(hold.current); hold.current = null; }, []);
  useEffect(() => letGo, [letGo]);
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    // While a clip is lifted the page under it stays still. Only a listener that isn't passive may say so.
    const still = (e: TouchEvent) => { if (lifted.current && e.cancelable) e.preventDefault(); };
    sc.addEventListener('touchmove', still, { passive: false });
    return () => sc.removeEventListener('touchmove', still);
  }, []);
  const laneRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [takesOpen, setTakesOpen] = useState<Record<string, boolean>>({});
  /** Open automation lane per track: the parameter path it shows. */
  const [autoLane, setAutoLane] = useState<Record<string, string | undefined>>({});
  const bpb = beatsPerBar(project.timeSignature);
  const [grid, setGrid] = useState(0.25);
  const tracks = project.tracks.filter((t) => t.type !== 'master');
  const pickedClip = tracks.flatMap((t) => t.clips).find((c) => c.id === p.selectedClipId && c.slot === undefined);
  const pickedTrack = tracks.find((t) => t.id === p.selectedTrackId && t.type === 'midi');
  const dropAction = drag?.mode === 'move' ? clipDropAction(tracks[drag.trackIndex], drag.clip) : 'move';
  const endBeat = Math.max(project.arrangement.lengthBars * bpb, ...tracks.flatMap((t) => t.clips.filter((c) => c.slot === undefined).map((c) => c.startBeat + c.lengthBeats + bpb * 4)));
  const width = endBeat * bw;

  const lastBeatRef = useRef<number | null>(null);
  useBeatFrame((beat) => {
    const el = playheadRef.current;
    if (!el) return;
    const x = Math.max(0, beat) * bw;
    el.style.transform = `translateX(${x}px)`;
    const sc = scrollRef.current;
    if (!sc) return;
    // Follow while playing, and also when the playhead jumps while stopped
    // (Stop returning to the start, a seek), so it never ends up hidden.
    const moved = lastBeatRef.current !== null && Math.abs(beat - lastBeatRef.current) > 1e-6;
    lastBeatRef.current = beat;
    if (getStudioEngine().isPlaying || moved) {
      const next = followScrollLeft(x, sc.scrollLeft, sc.clientWidth, headerW);
      if (next !== null) sc.scrollLeft = next;
    }
    // Never draw the playhead over the track headers.
    el.style.visibility = x < sc.scrollLeft - 0.5 ? 'hidden' : '';
  });

  // Open every project at bar 1, right after the track headers.
  useEffect(() => {
    const sc = scrollRef.current;
    if (sc) sc.scrollLeft = 0;
    lastBeatRef.current = null;
  }, [project.id]);

  const beatFromClientX = useCallback((clientX: number) => {
    const sc = scrollRef.current;
    if (!sc) return 0;
    const rect = sc.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left - headerW + sc.scrollLeft) / bw);
  }, [bw, headerW]);

  // Drag (move / resize) — preview locally, commit once on release (one undo step).
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const dxBeats = (e.clientX - drag.startX) / bw;
      const step = e.altKey && drag.mode !== 'slip' ? 1 / 64 : grid;
      const spb = 60 / (project.bpm || 120);
      const dx = snapTo(dxBeats, step);
      if (drag.mode === 'move') {
        const beat = Math.max(0, drag.origStart + dx);
        // Lanes differ in height when takes are open, so find the lane under the pointer.
        const lanes = laneRefs.current;
        let ti = -1;
        for (let i = 0; i < tracks.length; i++) {
          const r = lanes[i]?.getBoundingClientRect();
          if (r && r.height > 0 && e.clientY >= r.top && e.clientY < r.bottom) { ti = i; break; }
        }
        if (ti < 0) ti = Math.max(0, Math.min(tracks.length - 1, drag.origTrackIndex + Math.round((e.clientY - drag.startY) / trackH)));
        const top = (i: number) => lanes[i]?.getBoundingClientRect().top;
        const a = top(drag.origTrackIndex), b = top(ti);
        const dy = a !== undefined && b !== undefined && (a !== 0 || b !== 0) ? b - a : (ti - drag.origTrackIndex) * trackH;
        setDrag((d) => (d ? { ...d, beat, trackIndex: ti, dy } : d));
      } else if (drag.mode === 'trim') {
        const beat = Math.max(0, Math.min(drag.origStart + drag.origLen - 0.25, drag.origStart + dx));
        const delta = beat - drag.origStart;
        setDrag((d) => (d ? { ...d, beat, len: drag.origLen - delta, offset: Math.max(0, drag.origOffset + delta * spb) } : d));
      } else if (drag.mode === 'slip') {
        setDrag((d) => (d ? { ...d, offset: Math.max(0, drag.origOffset + dx * spb) } : d));
      } else {
        const len = Math.max(0.25, drag.origLen + dx);
        setDrag((d) => (d ? { ...d, len } : d));
      }
    };
    const onCancel = () => { lifted.current = false; setDrag(null); };
    const onUp = () => {
      const d = drag;
      lifted.current = false;
      setDrag(null);
      if (d.mode === 'move' && (d.beat !== d.origStart || d.trackIndex !== d.origTrackIndex)) p.onMoveClip(d.clipId, tracks[d.trackIndex].id, d.beat);
      if (d.mode === 'resize' && d.len !== d.origLen) p.onResizeClip(d.clipId, d.len);
      if (d.mode === 'trim' && d.beat !== d.origStart) p.onPatchClip(d.clipId, { startBeat: d.beat, lengthBeats: d.len, offset: d.offset });
      if (d.mode === 'slip' && d.offset !== d.origOffset) p.onPatchClip(d.clipId, { offset: d.offset });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onCancel, { once: true });
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onCancel); };
  }, [drag, bw, grid, tracks, trackH, project.bpm, p]);

  const startDrag = (e: React.PointerEvent, clip: DAWClip, trackIndex: number, mode: 'move' | 'resize' | 'trim' | 'slip') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    touch.current = e.pointerType === 'touch';
    if (touch.current && mode === 'move') {
      letGo();
      if (p.selectedClipId !== clip.id) return;
      const from = { x: e.clientX, y: e.clientY };
      const wander = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > HOLD_SLOP) stop(); };
      const stop = () => { letGo(); window.removeEventListener('pointermove', wander); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
      window.addEventListener('pointermove', wander);
      window.addEventListener('pointerup', stop);
      window.addEventListener('pointercancel', stop);
      hold.current = setTimeout(() => { stop(); lifted.current = true; navigator.vibrate?.(12); beginDrag(from.x, from.y, clip, trackIndex, 'move'); }, HOLD_MS);
      return;
    }
    p.onSelectClip(clip.id);
    p.onSelectTrack(clip.trackId);
    beginDrag(e.clientX, e.clientY, clip, trackIndex, mode === 'move' && e.altKey ? 'slip' : mode);
  };
  const tapClip = (clip: DAWClip) => {
    if (!touch.current) return;
    p.onSelectClip(clip.id);
    p.onSelectTrack(clip.trackId);
  };
  const beginDrag = (startX: number, startY: number, clip: DAWClip, trackIndex: number, mode: DragState['mode']) => {
    setDrag({
      clipId: clip.id, mode, startX, startY,
      origStart: clip.startBeat, origLen: clip.lengthBeats, origOffset: clip.offset || 0, origTrackIndex: trackIndex,
      beat: clip.startBeat, len: clip.lengthBeats, offset: clip.offset || 0, trackIndex, dy: 0,
      clip: { type: clip.type, audioBufferId: clip.audioBufferId, trackId: clip.trackId },
    });
  };

  // Ruler: click to seek, shift-drag to set the loop.
  const [loopDrag, setLoopDrag] = useState<{ from: number; to: number } | null>(null);
  const onRulerDown = (e: React.PointerEvent) => {
    const b = snapTo(beatFromClientX(e.clientX), 1);
    if (e.shiftKey) {
      setLoopDrag({ from: b, to: b });
      const move = (ev: PointerEvent) => setLoopDrag({ from: b, to: snapTo(beatFromClientX(ev.clientX), 1) });
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        const to = snapTo(beatFromClientX(ev.clientX), 1);
        setLoopDrag(null);
        if (Math.abs(to - b) >= 1) p.onSetLoop(Math.min(b, to), Math.max(b, to));
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up, { once: true });
      return;
    }
    p.onSeek(snapTo(beatFromClientX(e.clientX), 0.25));
  };

  const onLaneDrop = (e: React.DragEvent, trackId: string | null) => {
    e.preventDefault();
    const beat = snapTo(beatFromClientX(e.clientX), 1);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length) { p.onDropFiles(trackId, beat, files); return; }
    const payload = e.dataTransfer.getData('application/x-concord-music');
    if (payload) p.onDropItem(trackId, beat, payload);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    p.onZoom(Math.max(6, Math.min(120, bw * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
  };

  const loop = project.transport;
  const bars = Math.ceil(endBeat / bpb);

  return (
    <div
      ref={scrollRef}
      className="relative h-full overflow-auto bg-[var(--bo-room)]"
      // The track headers and ruler stay pinned over the lanes, so anything the
      // browser scrolls into view (a focused clip, a lane, find-in-page) must
      // land beside them, not under them. Without this, revealing a lane parks
      // bar 1 under the headers and the view opens around bar 3.
      style={{ scrollPaddingLeft: headerW, scrollPaddingTop: RULER_H }}
      onWheel={onWheel}
      data-testid="studio-arrange"
    >
      <div style={{ width: width + headerW, minHeight: '100%' }} className="relative">
        {/* Ruler */}
        <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
          <div className="bo-tight sticky left-0 z-30 flex items-center gap-1 border-b border-r border-white/5 bg-[var(--bo-console)] px-2 text-[10px] text-zinc-500" style={{ width: headerW }}>
            <select aria-label="Snap" value={grid} onChange={(e) => setGrid(Number(e.target.value))} className="rounded bg-white/5 px-1 py-0.5 text-[10px] text-zinc-300" title="Alt-drag a clip to slip the audio. Shift-drag the ruler to loop.">
              <option value={bpb}>Bar</option>
              <option value={1}>Beat</option>
              <option value={0.5}>1/8</option>
              <option value={0.25}>1/16</option>
            </select>
          </div>
          <div className="relative cursor-pointer border-b border-white/5 bg-[var(--bo-console)]" style={{ width }} onPointerDown={(e) => { touch.current = e.pointerType === 'touch'; if (!touch.current) onRulerDown(e); }} onClick={(e) => { if (touch.current) p.onSeek(snapTo(beatFromClientX(e.clientX), 0.25)); }}>
            {Array.from({ length: bars }, (_, i) => (
              <div key={i} className="absolute top-0 h-full border-l border-white/10 pl-1 text-[10px] leading-[26px] text-zinc-500" style={{ left: i * bpb * bw }}>{i + 1}</div>
            ))}
            {loop.loopEnabled && loop.loopEnd > loop.loopStart && (
              <div className="absolute top-0 h-1.5 rounded-b bg-sky-400/70" style={{ left: loop.loopStart * bw, width: (loop.loopEnd - loop.loopStart) * bw }} />
            )}
            {loopDrag && <div className="absolute top-0 h-full bg-sky-400/20" style={{ left: Math.min(loopDrag.from, loopDrag.to) * bw, width: Math.abs(loopDrag.to - loopDrag.from) * bw }} />}
          </div>
        </div>

        {/* A phone keeps the room for clips; the tempo itself is up in the transport. */}
        {(!compact || projectTempoPoints(project).length > 1) && <TempoLane headerWidth={headerW} project={project} beatWidth={bw} beatsPerBar={bpb} endBeat={endBeat} beatFromClientX={beatFromClientX} onTempo={p.onTempo} />}

        {/* Tracks */}
        {tracks.map((t, ti) => (
          <div key={t.id}>
          <div className="flex">
            <div className="sticky left-0 z-10 border-r border-white/5 bg-[var(--bo-panel)]" style={{ width: headerW }} data-testid="studio-track-header-cell">
              <TrackHeader
                t={t}
                height={trackH}
                compact={compact}
                selected={p.selectedTrackId === t.id}
                recording={p.recordingTrackIds.includes(t.id)}
                takesOpen={!!takesOpen[t.id]}
                onToggleTakes={() => setTakesOpen((s) => ({ ...s, [t.id]: !s[t.id] }))}
                autoOpen={!!autoLane[t.id]}
                onToggleAuto={() => setAutoLane((s) => ({ ...s, [t.id]: s[t.id] ? undefined : (t.automationLanes?.find((l) => l.points?.length)?.parameterPath || 'volume') }))}
                onSelect={() => p.onSelectTrack(t.id)}
                onChange={(patch, key) => p.onTrackChange(t.id, patch, key)}
              />
            </div>
            <div
              ref={(el) => { laneRefs.current[ti] = el; }}
              data-testid="studio-lane"
              className={cn('relative border-b border-white/5', p.selectedTrackId === t.id ? 'bg-white/[0.02]' : '')}
              style={{ width, height: trackH, backgroundImage: `repeating-linear-gradient(90deg, rgba(255,255,255,0.05) 0 1px, transparent 1px ${bw * bpb}px)` }}
              onDoubleClick={(e) => {
                if (t.type !== 'midi') return; // audio lanes take recordings and files; returns and buses hold no clips
                p.onCreateClip(t.id, Math.floor(beatFromClientX(e.clientX) / bpb) * bpb);
              }}
              onPointerDown={(e) => { touch.current = e.pointerType === 'touch'; if (!touch.current && e.target === e.currentTarget) { p.onSelectTrack(t.id); p.onSelectClip(null); } }}
              onClick={(e) => { if (touch.current && e.target === e.currentTarget) { p.onSelectTrack(t.id); p.onSelectClip(null); } }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => onLaneDrop(e, t.id)}
              title={laneHint(t.type, t.clips.length > 0)}
            >
              {drag?.mode === 'move' && drag.trackIndex === ti && drag.origTrackIndex !== ti && dropAction !== 'move' && (
                <div className={cn('pointer-events-none absolute inset-0 z-[5] flex items-center justify-end px-3 text-[11px]', dropAction === 'sample' ? 'bg-violet-500/15 text-violet-100' : 'bg-rose-500/10 text-rose-200')} data-testid="studio-drop-hint">
                  {DROP_HINT[dropAction === 'sample' ? 'sample' : drag.clip.type === 'audio' ? 'none-audio' : 'none-midi']}
                </div>
              )}
              {t.clips.filter((c) => c.slot === undefined).map((c) => {
                const isDrag = drag?.clipId === c.id;
                const start = isDrag && (drag.mode === 'move' || drag.mode === 'trim') ? drag.beat : c.startBeat;
                const len = isDrag && (drag.mode === 'resize' || drag.mode === 'trim') ? drag.len : c.lengthBeats;
                const dy = isDrag && drag.mode === 'move' ? drag.dy : 0;
                const refused = isDrag && drag.mode === 'move' && drag.trackIndex !== ti && dropAction === 'none';
                const w = Math.max(6, len * bw);
                const sel = p.selectedClipId === c.id;
                return (
                  <div
                    key={c.id}
                    onPointerDown={(e) => startDrag(e, c, ti, 'move')}
                    onDoubleClick={(e) => { e.stopPropagation(); p.onSelectClip(c.id); }}
                    onClick={(e) => { e.stopPropagation(); tapClip(c); }}
                    onContextMenu={(e) => { if (touch.current) e.preventDefault(); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); p.onSelectClip(c.id); } }}
                    role="button"
                    tabIndex={0}
                    aria-label={`${c.name}, bar ${Math.floor(start / bpb) + 1}. Enter opens it; arrows move it once open.`}
                    className={cn('absolute top-1 cursor-grab overflow-hidden rounded-md border text-[10px] active:cursor-grabbing', sel ? 'border-white ring-1 ring-white/60' : 'border-black/30', isDrag && 'z-[6] opacity-80', refused && 'border-rose-400 ring-1 ring-rose-400')}
                    style={{ left: start * bw, width: w, height: trackH - 8, transform: `translateY(${dy}px)`, background: `${t.color}cc` }}
                    data-testid="studio-clip"
                  >
                    {c.type === 'audio'
                      ? <WaveThumb asset={project.audioAssets?.[c.audioBufferId || '']} clip={{ ...c, lengthBeats: len }} width={w} height={trackH - 8} bpm={bpmAt(projectTempoPoints(project), start)} />
                      : <MidiThumb clip={{ ...c, lengthBeats: len }} pattern={c.patternId ? project.drumPatterns?.[c.patternId] : undefined} width={w} height={trackH - 8} top={14} />}
                    <div className="relative truncate px-1.5 pt-0.5 font-medium text-white drop-shadow">{c.name}</div>
                    <div onPointerDown={(e) => startDrag(e, c, ti, compact && !sel ? 'move' : 'trim')} className={cn('absolute left-0 top-0 h-full cursor-ew-resize hover:bg-white/40', compact && sel ? 'w-4 touch-none bg-white/25' : 'w-1.5')} title="Trim start" />
                    <div onPointerDown={(e) => startDrag(e, c, ti, compact && !sel ? 'move' : 'resize')} className={cn('absolute right-0 top-0 h-full cursor-ew-resize hover:bg-white/40', compact && sel ? 'w-4 touch-none bg-white/25' : 'w-1.5')} title="Trim end" />
                  </div>
                );
              })}
              {(t.comp || []).map((r, i) => (
                <div key={`${r.takeId}-${i}`} className="pointer-events-none absolute top-0 h-1 bg-white/80" style={{ left: r.startBeat * bw, width: Math.max(2, (r.endBeat - r.startBeat) * bw) }} title="Comp" />
              ))}
            </div>
          </div>
          {t.type === 'audio' && takesOpen[t.id] && (
            <TakesLanes
              headerWidth={headerW}
              width={width}
              beatWidth={bw}
              track={t}
              assets={project.audioAssets}
              auditionTakeId={p.audition?.trackId === t.id ? p.audition.takeId : null}
              onSwipe={(takeId, a, b) => p.onSwipeTake(t.id, takeId, a, b)}
              onAudition={(takeId) => p.onAuditionTake(t.id, takeId)}
              onRename={(takeId, name) => p.onRenameTake(t.id, takeId, name)}
              onDelete={(takeId) => p.onDeleteTake(t.id, takeId)}
              onStar={(takeId) => p.onStarTake(t.id, takeId)}
              onCycle={(beat, dir) => p.onCycleTake(t.id, beat, dir)}
              onFlatten={() => p.onFlattenComp(t.id)}
            />
          )}
          {autoLane[t.id] && (
            <AutomationLaneRow
              project={project}
              track={t}
              path={autoLane[t.id] as string}
              headerWidth={headerW}
              width={width}
              beatWidth={bw}
              grid={grid}
              onPath={(path) => setAutoLane((s) => ({ ...s, [t.id]: path }))}
              onLanes={(automationLanes, key) => p.onTrackChange(t.id, { automationLanes }, key)}
            />
          )}
          </div>
        ))}

        {/* Add track — always visible under the last track */}
        <div className="flex">
          <div className="sticky left-0 z-10 border-r border-white/5 bg-[var(--bo-console)] p-2" style={{ width: headerW }}>
            {addOpen ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-1">
                {([['audio', 'Audio', Mic], ['instrument', 'Instrument', Piano], ['drums', 'Drums', Drum]] as const).map(([k, label, Icon]) => (
                  <button key={k} onClick={() => { p.onAddTrack(k); setAddOpen(false); }} className="flex flex-col items-center gap-0.5 rounded bg-white/5 py-1.5 text-[10px] text-zinc-300 hover:bg-white/10" data-testid={`studio-add-${k}`}>
                    <Icon className="h-3.5 w-3.5" />{label}
                  </button>
                ))}
              </div>
            ) : (
              <button onClick={() => setAddOpen(true)} className="flex w-full items-center justify-center gap-1 rounded border border-dashed border-white/15 py-2 text-xs text-zinc-400 hover:border-white/30 hover:text-white" data-testid="studio-add-track">
                <Plus className="h-3.5 w-3.5" /> Add track
              </button>
            )}
          </div>
          <div
            className="flex flex-1 items-center px-4 text-[11px] text-zinc-600"
            style={{ width, height: 64 }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => onLaneDrop(e, null)}
          >
            {tracks.length === 0 ? 'Add a track, or drop audio / MIDI files here to start.' : 'Drop audio or MIDI here to add a new track'}
          </div>
        </div>

        {/* Playhead */}
        <div ref={playheadRef} className="pointer-events-none absolute top-0 z-20 h-full w-px bg-emerald-300" style={{ left: headerW }} />
      </div>
      {compact && !drag && (pickedClip || pickedTrack) && (
        <div className="sticky bottom-0 left-0 z-30 flex w-fit max-w-full items-center gap-1.5 rounded-tr-lg border-r border-t border-white/10 bg-[var(--bo-console)] p-1.5 text-xs text-zinc-100" role="group" aria-label={pickedClip ? `${pickedClip.name} clip` : `${pickedTrack?.name} track`} data-testid="studio-clip-keys">
          {pickedClip ? (
            <>
              <button type="button" className={cn(CLIP_KEY, 'bg-[var(--bo-amber-soft)]')} onClick={() => p.onOpen?.('editor')} data-testid="studio-clip-edit"><Pencil className="h-3.5 w-3.5" aria-hidden /> Edit</button>
              <button type="button" className={CLIP_KEY} onClick={() => p.onDuplicateClip?.(pickedClip.id)}><Copy className="h-3.5 w-3.5" aria-hidden /> Duplicate</button>
              <button type="button" className={cn(CLIP_KEY, 'text-rose-200')} onClick={() => p.onDeleteClip?.(pickedClip.id)}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete</button>
            </>
          ) : pickedTrack && (
            <button type="button" className={CLIP_KEY} onClick={() => p.onCreateClip(pickedTrack.id, Math.floor(Math.max(0, getStudioEngine().getBeat()) / bpb) * bpb)}><Plus className="h-3.5 w-3.5" aria-hidden /> {trackKind(pickedTrack) === 'drums' ? 'Add a beat' : 'Add notes'} to {pickedTrack.name}</button>
          )}
          {!pickedClip && <button type="button" className={CLIP_KEY} onClick={() => p.onOpen?.('devices')}>Sound</button>}
        </div>
      )}
      {tracks.some((t) => t.armed) && (
        <div className="pointer-events-none sticky bottom-2 left-2 z-30 inline-flex items-center gap-1 rounded bg-black/70 px-2 py-1 text-[10px] text-zinc-400">
          <Headphones className="h-3 w-3" /> Armed — press record (R). <Volume2 className="h-3 w-3" /> Use headphones if monitoring.
        </div>
      )}
    </div>
  );
}

function TempoLane({
  headerWidth, project, beatWidth, beatsPerBar, endBeat, beatFromClientX, onTempo,
}: {
  headerWidth: number;
  project: DAWProject;
  beatWidth: number;
  beatsPerBar: number;
  endBeat: number;
  beatFromClientX: (clientX: number) => number;
  onTempo: (points: TempoPoint[]) => void;
}) {
  const stored = projectTempoPoints(project);
  const [selBeat, setSelBeat] = useState(0);
  const [drag, setDrag] = useState<{ fromBeat: number; beat: number; bpm: number } | null>(null);
  const points = stored.map((pt) => (drag && Math.abs(pt.beat - drag.fromBeat) < 1e-6 ? { ...pt, beat: drag.beat, bpm: drag.bpm } : pt));
  const sel = points.reduce((best, pt) => (Math.abs(pt.beat - selBeat) < Math.abs(best.beat - selBeat) ? pt : best), points[0]);
  const width = Math.max(endBeat, ...points.map((pt) => pt.beat + beatsPerBar)) * beatWidth;
  const yFor = (bpm: number) => {
    const t = (clampTempo(bpm) - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN);
    return (1 - t) * (TEMPO_H - 10) + 5;
  };
  const bpmFromY = (y: number) => clampTempo(Math.round(TEMPO_MIN + (1 - (y - 5) / (TEMPO_H - 10)) * (TEMPO_MAX - TEMPO_MIN)));
  const snap = (beat: number, fine: boolean) => {
    const grid = fine ? 0.25 : 1;
    return Math.max(0, Math.round(beat / grid) * grid);
  };
  const commit = (next: TempoPoint[]) => {
    const sorted = [...next].sort((a, b) => a.beat - b.beat);
    onTempo(sorted);
  };
  const poly = tempoPolyline(points, beatWidth, yFor);
  return (
    <div className="flex border-b border-white/5" style={{ height: TEMPO_H }} data-testid="studio-tempo-lane">
      <div className="bo-tight sticky left-0 z-30 flex flex-col justify-center gap-1 border-r border-white/5 bg-[var(--bo-console)] px-2" style={{ width: headerWidth }}>
        <div className="flex items-center justify-between text-[10px] text-zinc-500">
          <span>Tempo</span>
          <span className="font-mono text-zinc-300">{Math.round(bpmAt(points, sel.beat))} BPM</span>
        </div>
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={TEMPO_MIN}
            max={TEMPO_MAX}
            value={Math.round(sel.bpm)}
            aria-label="Tempo point BPM"
            onChange={(e) => {
              const v = Number(e.target.value);
              if (v >= TEMPO_MIN && v <= TEMPO_MAX) commit(stored.map((pt) => (Math.abs(pt.beat - sel.beat) < 1e-6 ? { ...pt, bpm: clampTempo(v) } : pt)));
            }}
            className="w-11 rounded bg-black/40 sm:w-14 px-1 py-0.5 text-right text-[11px] text-zinc-100 outline-none"
          />
          <button
            type="button"
            className={cn('rounded px-1 py-0.5 sm:px-1.5 text-[10px]', sel.curve === 'step' ? 'bg-amber-500/25 text-amber-200' : 'bg-white/5 text-zinc-400')}
            title="Hold this tempo until the next point"
            onClick={() => commit(stored.map((pt) => (Math.abs(pt.beat - sel.beat) < 1e-6 ? { ...pt, curve: 'step' } : pt)))}
          >Step</button>
          <button
            type="button"
            className={cn('rounded px-1 py-0.5 sm:px-1.5 text-[10px]', sel.curve === 'linear' ? 'bg-sky-500/25 text-sky-200' : 'bg-white/5 text-zinc-400')}
            title="Ramp linearly to the next point"
            onClick={() => commit(stored.map((pt) => (Math.abs(pt.beat - sel.beat) < 1e-6 ? { ...pt, curve: 'linear' } : pt)))}
          >Ramp</button>
          <button
            type="button"
            disabled={stored.length < 2 || sel.beat <= 1e-6}
            className="rounded px-1 py-0.5 sm:px-1.5 text-[10px] text-zinc-400 hover:bg-white/10 disabled:opacity-30"
            title="Remove this breakpoint. The point at beat 0 stays."
            onClick={() => commit(stored.filter((pt) => Math.abs(pt.beat - sel.beat) > 1e-6))}
          >Delete</button>
        </div>
      </div>
      <div
        className="relative cursor-crosshair bg-[var(--bo-room)]"
        style={{ width }}
        title="Double-click to add a tempo point (20–999 BPM). Drag a point to move it. Alt snaps to quarter beats."
        onDoubleClick={(e) => {
          const beat = snap(beatFromClientX(e.clientX), e.altKey);
          const bpm = bpmFromY(e.nativeEvent.offsetY);
          const without = stored.filter((pt) => Math.abs(pt.beat - beat) > 0.05);
          const next = [...without, { beat, bpm, curve: 'step' as const }].sort((a, b) => a.beat - b.beat);
          onTempo(next);
          setSelBeat(beat);
        }}
      >
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          <polyline fill="none" stroke="#f59e0b" strokeWidth="1.5" points={poly} />
        </svg>
        {points.map((pt) => (
          <button
            key={`${drag ? 'd' : 's'}-${pt.beat}`}
            type="button"
            data-testid="studio-tempo-point"
            title={`${pt.curve === 'linear' ? 'Ramp' : 'Step'} · ${Math.round(pt.bpm)} BPM at beat ${pt.beat}`}
            className={cn('absolute z-10 h-3 !min-h-0 w-3 touch-none -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-200', Math.abs(pt.beat - sel.beat) < 1e-6 ? 'bg-amber-300' : 'bg-amber-600')}
            style={{ left: pt.beat * beatWidth, top: yFor(pt.bpm) }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              e.preventDefault();
              const fromBeat = stored.find((s) => Math.abs(s.beat - pt.beat) < 1e-6)?.beat ?? pt.beat;
              setSelBeat(fromBeat);
              const origin = { x: e.clientX, y: e.clientY, beat: fromBeat, bpm: pt.bpm };
              let latest = { fromBeat, beat: fromBeat, bpm: pt.bpm };
              const move = (ev: PointerEvent) => {
                const beat = fromBeat <= 1e-6 ? 0 : Math.max(0, snap(origin.beat + (ev.clientX - origin.x) / beatWidth, ev.altKey));
                const bpm = clampTempo(Math.round(origin.bpm - ((ev.clientY - origin.y) / (TEMPO_H - 10)) * (TEMPO_MAX - TEMPO_MIN)));
                latest = { fromBeat, beat, bpm };
                setDrag(latest);
              };
              const up = () => {
                window.removeEventListener('pointermove', move);
                setDrag(null);
                const next = stored.map((p) => (Math.abs(p.beat - fromBeat) < 1e-6 ? { ...p, beat: latest.beat, bpm: latest.bpm } : p));
                const keys = next.map((p) => p.beat.toFixed(4));
                if (new Set(keys).size !== keys.length) return;
                onTempo([...next].sort((a, b) => a.beat - b.beat));
                setSelBeat(latest.beat);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up, { once: true });
            }}
            onClick={(e) => { e.stopPropagation(); setSelBeat(pt.beat); }}
          />
        ))}
      </div>
    </div>
  );
}

/** Step holds, then jumps. Linear is a straight line in BPM between points. */
function tempoPolyline(points: TempoPoint[], beatWidth: number, yFor: (bpm: number) => number): string {
  const cmds: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    cmds.push(`${a.beat * beatWidth},${yFor(a.bpm)}`);
    if (!b) break;
    if (a.curve === 'step') cmds.push(`${b.beat * beatWidth},${yFor(a.bpm)}`);
    cmds.push(`${b.beat * beatWidth},${yFor(b.bpm)}`);
  }
  return cmds.join(' ');
}
