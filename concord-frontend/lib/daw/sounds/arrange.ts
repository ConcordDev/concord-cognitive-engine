/**
 * Building a whole session out of the sound library: groove parts laid out
 * over the song, held pads, and recorded effects placed by bar.
 */

import type { DAWClip, DAWProject, DAWTrack, DrumPattern } from '../types';
import type { PcmAudio } from '../render';
import { assetMeta, createAudioClip, createTrack, newId } from '../project';
import { beatsPerBar } from '../tempo-map';
import { renderStockSound, stockSound } from '../stock-sounds';
import { clipForPart, groovePart, trackForPart, type GroovePart, type PartKind } from './parts';
import { effectSeconds, effectStockId, loadEffects } from './effects';
import type { GrooveSet } from './grooves';

/** [first bar, how many bars], bars counted from 0. */
export type Span = readonly [start: number, bars: number];

export interface LaidPart {
  part: GroovePart;
  spans: readonly Span[];
  /** What the track is called, when the instrument's own name isn't clearer. */
  name?: string;
  /** Play the part on another sound. */
  sound?: string;
  /** dB */
  volume?: number;
  pan?: number;
}

/** A library part by id ("trap:bass"), wherever it plays. */
export function lay(id: `${string}:${PartKind}`, spans: readonly Span[], more: Omit<LaidPart, 'part' | 'spans'> = {}): LaidPart {
  const part = groovePart(id);
  if (!part) throw new Error(`No library part called ${id}.`);
  return { part, spans, ...more };
}

/** The same chords as a groove, held or struck on another sound. */
export function chordsOn(set: GrooveSet, sound: string, keys: Partial<NonNullable<GrooveSet['keys']>> = {}): GroovePart {
  const own: GrooveSet = { ...set, id: `${set.id}-chords`, keys: { sound, around: 60, hits: [[[0, 4, 80]]], ...keys } };
  return { id: `${own.id}:keys`, set: own, kind: 'keys', name: `${set.name} chords`, instrumentId: sound, bars: set.chords.length };
}

/** A tune written for a groove's chords, as [beat, scale step, length, strength]. */
export function melodyOn(set: GrooveSet, sound: string, notes: NonNullable<GrooveSet['lead']>['notes'], octave = 0): GroovePart {
  const own: GrooveSet = { ...set, id: `${set.id}-tune-${sound}`, lead: { sound, octave, notes } };
  return { id: `${own.id}:lead`, set: own, kind: 'lead', name: `${set.name} tune`, instrumentId: sound, bars: set.chords.length };
}

/** Add parts to a song as tracks with one clip per span. Every clip of a beat shares one pattern, so editing it changes them all. */
export function layOut(song: DAWProject, parts: readonly LaidPart[]): DAWProject {
  let project = song;
  for (const { part, spans, name, sound, volume, pan } of parts) {
    const made = trackForPart(sound ? { ...part, instrumentId: sound } : part, project, 0, 4);
    const pattern: DrumPattern | undefined = made.pattern;
    const track: DAWTrack = { ...made.track, name: name ?? made.track.name, volume: volume ?? 0, pan: pan ?? 0 };
    const clips = spans.map(([start, bars]): DAWClip => {
      const { clip } = clipForPart(part, project, track, start * 4, bars * 4);
      return pattern ? { ...clip, patternId: pattern.id } : { ...clip, midiNotes: clip.midiNotes?.map((n) => ({ ...n, id: newId('n') })) };
    });
    project = {
      ...project,
      tracks: [...project.tracks, { ...track, clips }],
      drumPatterns: pattern ? { ...(project.drumPatterns || {}), [pattern.id]: pattern } : project.drumPatterns,
    };
  }
  return project;
}

/** A recorded effect, or a built-in hit ("fx-boom"), placed on a named audio track. */
export interface PlacedSound {
  id: string;
  track: string;
  bar: number;
  beat?: number;
  /** Seconds into the recording that should land on the beat, for swells and slow builds. */
  lead?: number;
  /** A background runs this many bars. */
  bars?: number;
  /** dB */
  gain?: number;
  /** Beats */
  fadeIn?: number;
  fadeOut?: number;
}

const DEFAULTS = { gain: 0, fadeIn: 0, fadeOut: 0 };

/**
 * Put sounds in a song. Tracks are matched by name and made if missing, so the
 * timeline is complete straight away; `audio` holds what each one plays.
 */
export async function placeSounds(song: DAWProject, sounds: readonly PlacedSound[], sampleRate: number, load: (effectId: string) => Promise<PcmAudio>): Promise<{ project: DAWProject; audio: Map<string, PcmAudio>; missing: string[] }> {
  const audio = new Map<string, PcmAudio>();
  const missing: string[] = [];
  if (!sounds.length) return { project: song, audio, missing };
  const bpb = beatsPerBar(song.timeSignature);
  const effects = sounds.some((s) => !stockSound(s.id)) ? await loadEffects().catch(() => []) : [];
  const ids = [...new Set(sounds.map((s) => s.id))];
  const loaded = new Map<string, { assetId: string; name: string; seconds: number; loop: boolean }>();
  const assets = { ...(song.audioAssets || {}) };
  await Promise.all(ids.map(async (id) => {
    const hit = stockSound(id);
    const effect = hit ? undefined : effects.find((e) => e.id === id);
    const pcm = hit ? renderStockSound(id, sampleRate) : effect ? await load(id).catch(() => null) : null;
    if (!pcm) { missing.push(effect?.name || hit?.name || id); return; }
    const name = hit?.name || effect!.name;
    const assetId = newId('aud');
    // A copy: the library keeps its own, and editing a clip must not change it.
    const own = { channels: pcm.channels.map((c) => c.slice()), sampleRate: pcm.sampleRate };
    audio.set(assetId, own);
    assets[assetId] = { ...assetMeta(assetId, name, own.channels, own.sampleRate), stockId: hit ? id : effectStockId(id) };
    loaded.set(id, { assetId, name, seconds: effect ? effectSeconds(effect) : own.channels[0].length / own.sampleRate, loop: !!effect?.loop });
  }));
  let tracks = song.tracks;
  for (const s of sounds) {
    const l = loaded.get(s.id);
    if (!l) continue;
    let track = tracks.find((t) => t.type === 'audio' && t.name === s.track);
    if (!track) {
      track = createTrack('audio', tracks.length, { name: s.track, role: 'fx' });
      tracks = [...tracks, track];
    }
    const own = (l.seconds * song.bpm) / 60;
    const clip: DAWClip = {
      ...createAudioClip(track, Math.max(0, s.bar * bpb + (s.beat || 0) - ((s.lead || 0) * song.bpm) / 60), l.loop && s.bars ? s.bars * bpb : own, l.assetId, l.name),
      ...DEFAULTS, gain: s.gain ?? 0, fadeIn: s.fadeIn ?? 0, fadeOut: s.fadeOut ?? 0, ...(l.loop ? { seamless: true } : {}),
    };
    const id = track.id;
    tracks = tracks.map((t) => (t.id === id ? { ...t, clips: [...t.clips, clip] } : t));
  }
  return { project: { ...song, tracks, audioAssets: assets }, audio, missing };
}
