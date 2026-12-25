/**
 * Hearing a sound before it goes in the song. Parts and instruments play on
 * their own small engine, in the song's key and tempo; if the song is already
 * playing, a part comes in on the next bar so you hear it in place.
 */

import type { DAWProject, DAWTrack } from '../types';
import { StudioEngine } from '../playback-engine';
import { createMidiClip, createProject, createTrack, newId, projectEndBeat } from '../project';
import { bpmAt, projectTempoPoints, beatsPerBar, secondsFromBeat } from '../tempo-map';
import { nextBarBeat } from '../scheduler';
import { isDrumInstrument } from '../presets';
import { grooveScale, groovePart, grooveSet, tempoFor, trackForPart } from './parts';
import { recordedInstrument } from './recorded';
import { effectAudio } from './effects';
import { renderStockSound } from '../stock-sounds';
import type { PcmAudio } from '../render';

export type PreviewItem = { kind: 'part'; id: string } | { kind: 'set'; id: string } | { kind: 'instrument'; id: string } | { kind: 'stock'; id: string } | { kind: 'effect'; id: string } | { kind: 'session'; id: string };
/** A whole song to listen to, and the audio it needs. */
export interface PreviewSession { project: DAWProject; audio: Map<string, PcmAudio>; fromBeat: number }
export interface PreviewState { key: string; loading: boolean; error?: string }

export const previewKey = (i: PreviewItem) => `${i.kind}:${i.id}`;
type PhraseItem = Exclude<PreviewItem, { kind: 'stock' } | { kind: 'effect' } | { kind: 'session' }>;

const frame = (song: DAWProject, bpm: number): DAWProject => ({
  ...createProject('Preview'),
  id: 'preview', bpm, key: song.key, scale: song.scale, scaleMask: song.scaleMask, synthPresets: song.synthPresets,
  transport: { ...createProject('Preview').transport, swing: song.transport.swing || 0, loopEnabled: false },
});

/** A one-song project that plays a part, a whole set, or a short phrase on an instrument. */
export function previewProject(item: PhraseItem, song: DAWProject, bpm: number): { project: DAWProject; beats: number; loop: boolean } {
  let p = frame(song, bpm);
  if (item.kind !== 'instrument') {
    const kinds = ['drums', 'drums2', 'bass', 'keys', 'lead'] as const;
    const parts = (item.kind === 'part' ? [groovePart(item.id)] : kinds.map((k) => groovePart(`${item.id}:${k}`))).flatMap((x) => (x ? [x] : []));
    const bars = Math.max(1, ...parts.map((x) => x.bars));
    for (const part of parts) {
      const { track, pattern } = trackForPart(part, p, 0, bars * 4);
      p = { ...p, tracks: [...p.tracks, track], drumPatterns: pattern ? { ...(p.drumPatterns || {}), [pattern.id]: pattern } : p.drumPatterns };
    }
    return { project: { ...p, transport: { ...p.transport, loopEnabled: true, loopStart: 0, loopEnd: bars * 4 } }, beats: bars * 4, loop: true };
  }
  const drums = isDrumInstrument(item.id);
  const track = createTrack(drums ? 'drums' : 'instrument', 1, { instrumentId: item.id, name: 'Preview' });
  const { notes, beats } = drums ? drumPhrase(item.id) : phraseFor(item.id, song, bpm);
  return { project: { ...p, tracks: [...p.tracks, { ...track, clips: [createMidiClip(track, 0, beats, notes)] } as DAWTrack] }, beats: beats + (bpm / 60) * 1.4, loop: false };
}

const note = (pitch: number, startBeat: number, lengthBeats: number, velocity: number) => ({ id: newId('n'), pitch, startBeat, lengthBeats, velocity, channel: 0 });

function drumPhrase(id: string) {
  const hands = id === 'drums:kit-hands';
  const film = id === 'drums:kit-cinematic';
  const hits: Array<[number, number, number]> = hands
    ? [[36, 0, 110], [63, 0.5, 90], [63, 0.75, 100], [64, 1, 100], [38, 1.5, 96], [36, 2, 108], [60, 2.5, 96], [61, 2.75, 90], [56, 3, 80], [70, 0, 80], [70, 1, 80], [70, 2, 80], [70, 3, 80]]
    : film
      ? [[36, 0, 120], [41, 0.75, 90], [41, 1, 100], [45, 1.5, 110], [36, 2, 118], [38, 2.5, 100], [38, 2.75, 108], [36, 3, 124], [49, 3, 110]]
      : [[36, 0, 116], [42, 0, 90], [42, 0.5, 70], [38, 1, 110], [42, 1, 90], [42, 1.5, 70], [36, 1.75, 96], [36, 2, 104], [42, 2, 90], [42, 2.5, 70], [38, 3, 112], [42, 3, 90], [46, 3.5, 92]];
  return { notes: hits.map(([p, b, v]) => note(p, b, 0.4, v)), beats: 4 };
}

