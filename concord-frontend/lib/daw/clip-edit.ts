/**
 * Arrangement edits for clips. Audio assets stay immutable.
 * Split, trim, and slip change timing. Stretch renders a derived buffer elsewhere.
 */

import type { DAWClip, DAWProject } from './types';
import { newId } from './project';
import { projectTempoPoints } from './tempo-map';
import { clipNeedsPlayback, clipPlaybackId, renderPlayback, reverseMono, transientSamples, type ClipPlayback, type PlayWindow } from './dsp/stretch';

interface PcmAudio {
  channels: Float32Array[];
  sampleRate: number;
}

function playbackOf(clip: DAWClip): ClipPlayback {
  return {
    reverse: !!clip.reversed,
    semitones: clip.pitch || 0,
    stretch: clip.timeStretch > 0 ? clip.timeStretch : 1,
    regions: clip.regionEdits,
  };
}

/** The seconds of finished sound this clip can play, in steps so small edits reuse the same work. */
function windowOf(clip: DAWClip, slowest: number): PlayWindow | undefined {
  if (clip.seamless) return undefined;
  const beats = clip.looped && clip.loopLength > 0 ? Math.min(clip.loopLength, clip.lengthBeats) : clip.lengthBeats;
  const from = clip.offset || 0;
  const to = from + (beats * 60) / slowest;
  return { from: Math.max(0, Math.floor((from - 0.5) / 4) * 4), to: Math.ceil((to + 0.5) / 4) * 4 };
}

/**
 * Derived buffers for reverse, pitch, stretch, and region edits.
 * `prior` is the Pitch Editor override map. This does not mutate `audio`.
 */
export function bakeClipPlayback(project: DAWProject, audio: Map<string, PcmAudio>, prior: Record<string, string> = {}): { produced: Map<string, PcmAudio>; overrides: Record<string, string> } {
  const produced = new Map<string, PcmAudio>();
  const overrides: Record<string, string> = { ...prior };
  const slowest = Math.min(project.bpm || 120, ...projectTempoPoints(project).map((t) => t.bpm));
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.type !== 'audio' || !clip.audioBufferId) continue;
      const spec = playbackOf(clip);
      const sourceId = prior[clip.id] || clip.audioBufferId;
      if (!clipNeedsPlayback(spec)) continue;
      const src = audio.get(sourceId);
      if (!src?.channels?.length) continue;
      const window = windowOf(clip, slowest);
      const id = clipPlaybackId(sourceId, spec, window);
      overrides[clip.id] = id;
      if (audio.has(id) || produced.has(id)) continue;
      produced.set(id, {
        sampleRate: src.sampleRate,
        channels: renderPlayback(src.channels, src.sampleRate, spec, window),
      });
    }
  }
  return { produced, overrides };
}

function mapClip(p: DAWProject, clipId: string, fn: (c: DAWClip) => DAWClip): DAWProject {
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.clips.some((c) => c.id === clipId) ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? fn(c) : c)) } : t)),
  };
}

function find(p: DAWProject, clipId: string): { trackId: string; clip: DAWClip } | null {
  for (const t of p.tracks) {
    const clip = t.clips.find((c) => c.id === clipId);
    if (clip) return { trackId: t.id, clip };
  }
  return null;
}

export function splitClip(p: DAWProject, clipId: string, beat: number, secPerBeat: number): DAWProject {
  const found = find(p, clipId);
  if (!found) return p;
  const c = found.clip;
  const at = beat - c.startBeat;
  if (at <= 0.05 || at >= c.lengthBeats - 0.05) return p;
  const right: DAWClip = {
    ...c,
    id: newId('clip'),
    name: `${c.name} 2`,
    startBeat: c.startBeat + at,
    lengthBeats: c.lengthBeats - at,
    offset: (c.offset || 0) + at * secPerBeat,
    midiNotes: c.midiNotes?.filter((n) => n.startBeat >= at).map((n) => ({ ...n, id: newId('n'), startBeat: n.startBeat - at })),
    fadeIn: 0,
  };
  const left: DAWClip = {
    ...c,
    lengthBeats: at,
    fadeOut: 0,
    midiNotes: c.midiNotes?.filter((n) => n.startBeat < at).map((n) => ({ ...n, lengthBeats: Math.min(n.lengthBeats, at - n.startBeat) })),
  };
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.id === found.trackId ? { ...t, clips: t.clips.flatMap((x) => (x.id === c.id ? [left, right] : [x])) } : t)),
  };
}

/** Move the left edge. Offset follows so the audio under the playhead stays put. */
export function trimClipStart(p: DAWProject, clipId: string, startBeat: number, secPerBeat: number): DAWProject {
  return mapClip(p, clipId, (c) => {
    const start = Math.max(0, Math.min(c.startBeat + c.lengthBeats - 0.25, startBeat));
    const delta = start - c.startBeat;
    return {
      ...c,
      startBeat: start,
      lengthBeats: Math.max(0.25, c.lengthBeats - delta),
      offset: Math.max(0, (c.offset || 0) + delta * secPerBeat),
    };
  });
}

