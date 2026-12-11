/**
 * What can be automated on a track, and how a lane is written.
 *
 * Lane paths:
 *   volume            fader, dB
 *   pan               -1 (left) .. 1 (right)
 *   send:<busId>      send level, dB
 *   fx:<effectId>:<k> a device knob, in the knob's own units ('wet' is the Mix knob, 0..1)
 *
 * Only knobs the audio engine can move without rebuilding the device are
 * listed (see `automate` in dsp/devices.ts), so every lane offered is heard.
 */

import type { AutomationCurve, AutomationLane, AutomationPoint, DAWProject, DAWTrack, EffectInstance, EffectType } from './types';
import { newId } from './project';
import { valueAtBeat } from './automation';

export interface FxParamDef { key: string; name: string; min: number; max: number; def: number; unit?: string }

const WET: FxParamDef = { key: 'wet', name: 'Mix', min: 0, max: 1, def: 0.25 };

/** Device knobs that can be automated, per device type. Ranges match the device cards. */
export const FX_AUTOMATION: Partial<Record<EffectType, FxParamDef[]>> = {
  filter: [
    { key: 'frequency', name: 'Cutoff', min: 40, max: 18000, def: 2000, unit: 'Hz' },
    { key: 'resonance', name: 'Resonance', min: 0.1, max: 18, def: 0.7 },
  ],
  compressor: [
    { key: 'threshold', name: 'Threshold', min: -60, max: 0, def: -18, unit: 'dB' },
    { key: 'ratio', name: 'Ratio', min: 1, max: 20, def: 3, unit: ':1' },
    { key: 'makeup', name: 'Makeup', min: 0, max: 18, def: 0, unit: 'dB' },
  ],
  limiter: [
    { key: 'gain', name: 'Gain', min: 0, max: 18, def: 0, unit: 'dB' },
    { key: 'ceiling', name: 'Ceiling', min: -6, max: 0, def: -1, unit: 'dB' },
  ],
  delay: [
    { key: 'time', name: 'Time', min: 0.02, max: 2, def: 0.375, unit: 's' },
    { key: 'feedback', name: 'Feedback', min: 0, max: 0.9, def: 0.3 },
    { key: 'tone', name: 'Tone', min: 500, max: 16000, def: 6000, unit: 'Hz' },
    WET,
  ],
  reverb: [WET],
  distortion: [{ ...WET, def: 1 }],
  chorus: [
    { key: 'rate', name: 'Rate', min: 0.05, max: 6, def: 0.8, unit: 'Hz' },
    { key: 'depth', name: 'Depth', min: 0, max: 1, def: 0.5 },
    { ...WET, def: 0.3 },
  ],
  utility: [{ key: 'gain', name: 'Gain', min: -24, max: 24, def: 0, unit: 'dB' }],
  stereoWidener: [{ key: 'width', name: 'Width', min: 0, max: 2, def: 1 }],
};

const FX_ALIASES: Partial<Record<EffectType, EffectType>> = {
  autoFilter: 'filter', pingPongDelay: 'delay', overdrive: 'distortion', flanger: 'chorus',
};

/** Automatable knobs on one device. A compressor keyed from another track has none. */
export function fxAutomationParams(fx: EffectInstance): FxParamDef[] {
  if (fx.type === 'compressor' && typeof fx.params?.sidechain === 'string' && fx.params.sidechain) return [];
  return FX_AUTOMATION[fx.type] || FX_AUTOMATION[FX_ALIASES[fx.type] as EffectType] || [];
}

export interface AutomationTarget {
  path: string;
  name: string;
  min: number;
  max: number;
  unit?: string;
  /** The knob's value when no lane plays. */
  value: number;
}

export const VOLUME_MIN = -60;
export const VOLUME_MAX = 6;

const finite = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);

export function parseFxPath(path: string): { effectId: string; key: string } | null {
  if (!path.startsWith('fx:')) return null;
  const rest = path.slice(3);
  const cut = rest.lastIndexOf(':');
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { effectId: rest.slice(0, cut), key: rest.slice(cut + 1) };
}

/** Everything on this track a lane can move, in mixer order. */
export function automationTargets(project: DAWProject, track: DAWTrack): AutomationTarget[] {
  const out: AutomationTarget[] = [
    { path: 'volume', name: 'Volume', min: VOLUME_MIN, max: VOLUME_MAX, unit: 'dB', value: Number.isFinite(track.volume) ? Math.max(VOLUME_MIN, track.volume) : VOLUME_MIN },
  ];
  if (!track.vca) out.push({ path: 'pan', name: 'Pan', min: -1, max: 1, value: Math.max(-1, Math.min(1, finite(track.pan, 0))) });
  for (const [busId, level] of Object.entries(track.sendLevels || {})) {
    const bus = project.tracks.find((t) => t.id === busId);
    if (!bus) continue;
    out.push({ path: `send:${busId}`, name: `Send to ${bus.name}`, min: VOLUME_MIN, max: VOLUME_MAX, unit: 'dB', value: Number.isFinite(level) ? Math.max(VOLUME_MIN, level) : VOLUME_MIN });
  }
  for (const fx of track.effectChain || []) {
    for (const def of fxAutomationParams(fx)) {
      const raw = def.key === 'wet' ? fx.wet : fx.params?.[def.key];
      out.push({ path: `fx:${fx.id}:${def.key}`, name: `${fx.name}: ${def.name}`, min: def.min, max: def.max, unit: def.unit, value: Math.max(def.min, Math.min(def.max, finite(raw, def.def))) });
    }
  }
  return out;
}