function phraseFor(id: string, song: DAWProject, bpm: number) {
  const inst = recordedInstrument(id);
  const family = inst?.family || '';
  const low = family === 'basses' || /bass|sub|808/i.test(id);
  const held = ['atmos'].includes(family) || /pad|organ|strings|choir|drone/.test(id);
  const minor = !/maj/i.test(song.scale || 'minor');
  const { root, steps } = grooveScale(song, minor ? 'minor' : 'major');
  const home = inst?.home ?? (low ? 36 : 60);
  let base = root;
  while (base < home - 6) base += 12;
  const at = (step: number) => base + steps[(step - 1) % 7] + 12 * Math.floor((step - 1) / 7);
  // About three seconds whatever the tempo, so fast songs don't rush the phrase.
  const u = Math.max(0.25, Math.round((bpm / 60) * 0.32 * 4) / 4);
  if (held) return { notes: [1, 3, 5].map((s) => note(at(s), 0, u * 8, 88)), beats: u * 8 };
  if (low) return { notes: [[1, 0, 2], [5, 2, 1], [8, 3, 1], [7, 4, 1], [5, 5, 1], [1, 6, 2]].map(([s, b, l]) => note(at(s), b * u, l * u * 0.92, 102)), beats: u * 8 };
  const run = [[1, 0, 78], [3, 1, 86], [5, 2, 94], [8, 3, 104], [5, 4, 84]].map(([s, b, v]) => note(at(s), b * u, u * 0.95, v));
  return { notes: [...run, ...[1, 3, 5].map((s) => note(at(s), 5 * u, u * 3, 92))], beats: u * 8 };
}

/** Plays one thing at a time. */
export class PreviewPlayer {
  state: PreviewState | null = null;
  private engine: StudioEngine | null = null;
  private file: AudioBufferSourceNode | null = null;
  private listeners = new Set<() => void>();
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private main: () => StudioEngine, private make: (ctx: AudioContext) => StudioEngine = (ctx) => new StudioEngine(ctx)) {}

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  snapshot = (): PreviewState | null => this.state;
  private set(s: PreviewState | null): void { this.state = s; this.listeners.forEach((l) => l()); }

  stop(): void {
    this.turn++;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.engine?.stop();
    const file = this.file;
    this.file = null;
    if (file) { try { file.stop(); } catch { /* already ended */ } }
    if (this.state) this.set(null);
  }

  async play(item: PreviewItem, load?: () => Promise<PreviewSession>): Promise<void> {
    this.stop();
    const turn = this.turn;
    const key = previewKey(item);
    this.set({ key, loading: true });
    const main = this.main();
    const project = main.song ?? createProject('Preview');
    try {
      await main.resume();
      if (item.kind === 'stock' || item.kind === 'effect') {
        const { ctx } = main;
        const r = item.kind === 'effect' ? await effectAudio(ctx, item.id) : renderStockSound(item.id, ctx.sampleRate);
        if (turn !== this.turn) return;
        if (!r) throw new Error('That sound could not be made.');
        const buf = ctx.createBuffer(r.channels.length, r.channels[0].length, r.sampleRate);
        r.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = 0.7; // about -3 dB, so auditions sit near the mix level instead of at full scale
        src.connect(g).connect(ctx.destination);
        src.onended = () => { if (this.file === src) this.stop(); };
        this.file = src;
        src.start();
        this.set({ key, loading: false });
        return;
      }
      this.engine ??= this.make(main.ctx);
      if (item.kind === 'session') {
        if (!load) throw new Error('That session could not be opened.');
        const song = await load();
        if (turn !== this.turn) return;
        song.audio.forEach((a, id) => this.engine!.setAudio(id, a));
        this.engine.setProject({ ...song.project, transport: { ...song.project.transport, loopEnabled: false } });
        await this.engine.ready();
        if (turn !== this.turn) return;
        await this.engine.play(song.fromBeat);
        if (turn !== this.turn) { this.engine.stop(); return; }
        this.set({ key, loading: false });
        const map = projectTempoPoints(song.project);
        this.timer = setTimeout(() => { if (turn === this.turn) this.stop(); }, (secondsFromBeat(map, projectEndBeat(song.project)) - secondsFromBeat(map, song.fromBeat)) * 1000 + 1200);
        return;
      }
      const songBpm = bpmAt(projectTempoPoints(project), Math.max(0, main.getBeat()));
      const bpm = tempoFor(project, songBpm, item.kind === 'set' ? grooveSet(item.id) : item.kind === 'part' ? groovePart(item.id)?.set : undefined);
      const made = previewProject(item, project, bpm);
      this.engine.setProject(made.project);
      await this.engine.ready();
      if (turn !== this.turn) return;
      if (this.engine.soundStatus.failed.length) throw new Error(`${this.engine.soundStatus.failed[0]} didn't load. Check your connection and try again.`);
      // Parts join a playing song on its next bar; an instrument phrase just plays.
      let at: number | undefined;
      if (item.kind !== 'instrument' && main.transportState === 'playing') {
        const bpb = beatsPerBar(project.timeSignature);
        let bar = nextBarBeat(main.getBeat() + 0.1, bpb);
        while (main.timeAtBeat(bar) < main.ctx.currentTime + 0.08) bar += bpb;
        at = main.timeAtBeat(bar);
      }
      await this.engine.play(0, { at });
      if (turn !== this.turn) { this.engine.stop(); return; }
      this.set({ key, loading: false });
      if (!made.loop) this.timer = setTimeout(() => { if (turn === this.turn) this.stop(); }, ((made.beats * 60) / bpm) * 1000 + 200);
    } catch (e) {
      if (turn !== this.turn) return;
      this.set({ key, loading: false, error: e instanceof Error ? e.message : 'That sound could not be played.' });
    }
  }

  /** Where the preview is, in beats, and how loud. For needles and playheads. */
  beat(): number { return this.engine && this.state && !this.state.loading ? this.engine.getBeat() : 0; }
  levelDb(): number { return this.engine && this.state && !this.state.loading ? this.engine.masterRmsDb() : -Infinity; }

  dispose(): void { this.stop(); this.engine?.dispose(); this.engine = null; this.listeners.clear(); }
}
