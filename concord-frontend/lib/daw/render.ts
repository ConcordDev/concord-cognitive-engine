/**
 * Offline render + export. Uses the same ProjectGraph and event collector as
 * live playback, so the bounce matches what you hear. Output is 32-bit float
 * until the final encode (WAV 16/24 PCM with TPDF dither, WAV 32-bit float,
 * or FLAC 16/24).
 */

import type { DAWProject } from './types';
import { ProjectGraph } from './graph';
import { collectEvents } from './scheduler';
import { projectEndBeat } from './project';
import { encodeWav } from './wav';
import { encodeFlac } from './flac';
import { measureLoudness, type LoudnessReport } from './dsp/loudness';
import { masterToTarget, preventClipping } from './dsp/limiter';
import { encodeMp3OffThread, mp3Blob, type Mp3Bitrate, type Mp3Tags } from './mp3-encode';
import { beatsPerBar, bpmAt, isConstantTempo, projectTempoPoints, renderClickTrack, secondsBetween } from './tempo-map';
import { preparePitchExportAsync } from './dsp/pitch/settings';
import { applyBufferOverrides, bakePitchEdits } from './dsp/pitch/editor';
import { bakeClipPlayback } from './clip-edit';
import { soundStore } from './sounds/bank';
import { prepareNotes, preparePads, recordedNames } from './sounds/prepare';

export interface PcmAudio {
  channels: Float32Array[];
  sampleRate: number;
}

export interface RenderOptions {
  sampleRate?: number;
  startBeat?: number;
  endBeat?: number;
  tailSec?: number;
  /**
   * Keep the whole startBeat..endBeat span even where it ends in silence, so a
   * loop render is exactly the loop's length. Only the tail after it is trimmed.
   */
  keepSpan?: boolean;
  onlyTrackIds?: string[] | null;
  bypassMastering?: boolean;
  /** Override for tests. */
  createContext?: (channels: number, length: number, sampleRate: number) => OfflineAudioContext;
  /** Mix a click impulse at every beat (offline metronome / tests). */
  includeClicks?: boolean;
  signal?: AbortSignal;
}

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

function defaultContext(channels: number, length: number, sampleRate: number): OfflineAudioContext {
  const W = globalThis as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  const C = W.OfflineAudioContext || W.webkitOfflineAudioContext;
  if (!C) throw new Error('This browser cannot render audio offline.');
  return new C(channels, length, sampleRate);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const e = new Error('Export cancelled');
    e.name = 'AbortError';
    throw e;
  }
}

