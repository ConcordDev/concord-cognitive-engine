/**
 * One button, finished vocal: clean the take, tune it, set its tone and level,
 * put it in a space, and bring it back at the loudness it came in with, so the
 * before and after can be compared fairly.
 */

import type { DAWProject } from '../types';
import { effect } from '../project';
import { renderProject, stemTrackIds, type PcmAudio } from '../render';
import { projectTempoPoints, secondsBetween } from '../tempo-map';
import { integratedLoudness } from '../dsp/loudness';
import { hearVoice, tuneVocal, trackTakes } from '../tune-vocal';
import { mixDown } from './align';
import { GENTLE, STRONG, type CleanReport } from './clean';
import { isMadeDevice, planVocalChain, VOCAL_STYLES, type VocalStyle } from './chain';
import { cleanTrack, doubleTrack, playsStraight, VocalToolError, type MadeAudio, type VocalTools } from './tracks';

export interface FinishOptions {
  style: VocalStyle;
  clean: 'off' | 'gentle' | 'strong';
  tune: boolean;
  polish: boolean;
  space: boolean;
  doubles: boolean;
}

export const finishDefaults = (style: VocalStyle): FinishOptions => ({ style, clean: 'gentle', tune: VOCAL_STYLES[style].tune, polish: true, space: true, doubles: false });

export interface FinishedVocal {
  project: DAWProject;
  made: MadeAudio[];
  notes: string[];
  /** The same few bars before and after, for listening back to back. */
  before: PcmAudio;
  after: PcmAudio;
  /** Loudness of the two, which should agree. */
  beforeLufs: number;
  afterLufs: number;
}

export function cleanNotes(reports: CleanReport[]): string[] {
  const out: string[] = [];
  const noise = reports.find((r) => r.noiseBefore !== null && r.noiseAfter !== null);
  if (noise) {
    const by = Math.round((noise.noiseBefore as number) - (noise.noiseAfter as number));
    if (by >= 2) out.push(`Background is ${by} dB quieter between phrases.`);
  } else out.push('No quiet gap to learn the background noise from, so noise was left alone.');
  const room = reports.find((r) => r.roomSeconds !== null);
  if (room) out.push(`Turned down the room: it was ringing for ${(room.roomSeconds as number).toFixed(1)} s.`);
  const breaths = reports.reduce((s, r) => s + r.breaths, 0);
  const pops = reports.reduce((s, r) => s + r.pops, 0);
  if (breaths) out.push(`${breaths} breath${breaths === 1 ? '' : 's'} softened.`);
  if (pops) out.push(`${pops} mic pop${pops === 1 ? '' : 's'} taken out.`);
  return out;
}

/** The busiest stretch of a track, up to about 12 seconds, starting on a beat. */
export function busiestSpan(p: DAWProject, trackId: string, audio: Map<string, PcmAudio>, seconds = 12): { startBeat: number; endBeat: number } {
  const map = projectTempoPoints(p);
  const clips = (p.tracks.find((t) => t.id === trackId)?.clips || []).filter((c) => c.type === 'audio' && c.audioBufferId && audio.has(c.audioBufferId));
  let best = { energy: -1, startBeat: clips[0]?.startBeat ?? 0 };
  for (const clip of clips) {
    const pcm = audio.get(clip.audioBufferId as string) as PcmAudio;
    const x = pcm.channels[0];
    for (let beat = 0; beat < Math.max(1, clip.lengthBeats - 4); beat += 4) {
      const from = Math.round(((clip.offset || 0) + secondsBetween(map, clip.startBeat, clip.startBeat + beat)) * pcm.sampleRate);
      const to = Math.min(x.length, from + seconds * pcm.sampleRate);
      let energy = 0;
      for (let i = Math.max(0, from); i < to; i += 16) energy += x[i] * x[i];
      if (energy > best.energy) best = { energy, startBeat: clip.startBeat + beat };
    }
  }
  const startBeat = Math.floor(best.startBeat);
  const beatsPerSecond = 4 / Math.max(0.1, secondsBetween(map, startBeat, startBeat + 4));
  return { startBeat, endBeat: startBeat + Math.max(4, Math.round(seconds * beatsPerSecond)) };
}

/**
 * The same bars with only the audio they use, so tuning a few seconds for a
 * listen doesn't tune the whole take. Clips that play the take in any other
 * way than straight keep all of it.
 */
export function onlySpan(p: DAWProject, trackId: string, audio: Map<string, PcmAudio>, span: { startBeat: number; endBeat: number }): { project: DAWProject; audio: Map<string, PcmAudio> } {
  const map = projectTempoPoints(p);
  const cut = new Map(audio);
  const tracks = p.tracks.map((t) => (t.id !== trackId ? t : {
    ...t,
    clips: t.clips.filter((c) => c.startBeat < span.endBeat && c.startBeat + c.lengthBeats > span.startBeat).map((c) => {
      const pcm = c.audioBufferId ? audio.get(c.audioBufferId) : undefined;
      if (!pcm || !playsStraight(c)) return c;
      // Start a couple of beats early, so the tuner and the compressors have settled by the time it's heard.
      const startBeat = Math.max(c.startBeat, span.startBeat - 2);
      const endBeat = Math.min(c.startBeat + c.lengthBeats, span.endBeat + 1);
      const from = Math.round(((c.offset || 0) + secondsBetween(map, c.startBeat, startBeat)) * pcm.sampleRate);
      const to = Math.min(pcm.channels[0].length, from + Math.ceil(secondsBetween(map, startBeat, endBeat) * pcm.sampleRate));
      if (to <= from) return c;
      const id = `${c.audioBufferId}:${from}-${to}`;
      if (!cut.has(id)) cut.set(id, { sampleRate: pcm.sampleRate, channels: pcm.channels.map((ch) => ch.slice(from, to)) });
      return { ...c, audioBufferId: id, offset: 0, startBeat, lengthBeats: endBeat - startBeat, fadeIn: startBeat > c.startBeat ? 0 : c.fadeIn, fadeOut: endBeat < c.startBeat + c.lengthBeats ? 0 : c.fadeOut };
    }),
  }));
  return { project: { ...p, tracks }, audio: cut };
}