export function automationTarget(project: DAWProject, track: DAWTrack, path: string): AutomationTarget | null {
  return automationTargets(project, track).find((t) => t.path === path) || null;
}

/** Lanes whose control no longer exists (removed device or send) are kept but not played. */
export function laneIsLive(project: DAWProject, track: DAWTrack, lane: AutomationLane): boolean {
  return !!automationTarget(project, track, lane.parameterPath);
}

export const POINT_MERGE_BEATS = 1 / 16;

function clampTo(target: AutomationTarget, v: number): number {
  return Math.max(target.min, Math.min(target.max, v));
}

/**
 * Add a point to the lane for `target`, making the lane if needed. A point
 * already within 1/16 beat is replaced, so a moving knob does not pile up points.
 */
export function writeLanePoint(
  track: DAWTrack,
  target: AutomationTarget,
  beat: number,
  value: number,
  opts: { curve?: AutomationCurve; makeId?: (prefix: string) => string; clearFrom?: number } = {},
): AutomationLane[] {
  const makeId = opts.makeId || newId;
  const b = Math.max(0, Math.round(beat * 1000) / 1000);
  const v = clampTo(target, value);
  const lanes = track.automationLanes || [];
  const existing = lanes.find((l) => l.parameterPath === target.path);
  const from = opts.clearFrom != null ? Math.min(opts.clearFrom, b) : b;
  const keep = (existing?.points || []).filter((pt) => !(pt.beat >= from - POINT_MERGE_BEATS && pt.beat <= b + POINT_MERGE_BEATS));
  const point: AutomationPoint = { id: makeId('pt'), beat: b, value: v, curve: opts.curve || 'linear' };
  const points = [...keep, point].sort((a, c) => a.beat - c.beat);
  if (existing) return lanes.map((l) => (l.id === existing.id ? { ...l, points, visible: true } : l));
  return [...lanes, { id: makeId('lane'), parameterPath: target.path, parameterName: target.name, points, visible: true, color: track.color, min: target.min, max: target.max }];
}

/** Value a lane plays at `beat`, or the knob's own value when the lane is empty. */
export function laneValueAt(lane: AutomationLane | undefined, beat: number, fallback: number): number {
  if (!lane?.points?.length) return fallback;
  const v = valueAtBeat(lane.points, beat);
  return Number.isFinite(v) ? v : fallback;
}

/** Targets whose knob value differs between two versions of the same track. */
export function changedTargets(project: DAWProject, before: DAWTrack, after: DAWTrack): AutomationTarget[] {
  const prev = new Map(automationTargets(project, before).map((t) => [t.path, t.value]));
  return automationTargets(project, after).filter((t) => prev.has(t.path) && Math.abs((prev.get(t.path) as number) - t.value) > 1e-9);
}

/**
 * Touch and latch writing. Every knob a user moves while the song plays
 * becomes a point at the playhead on that knob's lane.
 */
export function recordKnobMoves(before: DAWProject, after: DAWProject, beat: number, makeId?: (prefix: string) => string): { project: DAWProject; written: Array<{ trackId: string; path: string; value: number }> } {
  const written: Array<{ trackId: string; path: string; value: number }> = [];
  const tracks = after.tracks.map((t) => {
    const prev = before.tracks.find((x) => x.id === t.id);
    if (!prev || prev === t) return t;
    const moved = changedTargets(after, prev, t);
    if (!moved.length) return t;
    let automationLanes = t.automationLanes || [];
    for (const target of moved) {
      automationLanes = writeLanePoint({ ...t, automationLanes }, target, beat, target.value, { makeId });
      written.push({ trackId: t.id, path: target.path, value: target.value });
    }
    return { ...t, automationLanes };
  });
  return { project: written.length ? { ...after, tracks } : after, written };
}

/**
 * Latch: after the last move, the knob holds its value until the song stops.
 * Points between the last move and the stop are replaced by one point at the stop.
 */
export function latchHold(project: DAWProject, holds: Array<{ trackId: string; path: string; value: number; fromBeat: number }>, stopBeat: number, makeId?: (prefix: string) => string): DAWProject {
  if (!holds.length) return project;
  const tracks = project.tracks.map((t) => {
    const mine = holds.filter((h) => h.trackId === t.id && stopBeat > h.fromBeat + POINT_MERGE_BEATS);
    if (!mine.length) return t;
    let automationLanes = t.automationLanes || [];
    for (const h of mine) {
      const target = automationTarget(project, { ...t, automationLanes }, h.path);
      if (!target) continue;
      const lane = automationLanes.find((l) => l.parameterPath === h.path);
      if (lane) automationLanes = automationLanes.map((l) => (l.id === lane.id ? { ...l, points: l.points.filter((pt) => !(pt.beat > h.fromBeat + POINT_MERGE_BEATS && pt.beat <= stopBeat)) } : l));
      automationLanes = writeLanePoint({ ...t, automationLanes }, target, stopBeat, h.value, { makeId });
    }
    return { ...t, automationLanes };
  });
  return { ...project, tracks };
}