export async function renderProject(project: DAWProject, audio: Map<string, PcmAudio>, opts: RenderOptions = {}): Promise<PcmAudio> {
  throwIfAborted(opts.signal);
  // Pitch Editor first (derived dry-source replacement), then Pitch Correct,
  // so export matches live playback of the derived buffer through the device.
  const edited = bakePitchEdits(project, audio);
  const editedAudio = new Map(audio);
  for (const [id, pcm] of edited.produced) editedAudio.set(id, pcm);
  const played = bakeClipPlayback(project, editedAudio, edited.overrides);
  for (const [id, pcm] of played.produced) editedAudio.set(id, pcm);
  // Async: the pitch/formant DSP yields to the event loop between slices (and honours opts.signal).
  const prepared = await preparePitchExportAsync(applyBufferOverrides(project, played.overrides), editedAudio, { signal: opts.signal });
  const song = prepared.project;
  const clips = prepared.audio;
  const sampleRate = opts.sampleRate || song.sampleRate || 48000;
  const start = Math.max(0, opts.startBeat ?? 0);
  const end = Math.max(start + 1, opts.endBeat ?? Math.max(4, projectEndBeat(song)));
  const map = projectTempoPoints(song);
  const constant = isConstantTempo(map);
  const spb = 60 / map[0].bpm;
  const tail = opts.tailSec ?? 2.5;
  const span = constant ? (end - start) * spb : secondsBetween(map, start, end);
  const frames = Math.ceil((span + tail) * sampleRate);
  const ctx = (opts.createContext || defaultContext)(2, frames, sampleRate);
  const graph = new ProjectGraph(ctx, { destination: ctx.destination, onlyTrackIds: opts.onlyTrackIds, bypassMastering: opts.bypassMastering });
  for (const [id, a] of clips) {
    const buf = ctx.createBuffer(a.channels.length, a.channels[0].length, a.sampleRate);
    a.channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    graph.setBuffer(id, buf);
  }
  graph.sync(song);
  const bpb = beatsPerBar(song.timeSignature);
  graph.applyAutomation(song, start, end, (beat) => (constant ? (beat - start) * spb : secondsBetween(map, start, beat)));
  const events = collectEvents(start, end, {
    tracks: song.tracks,
    beatsPerBar: bpb,
    bpm: map[0].bpm,
    tempo: map,
    metronome: false,
    mode: 'arrange',
    swing: song.transport.swing || 0,
    drumPatterns: song.drumPatterns,
  }, { catchUp: true });
  // Recorded instruments load before anything is scheduled, so no note is missing from the file.
  try {
    await prepareNotes(ctx, soundStore(), song, events.flatMap((ev) => (ev.kind === 'note' ? [ev] : [])));
    await preparePads(ctx, song);
  } catch (e) {
    throwIfAborted(opts.signal);
    throw new Error(`Could not load ${recordedNames(song).join(' or ') || 'a sound on your drum pads'}. Check your connection and export again.`, { cause: e });
  }
  throwIfAborted(opts.signal);
  const cues: Array<[time: number, place: () => void]> = [];
  for (const ev of events) {
    if (ev.kind === 'click') continue;
    const t = constant ? (ev.beat - start) * spb : secondsBetween(map, start, ev.beat);
    const evSpb = constant ? spb : 60 / bpmAt(map, ev.beat);
    cues.push([t, () => graph.schedule(ev, t, evSpb)]);
  }
  scheduleAsItGoes(ctx, cues, span + tail, opts.signal);
  const rendered = await ctx.startRendering();
  let channels = Array.from({ length: rendered.numberOfChannels }, (_, i) => new Float32Array(rendered.getChannelData(i)));
  if (opts.includeClicks) {
    const clicks = renderClickTrack(map, { fromBeat: start, toBeat: end, beatsPerBar: bpb, sampleRate });
    channels = channels.map((ch) => {
      const next = new Float32Array(ch);
      const n = Math.min(next.length, clicks.samples.length);
      for (let i = 0; i < n; i++) if (clicks.samples[i]) next[i] += clicks.samples[i];
      return next;
    });
  }
  return { channels: trimTail(channels, opts.keepSpan ? Math.ceil(span * sampleRate) : 0), sampleRate };
}

const WINDOW_SEC = 4;
const AHEAD_SEC = 1;

/**
 * Hand the renderer its notes a few seconds at a time. Given a whole song at
 * once it mixes every future note on every step, so a song twice as long took
 * four times as long. Browsers that can't pause an offline render get it all
 * up front, as before; the audio is the same either way.
 */
function scheduleAsItGoes(ctx: OfflineAudioContext, cues: Array<[time: number, place: () => void]>, seconds: number, signal?: AbortSignal): void {
  cues.sort((a, b) => a[0] - b[0]);
  let next = 0;
  const placeUntil = (t: number) => { while (next < cues.length && cues[next][0] < t) cues[next++][1](); };
  if (typeof ctx.suspend !== 'function' || typeof ctx.resume !== 'function' || seconds <= WINDOW_SEC * 2) { placeUntil(Infinity); return; }
  placeUntil(WINDOW_SEC + AHEAD_SEC);
  for (let at = WINDOW_SEC; at < seconds; at += WINDOW_SEC) {
    void ctx.suspend(at).then(() => {
      // Cancelled: stop adding notes and let the rest run out as silence.
      if (!signal?.aborted) placeUntil(at + WINDOW_SEC + AHEAD_SEC);
      return ctx.resume();
    }).catch(() => placeUntil(Infinity));
  }
}

/**
 * Drop trailing digital silence (keeps reverb tails, removes the unused part of the tail window).
 * Never cuts below `minFrames`, so a kept span stays whole.
 */
export function trimTail(channels: Float32Array[], minFrames = 0, threshold = 1e-5): Float32Array[] {
  let last = 0;
  for (const ch of channels) for (let i = ch.length - 1; i > last; i--) if (Math.abs(ch[i]) > threshold) { last = i; break; }
  const keep = Math.min(channels[0].length, Math.max(last + 2048, minFrames));
  return channels.map((c) => c.slice(0, keep));
}

export type ExportFormat = 'wav' | 'flac' | 'mp3';