export async function finishVocal(p: DAWProject, trackId: string, audio: Map<string, PcmAudio>, o: FinishOptions, tools: VocalTools = {}): Promise<FinishedVocal> {
  const render = tools.render ?? renderProject;
  const say = (label: string, f: number) => tools.onProgress?.(label, f);
  const start = p.tracks.find((t) => t.id === trackId);
  if (!start || start.type !== 'audio') throw new VocalToolError('Pick a recorded vocal track first.');
  if (!trackTakes(start, audio).length) throw new VocalToolError(start.comp?.length ? 'Flatten the comp first, then finish the vocal.' : 'Record or drop a vocal on this track first.');
  const heard = new Map(audio);
  const made: MadeAudio[] = [];
  const notes: string[] = [];
  let next = p;
  const keep = (items: MadeAudio[]) => { for (const m of items) { heard.set(m.id, m.pcm); made.push(m); } };

  if (o.clean !== 'off') {
    const r = await cleanTrack(next, trackId, heard, o.clean === 'strong' ? STRONG : GENTLE, { ...tools, onProgress: (l, f) => say(l, 0.4 * f) });
    keep(r.made);
    next = r.project;
    notes.push(...cleanNotes(r.reports));
  }

  say('Listening to the voice', 0.42);
  const track = () => next.tracks.find((t) => t.id === trackId)!;
  const setChain = (chain: typeof start.effectChain) => { next = { ...next, tracks: next.tracks.map((t) => (t.id === trackId ? { ...t, role: 'vocal', effectChain: chain } : t)) }; };
  const longest = trackTakes(track(), heard)[0].pcm;
  const sung = o.polish || o.tune ? await hearVoice(longest, tools.signal) : [];
  const plan = planVocalChain({ mono: mixDown(longest.channels), sampleRate: longest.sampleRate, sung }, o.style, next, o);
  setChain([...track().effectChain.filter((e) => !isMadeDevice(e)), ...(o.polish || o.space ? plan.devices : [])]);

  if (o.tune) {
    const t = tuneVocal(next, trackId, heard, 'natural');
    if (t.ok) {
      next = t.project;
      notes.push(t.keySource === 'chromatic' ? 'Tuned gently to the nearest note.' : `Tuned gently to ${t.key} ${t.scale}${t.keySource === 'detected' ? ', the key it’s sung in' : ''}.`);
    }
  }
  notes.push(...plan.notes);

  // ── same loudness out as in ──
  const span = busiestSpan(next, trackId, heard);
  const solo = (q: DAWProject): DAWProject => ({ ...q, masterBus: { ...q.masterBus, inserts: [], volume: 0 }, tracks: q.tracks.map((t) => ({ ...t, solo: false, mute: t.id === trackId ? false : t.mute, duck: t.id === trackId ? undefined : t.duck })) });
  const listen = (q: DAWProject) => { const part = onlySpan(solo(q), trackId, heard, span); return render(part.project, part.audio, { sampleRate: 44100, ...span, tailSec: 0.5, keepSpan: true, onlyTrackIds: stemTrackIds(q, trackId), bypassMastering: true, signal: tools.signal }); };
  say('Matching the loudness', 0.6);
  const before = await listen(p);
  const beforeLufs = integratedLoudness(before.channels, before.sampleRate);
  let after = await listen(next);
  let afterLufs = integratedLoudness(after.channels, after.sampleRate);
  if (plan.devices.length && Number.isFinite(beforeLufs) && Number.isFinite(afterLufs)) {
    const gain = Math.round(Math.max(-24, Math.min(24, beforeLufs - afterLufs)) * 10) / 10;
    setChain([...track().effectChain, effect('utility', 'Vocal level', { gain, invertL: 0, invertR: 0, mono: 0, swap: 0 }, 1, 'vx-out')]);
    const k = Math.pow(10, gain / 20);
    after = { ...after, channels: after.channels.map((c) => c.map((v) => v * k)) };
    afterLufs += gain;
  }

  if (o.doubles) {
    const r = await doubleTrack(next, trackId, heard, { ...tools, onProgress: (l, f) => say(l, 0.8 + 0.2 * f) });
    keep(r.made);
    next = r.project;
    notes.push('Two quiet doubles added, left and right, on their own tracks.');
  }
  say('Done', 1);
  // Only what the song still points at: the doubles may have been the only use of something.
  return { project: next, made: made.filter((m) => next.audioAssets?.[m.id]), notes, before, after, beforeLufs, afterLufs };
}