export function slipClip(p: DAWProject, clipId: string, deltaSec: number): DAWProject {
  return mapClip(p, clipId, (c) => ({ ...c, offset: Math.max(0, (c.offset || 0) + deltaSec) }));
}

/** Keyboard: S splits, arrows nudge, alt+arrows slip. Returns null when the key is not a clip edit. */
export function editClipFromKey(p: DAWProject, clipId: string, key: string, alt: boolean, shift: boolean, beat: number, secPerBeat: number): DAWProject | null {
  if (key === 's' || key === 'S') return splitClip(p, clipId, beat, secPerBeat);
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const dir = key === 'ArrowRight' ? 1 : -1;
  const step = shift ? 1 : 0.25;
  return alt ? slipClip(p, clipId, dir * step * secPerBeat) : nudgeClip(p, clipId, dir * step);
}

export function nudgeClip(p: DAWProject, clipId: string, deltaBeats: number): DAWProject {
  return mapClip(p, clipId, (c) => ({ ...c, startBeat: Math.max(0, c.startBeat + deltaBeats) }));
}

/** Delete the clip and pull later arrangement clips on that track back by its length. */
export function rippleDelete(p: DAWProject, clipId: string): DAWProject {
  const found = find(p, clipId);
  if (!found) return p;
  const gap = found.clip.lengthBeats;
  const end = found.clip.startBeat + gap;
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.id !== found.trackId) return t;
      return {
        ...t,
        clips: t.clips.filter((c) => c.id !== clipId).map((c) => (
          c.slot == null && c.startBeat >= end - 1e-6 ? { ...c, startBeat: Math.max(0, c.startBeat - gap) } : c
        )),
      };
    }),
  };
}

/** Equal-power fades across arrangement overlaps on one track. Gaps stay silent. */
export function crossfadeOverlaps(p: DAWProject, trackId: string): DAWProject {
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.id !== trackId) return t;
      const audio = t.clips.filter((c) => c.type === 'audio' && c.slot == null).slice().sort((a, b) => a.startBeat - b.startBeat);
      const fade = new Map<string, { fadeIn?: number; fadeOut?: number }>();
      for (let i = 0; i < audio.length - 1; i++) {
        const a = audio[i];
        const b = audio[i + 1];
        const overlap = a.startBeat + a.lengthBeats - b.startBeat;
        if (overlap <= 0.01) continue;
        const beats = Math.min(overlap, a.lengthBeats / 2, b.lengthBeats / 2);
        fade.set(a.id, { ...(fade.get(a.id) || {}), fadeOut: beats });
        fade.set(b.id, { ...(fade.get(b.id) || {}), fadeIn: beats });
      }
      if (!fade.size) return t;
      return {
        ...t,
        clips: t.clips.map((c) => {
          const n = fade.get(c.id);
          return n ? { ...c, ...n, fadeShape: 'equalPower' as const } : c;
        }),
      };
    }),
  };
}

export function followTempoStretch(bufferSec: number, lengthBeats: number, bpm: number): number {
  if (!(bufferSec > 0) || !(lengthBeats > 0) || !(bpm > 0)) return 1;
  const clipSec = lengthBeats * 60 / bpm;
  return Math.max(0.25, Math.min(4, clipSec / bufferSec));
}

/**
 * Cut one audio clip at every hit and put each piece on the nearest `gridBeats`
 * line. Pieces keep their own speed and stop where the next begins.
 */
export function sliceClipToGrid(p: DAWProject, clipId: string, channel: Float32Array, sampleRate: number, bpm: number, gridBeats: number): DAWProject {
  const found = find(p, clipId);
  if (!found || found.clip.type !== 'audio') return p;
  const c = found.clip;
  const grid = Math.max(0.25, gridBeats);
  const stretch = c.timeStretch > 0 ? c.timeStretch : 1;
  const offset = c.offset || 0;
  // Beats from the clip's start at which a moment of the recording plays.
  const beatOf = (sample: number) => (((sample / sampleRate) * stretch - offset) * bpm) / 60;
  const cuts: Array<{ from: number; start: number }> = [];
  for (const hit of transientSamples(c.reversed ? reverseMono(channel) : channel, sampleRate)) {
    const from = beatOf(hit);
    if (from < -0.05 || from > c.lengthBeats - 0.05) continue;
    const start = Math.round((c.startBeat + from) / grid) * grid;
    if (!cuts.length || start > cuts[cuts.length - 1].start) cuts.push({ from: Math.max(0, from), start });
  }
  if (cuts.length < 2) return p;
  const slices: DAWClip[] = cuts.map(({ from, start }, i) => {
    const next = cuts[i + 1];
    const natural = (next ? next.from : c.lengthBeats) - from;
    return {
      ...c,
      id: i === 0 ? c.id : newId('clip'),
      name: i === 0 ? c.name : `${c.name} ${i + 1}`,
      startBeat: start,
      lengthBeats: next ? Math.min(natural, next.start - start) : natural,
      offset: offset + (from * 60) / bpm,
      fadeIn: 0,
      fadeOut: next ? 0 : c.fadeOut,
    };
  });
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.id === found.trackId
      ? { ...t, clips: [...t.clips.filter((x) => x.id !== clipId), ...slices] }
      : t)),
  };
}