export interface ExportOptions {
  format: ExportFormat;
  bitDepth: 16 | 24 | 32;
  sampleRate: number;
  /** CBR bitrate. Ignored unless format is mp3. */
  bitrate?: Mp3Bitrate;
  /** ID3 tags. Written for MP3 only. */
  tags?: Mp3Tags;
  /** Loudness target; null = no loudness normalization (only clip protection). */
  target: { lufs: number; ceilingDb: number } | null;
  stems: boolean;
  /**
   * 'wet' (default) renders each stem through its own effects and sends, as heard.
   * 'dry' renders the raw track: no insert effects and no sends, for mixing elsewhere.
   */
  stemMode?: 'wet' | 'dry';
  /** Export only this beat range (e.g. the loop). Null or missing = the whole song. */
  range?: { startBeat: number; endBeat: number } | null;
  signal?: AbortSignal;
  onProgress?: (label: string, fraction: number) => void;
}

/** Sample rates the export offers. MP3 is limited to the first two by the encoder. */
export const EXPORT_SAMPLE_RATES = [44100, 48000, 88200, 96000] as const;
export const MP3_SAMPLE_RATES = [44100, 48000] as const;

/** The export range for the project's loop, or null when the loop is empty. */
export function loopRange(project: DAWProject): { startBeat: number; endBeat: number } | null {
  const { loopStart, loopEnd } = project.transport;
  if (!Number.isFinite(loopStart) || !Number.isFinite(loopEnd) || loopEnd - loopStart < 0.25) return null;
  return { startBeat: Math.max(0, loopStart), endBeat: loopEnd };
}

/** "bars 5-8" for a range, counting bars from 1. */
export function rangeLabel(project: DAWProject, range: { startBeat: number; endBeat: number }): string {
  const bpb = beatsPerBar(project.timeSignature);
  const from = Math.floor(range.startBeat / bpb) + 1;
  const to = Math.max(from, Math.ceil(range.endBeat / bpb));
  return from === to ? `bar ${from}` : `bars ${from}-${to}`;
}

/**
 * The project as a dry stem render sees it: the chosen track with no inserts,
 * no sends, and sent straight to the master instead of through a bus.
 */
export function dryTrackProject(project: DAWProject, trackId: string): DAWProject {
  return {
    ...project,
    tracks: project.tracks.map((x) => (x.id === trackId ? { ...x, effectChain: [], sendLevels: {}, sendPre: {}, outputTarget: 'master' } : x)),
  };
}

/**
 * Tracks a stem must let through so it sounds as heard: the track itself, the
 * buses it is routed into (a group bus would otherwise silence it) and, for a
 * wet stem, the buses it sends to, so its reverb and delay returns are in it.
 * Only this track feeds those buses during the render, so no other track leaks in.
 */
export function stemTrackIds(project: DAWProject, trackId: string, mode: 'wet' | 'dry' = 'wet'): string[] {
  const byId = new Map(project.tracks.map((t) => [t.id, t]));
  const out = new Set<string>([trackId]);
  const queue = [trackId];
  while (queue.length) {
    const t = byId.get(queue.shift() as string);
    if (!t) continue;
    const next = [t.outputTarget, ...(mode === 'wet' ? Object.keys(t.sendLevels || {}) : [])];
    for (const id of next) {
      const bus = id ? byId.get(id) : undefined;
      if (bus && bus.type === 'bus' && !out.has(bus.id)) { out.add(bus.id); queue.push(bus.id); }
    }
  }
  return [...out];
}

/** Pad every file's channels with silence to the same length, so stems line up in another DAW. */
export function padToLength(audio: PcmAudio, frames: number): PcmAudio {
  if (audio.channels[0]?.length >= frames) return audio;
  return {
    sampleRate: audio.sampleRate,
    channels: audio.channels.map((c) => { const n = new Float32Array(frames); n.set(c); return n; }),
  };
}

export interface ExportFile {
  name: string;
  blob: Blob;
  report: LoudnessReport;
}

export interface ExportResult {
  mix: ExportFile;
  stems: ExportFile[];
  gainDb: number;
  limiterDb: number;
}

async function encode(audio: PcmAudio, o: ExportOptions): Promise<Blob> {
  throwIfAborted(o.signal);
  if (o.format === 'mp3') {
    const bytes = await encodeMp3OffThread({
      channels: audio.channels,
      sampleRate: audio.sampleRate,
      bitrate: o.bitrate || 320,
      tags: o.tags,
      signal: o.signal,
      onProgress: (f) => o.onProgress?.('Encoding MP3', f),
    });
    return mp3Blob(bytes);
  }
  if (o.format === 'flac') {
    const bd = o.bitDepth === 16 ? 16 : 24;
    return new Blob([encodeFlac(audio.channels, audio.sampleRate, { bitDepth: bd, dither: true }) as Uint8Array<ArrayBuffer>], { type: 'audio/flac' });
  }
  return new Blob([encodeWav(audio.channels, audio.sampleRate, { bitDepth: o.bitDepth, dither: o.bitDepth !== 32 })], { type: 'audio/wav' });
}

const safeName = (s: string) => (s || 'Untitled').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'Untitled';

export async function exportProject(project: DAWProject, audio: Map<string, PcmAudio>, o: ExportOptions): Promise<ExportResult> {
  const ext = o.format === 'flac' ? 'flac' : o.format === 'mp3' ? 'mp3' : 'wav';
  const range = o.range && o.range.endBeat > o.range.startBeat ? o.range : null;
  const base = safeName(range ? `${project.title} ${rangeLabel(project, range)}` : project.title);
  // A loop or range render keeps its full length, silent bars included, so the
  // file loops cleanly and its loudness is measured over the whole range.
  const span = range ? { startBeat: range.startBeat, endBeat: range.endBeat, keepSpan: true } : {};
  o.onProgress?.('Rendering mix', 0.05);
  const raw = await renderProject(project, audio, { sampleRate: o.sampleRate, signal: o.signal, ...span });
  let gainDb = 0;
  let limiterDb = 0;
  let mixAudio: PcmAudio = raw;
  if (o.target) {
    o.onProgress?.('Mastering to target', 0.4);
    const m = masterToTarget(raw.channels, raw.sampleRate, o.target);
    mixAudio = { channels: m.channels, sampleRate: raw.sampleRate };
    gainDb = m.gainDb;
    limiterDb = m.maxReductionDb;
  } else if (o.format === 'mp3' || o.bitDepth !== 32) {
    const pc = preventClipping(raw.channels, raw.sampleRate, -0.1);
    mixAudio = { channels: pc.channels, sampleRate: raw.sampleRate };
    limiterDb = -pc.trimDb;
  }
  o.onProgress?.(o.format === 'mp3' ? 'Encoding MP3' : 'Encoding', 0.55);
  const mix: ExportFile = { name: `${base}.${ext}`, blob: await encode(mixAudio, o), report: measureLoudness(mixAudio.channels, mixAudio.sampleRate) };

  const stems: ExportFile[] = [];
  if (o.stems) {
    const dry = o.stemMode === 'dry';
    const tracks = project.tracks.filter((t) => t.type !== 'master' && t.clips.length);
    const rendered: { t: typeof tracks[number]; s: PcmAudio }[] = [];
    for (let i = 0; i < tracks.length; i++) {
      throwIfAborted(o.signal);
      const t = tracks[i];
      o.onProgress?.(`Stem: ${t.name}`, 0.6 + (0.3 * i) / tracks.length);
      const source = dry ? dryTrackProject(project, t.id) : project;
      const solo = { ...source, tracks: source.tracks.map((x) => ({ ...x, solo: false, mute: x.id === t.id ? false : x.mute })) };
      const s = await renderProject(solo, audio, { sampleRate: o.sampleRate, onlyTrackIds: stemTrackIds(source, t.id, o.stemMode), bypassMastering: true, signal: o.signal, ...span });
      rendered.push({ t, s });
    }
    // Every stem starts at the same beat; pad them to one length so they also end together.
    const frames = Math.max(raw.channels[0]?.length || 0, ...rendered.map((r) => r.s.channels[0]?.length || 0));
    for (let i = 0; i < rendered.length; i++) {
      throwIfAborted(o.signal);
      const { t } = rendered[i];
      let s = padToLength(rendered[i].s, frames);
      if (o.format !== 'mp3' && o.bitDepth !== 32) s = { channels: preventClipping(s.channels, s.sampleRate, -0.1).channels, sampleRate: s.sampleRate };
      o.onProgress?.(`Encoding stem: ${t.name}`, 0.9 + (0.08 * i) / rendered.length);
      const stemTags = o.tags ? { ...o.tags, title: `${o.tags.title || base} — ${t.name}` } : undefined;
      const suffix = dry ? '_dry' : '';
      stems.push({ name: `${base}_${String(i + 1).padStart(2, '0')}_${safeName(t.name)}${suffix}.${ext}`, blob: await encode(s, { ...o, tags: stemTags }), report: measureLoudness(s.channels, s.sampleRate) });
    }
  }
  o.onProgress?.('Done', 1);
  return { mix, stems, gainDb, limiterDb };
}
