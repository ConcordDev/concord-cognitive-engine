/**
 * Live playback engine for Concord Studio.
 *
 * One AudioContext, one ProjectGraph, one LookaheadScheduler. React never
 * re-renders on the audio clock: the UI reads `getBeat()` from a
 * requestAnimationFrame loop (see components/studio/daw/Playhead).
 */

import { LiveSounds, type SoundStatus } from './sounds/live';
import type { DAWProject } from './types';
import { getAudioContext } from './engine';
import { ProjectGraph } from './graph';
import { LookaheadScheduler, nextBarBeat, type CollectSource, type LaunchedClip } from './scheduler';
import { beatsPerBar, projectTempoPoints, secondsBetween } from './tempo-map';

import type { PcmAudio } from './render';
import { bakePitchEdits } from './dsp/pitch/editor';
import { bakeClipPlayback } from './clip-edit';
import { correlation } from './dsp/live-loudness';
import { REF_MAX_BYTES, ReferencePlayer, type ReferenceControl, type ReferenceInfo } from './reference';

export interface MasterLoudnessReading {
  integratedLufs: number;
  truePeakDbtp: number;
  /** Last 400 ms. */
  momentaryLufs: number;
  /** Last 3 s. */
  shortTermLufs: number;
  /** Loudness range (LU) over the current play. */
  rangeLu: number;
}

export type TransportState = 'stopped' | 'playing' | 'counting-in';
type Listener = () => void;

const PEAK_BUF = new Float32Array(1024);

function peakDb(an: AnalyserNode | null | undefined): number {
  if (!an) return -120;
  const buf = PEAK_BUF.length >= an.fftSize ? PEAK_BUF.subarray(0, an.fftSize) : new Float32Array(an.fftSize);
  an.getFloatTimeDomainData(buf as Float32Array<ArrayBuffer>);
  let m = 0;
  for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > m) m = a; }
  return m > 1e-6 ? 20 * Math.log10(m) : -120;
}

/** RMS level of an analyser's current window, in dBFS (−120 when silent or missing). */
function rmsDbOf(an: AnalyserNode | null | undefined): number {
  if (!an) return -120;
  const buf = PEAK_BUF.length >= an.fftSize ? PEAK_BUF.subarray(0, an.fftSize) : new Float32Array(an.fftSize);
  an.getFloatTimeDomainData(buf as Float32Array<ArrayBuffer>);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / Math.max(1, buf.length));
  return rms > 1e-8 ? 20 * Math.log10(rms) : -120;
}

export class StudioEngine {
  readonly ctx: AudioContext;
  readonly graph: ProjectGraph;
  private scheduler: LookaheadScheduler;
  private project: DAWProject | null = null;
  private mode: 'arrange' | 'session' = 'arrange';
  private launched: Record<string, LaunchedClip | undefined> = {};
  private state: TransportState = 'stopped';
  private startBeat = 0;
  private lastStopBeat = 0;
  private countInBeats = 0;
  private metronome = false;
  private noLoop = false;
  /** Counts plays and stops, so a play still waiting for its sounds gives way to whatever came after it. */
  private turn = 0;
  private audition: { trackId: string; takeId: string } | null = null;
  private clipBuffers: Record<string, string> = {};
  private bakingPitch = false;
  private listeners = new Set<Listener>();
  private loaded = new Map<string, PcmAudio>();
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  /** The mix on its way to the speakers; muted while the reference (B) plays. */
  readonly mixOut: GainNode;
  /** Reference track for A/B. Session only, never saved or exported. */
  readonly reference: ReferencePlayer;
  private refMeasuredAt = 0;
  private readonly sounds = new LiveSounds(() => this.ctx, () => this.emit());

  constructor(ctx: AudioContext = getAudioContext()) {
    this.ctx = ctx;
    this.mixOut = ctx.createGain();
    this.mixOut.connect(ctx.destination);
    this.reference = new ReferencePlayer(ctx, ctx.destination, this.mixOut);
    this.graph = new ProjectGraph(ctx, { destination: this.mixOut, clickDestination: ctx.destination, analysers: true, pitchCompensate: true });
    this.scheduler = new LookaheadScheduler({
      getSource: () => this.source(),
      onEvent: (ev, time, spb) => {
        if (ev.kind !== 'click' && ev.beat >= 0 && this.state === 'counting-in') { this.state = 'playing'; this.emit(); }
        this.graph.schedule(ev, time, spb);
      },
      onWindow: (from, to, timeAt) => {
        this.graph.applyAutomation(this.project, from, to, timeAt);
        this.tickReference();
      },
      clock: {
        now: () => this.ctx.currentTime,
        setInterval: (fn, ms) => setInterval(fn, ms),
        clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
      },
      loop: () => {
        const t = this.project?.transport;
        return { enabled: this.mode === 'arrange' && !this.noLoop && !!t?.loopEnabled, start: t?.loopStart ?? 0, end: t?.loopEnd ?? 0 };
      },
    });
  }

  private source(): CollectSource {
    const p = this.project;
    return {
      tracks: p?.tracks || [],
      beatsPerBar: beatsPerBar(p?.timeSignature),
      bpm: p?.bpm || 120,
      tempo: p ? projectTempoPoints(p) : undefined,
      metronome: this.metronome,
      mode: this.mode,
      launched: this.launched,
      audition: this.audition,
      bufferOverrides: this.clipBuffers,
      swing: p?.transport.swing || 0,
      drumPatterns: p?.drumPatterns,
    };
  }

  getAudition(): { trackId: string; takeId: string } | null {
    return this.audition;
  }

  /** Audition one take. Pass null to hear the comp again. Restarts playback when running. */
  setAudition(next: { trackId: string; takeId: string } | null): void {
    this.audition = next;
    if (this.state !== 'stopped') this.seek(this.getBeat());
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit() { this.listeners.forEach((l) => l()); }

  get transportState(): TransportState { return this.state; }
  get isPlaying(): boolean { return this.state !== 'stopped'; }
  get launchedClips(): Readonly<Record<string, LaunchedClip | undefined>> { return this.launched; }

  setProject(p: DAWProject): void {
    this.project = p;
    this.graph.sync(p);
    this.refreshPitchEdits();
    this.sounds.watch(p);
  }

  /** The song as it stands now. */
  get song(): DAWProject | null { return this.project; }
  /** Recorded sounds being fetched for the open song, and any that failed. */
  get soundStatus(): SoundStatus { return this.sounds.status; }
  /** Resolves when the recorded sounds this project needs have arrived (or failed). */
  ready(): Promise<void> { return this.sounds.settle(20_000); }
  /** Try again after a sound failed to load. */
  retrySounds(): void { if (this.project) this.sounds.watch(this.project, true); }

  setMetronome(on: boolean): void { this.metronome = on; }

  setMode(mode: 'arrange' | 'session'): void {
    if (mode === this.mode) return;
    this.stop();
    this.mode = mode;
  }

  /** Make decoded audio available to the graph (recorded takes, imports, server files). */
  setAudio(id: string, a: PcmAudio): void {
    this.loaded.set(id, a);
    const buf = this.ctx.createBuffer(a.channels.length, a.channels[0].length, a.sampleRate);
    a.channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    this.graph.setBuffer(id, buf);
    if (!this.bakingPitch) this.refreshPitchEdits();
    this.emit(); // anything drawing this recording can now use it
  }

  /** Rebuild derived Pitch Editor buffers when edits or source audio change. */
  private refreshPitchEdits(): void {
    const project = this.project;
    if (!project || this.bakingPitch) return;
    const baked = bakePitchEdits(project, this.loaded);
    const withEdits = new Map(this.loaded);
    for (const [id, pcm] of baked.produced) withEdits.set(id, pcm);
    const played = bakeClipPlayback(project, withEdits, baked.overrides);
    const prev = JSON.stringify(this.clipBuffers);
    this.bakingPitch = true;
    try {
      for (const [id, pcm] of baked.produced) this.setAudio(id, pcm);
      for (const [id, pcm] of played.produced) this.setAudio(id, pcm);
    } finally {
      this.bakingPitch = false;
    }
    this.clipBuffers = played.overrides;
    // Versions of a clip nobody plays any more would add up to a song's worth of memory each.
    const used = new Set(Object.values(this.clipBuffers));
    for (const id of this.loaded.keys()) if (id.startsWith('play_') && !used.has(id)) { this.loaded.delete(id); this.graph.dropBuffer(id); }
    if (JSON.stringify(this.clipBuffers) !== prev && this.state !== 'stopped') this.seek(this.getBeat());
  }
  hasAudio(id: string): boolean { return this.loaded.has(id); }
  audioMap(): Map<string, PcmAudio> { return this.loaded; }

  async resume(): Promise<void> {
    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch { /* user gesture required */ }
    }
  }

  /** Start from `fromBeat`; `countInBars` > 0 plays clicks first (recording). `at` is a context time to start on. */
  async play(fromBeat = 0, opts: { countInBars?: number; noLoop?: boolean; at?: number } = {}): Promise<number> {
    const turn = ++this.turn;
    await this.resume();
    // First play of a recorded instrument: give it a moment to arrive so bar one isn't silent.
    await this.sounds.settle();
    if (turn !== this.turn) return this.ctx.currentTime;
    this.noLoop = !!opts.noLoop;
    this.stopVoices();
    const bpb = beatsPerBar(this.project?.timeSignature);
    this.countInBeats = Math.max(0, Math.round((opts.countInBars || 0) * bpb));
    this.startBeat = fromBeat;
    this.state = this.countInBeats > 0 ? 'counting-in' : 'playing';
    const startTime = Math.max(this.ctx.currentTime + 0.06, opts.at || 0);
    this.scheduler.start(fromBeat - this.countInBeats, startTime);
    if (!this.pruneTimer) this.pruneTimer = setInterval(() => this.graph.prune(this.ctx.currentTime), 2000);
    this.emit();
    // Context time at which `fromBeat` is heard (recording alignment).
    // Count-in uses the tempo at the downbeat, including a ramp that starts there.
    const map = projectTempoPoints(this.project || { bpm: 120 });
    const heardAt = startTime + secondsBetween(map, fromBeat - this.countInBeats, fromBeat);
    if (this.mode === 'arrange') this.reference.start(heardAt, secondsBetween(map, 0, Math.max(0, fromBeat)));
    return heardAt;
  }

  /** Keep the reference under the song and its loudness matched to the mix. */
  private tickReference(): void {
    if (!this.reference.info()) return;
    const now = this.ctx.currentTime;
    if (now - this.refMeasuredAt >= 0.25) {
      this.refMeasuredAt = now;
      this.reference.setMixLufs(this.graph.loudness.integratedLufs());
    }
    if (this.state !== 'playing' || this.mode !== 'arrange') return;
    const map = projectTempoPoints(this.project || { bpm: 120 });
    this.reference.resync(now, secondsBetween(map, 0, Math.max(0, this.scheduler.beatAt(now))));
  }

  /** The A/B panel's view of the reference player. */
  readonly referenceControl: ReferenceControl = {
    load: async (name: string, data: ArrayBuffer): Promise<ReferenceInfo> => {
      if (data.byteLength > REF_MAX_BYTES) throw new Error('That file is too large for a reference (200 MB at most).');
      const buf = await this.ctx.decodeAudioData(data.slice(0));
      const info = this.reference.loadBuffer(name, buf);
      if (this.state !== 'stopped') this.seek(this.getBeat());
      this.emit();
      return info;
    },
    clear: () => { this.reference.clear(); this.emit(); },
    info: () => this.reference.info(),
    audio: () => this.reference.audio(),
    isActive: () => this.reference.isActive(),
    setActive: (on: boolean) => { this.reference.setActive(on); this.emit(); },
    isMatch: () => this.reference.isMatch(),
    setMatch: (on: boolean) => { this.reference.setMatch(on); this.emit(); },
    offset: () => this.reference.offset(),
    setOffset: (sec: number) => {
      this.reference.setOffset(sec);
      if (this.state === 'playing') this.seek(this.getBeat());
      this.emit();
    },
    gainDb: () => this.reference.gainDb(),
    mixMeasured: () => this.reference.mixMeasured(),
  };

  /** Where the playhead was when the song last stopped (latch writing holds a knob up to here). */
  get stoppedAtBeat(): number { return this.lastStopBeat; }

  stop(): void {
    this.turn++;
    if (this.state !== 'stopped') this.lastStopBeat = this.getBeat();
    this.scheduler.stop();
    this.stopVoices();
    this.reference.stop();
    this.graph.loudness.reset();
    this.launched = {};
    this.state = 'stopped';
    if (this.pruneTimer) { clearInterval(this.pruneTimer); this.pruneTimer = null; }
    this.emit();
  }

  private stopVoices() {
    this.graph.stopAll(this.ctx.currentTime);
  }

  /** Move the playhead; restarts playback from there when running. */
  seek(beat: number): void {
    const b = Math.max(0, beat);
    if (this.state === 'stopped') { this.startBeat = b; this.emit(); return; }
    void this.play(b);
  }

  /** Beat at the playhead (accounts for output latency so the line matches what you hear). */
  getBeat(): number {
    if (this.state === 'stopped') return this.startBeat;
    const lat = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0;
    return this.scheduler.beatAt(this.ctx.currentTime - lat);
  }

  /** Context time at which `beat` plays in the current pass. */
  timeAtBeat(beat: number): number { return this.scheduler.timeAtBeat(beat); }

  // ── Session ──
  async launchClip(trackId: string, clipId: string): Promise<void> {
    if (this.mode !== 'session') this.mode = 'session';
    const bpb = beatsPerBar(this.project?.timeSignature);
    if (this.state === 'stopped') {
      this.launched = { [trackId]: { clipId, launchBeat: 0 } };
      await this.play(0);
    } else {
      this.launched = { ...this.launched, [trackId]: { clipId, launchBeat: nextBarBeat(this.getBeat(), bpb) } };
    }
    this.emit();
  }

  async launchScene(clipsByTrack: Record<string, string>): Promise<void> {
    const bpb = beatsPerBar(this.project?.timeSignature);
    const at = this.state === 'stopped' ? 0 : nextBarBeat(this.getBeat(), bpb);
    const next: Record<string, LaunchedClip | undefined> = {};
    for (const [t, c] of Object.entries(clipsByTrack)) next[t] = { clipId: c, launchBeat: at };
    this.launched = next;
    this.mode = 'session';
    if (this.state === 'stopped') await this.play(0);
    this.emit();
  }

  stopTrackClip(trackId: string): void {
    const next = { ...this.launched };
    delete next[trackId];
    this.launched = next;
    this.emit();
  }

  // ── Audition (piano roll / pads / MIDI keyboard) ──
  previewNote(trackId: string, pitch: number, velocity = 100, durSec = 0.4): void {
    const p = this.project;
    const t = p?.tracks.find((x) => x.id === trackId);
    const ch = t ? this.graph.channels.get(t.id) : undefined;
    if (!p || !t || !ch) return;
    void this.resume();
    const now = this.ctx.currentTime + 0.005;
    this.graph.schedule({
      kind: 'note', trackId, clipId: 'preview', beat: 0, pitch, velocity,
      lengthBeats: Math.max(0.05, durSec), durationSec: durSec,
    }, now, 60 / (p.bpm || 120));
  }

  // ── Meters ──
  trackPeakDb(trackId: string): number { return peakDb(this.graph.channels.get(trackId)?.analyser); }
  masterPeakDb(): number { return peakDb(this.graph.masterAnalyser); }
  /** Master RMS in dBFS: what the Booth's master VU needles integrate. */
  masterRmsDb(): number { return rmsDbOf(this.graph.masterAnalyser); }

  /** Peak, RMS, and correlation from the stereo tap. Correlation is 0 until the tap exists. */
  trackMeter(trackId: string): { peak: number; rms: number; correlation: number } {
    const ch = this.graph.channels.get(trackId);
    const left = new Float32Array(1024);
    const right = new Float32Array(1024);
    if (ch?.analyserL && ch.analyserR) {
      ch.analyserL.getFloatTimeDomainData(left as Float32Array<ArrayBuffer>);
      ch.analyserR.getFloatTimeDomainData(right as Float32Array<ArrayBuffer>);
    }
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < left.length; i++) {
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      sum += left[i] * left[i] + right[i] * right[i];
    }
    const rms = Math.sqrt(sum / Math.max(1, left.length * 2));
    return {
      peak: peak > 1e-6 ? 20 * Math.log10(peak) : -120,
      rms: rms > 1e-8 ? 20 * Math.log10(rms) : -120,
      correlation: ch?.analyserL ? correlation(left, right) : 0,
    };
  }

  deviceReductionDb(trackId: string, effectId: string): number {
    return this.graph.channels.get(trackId)?.chain.reductionDb(effectId) ?? 0;
  }

  masterLoudness(): MasterLoudnessReading {
    const l = this.graph.loudness;
    return {
      integratedLufs: l.integratedLufs(),
      truePeakDbtp: l.truePeakDbtp(),
      momentaryLufs: l.momentaryLufs(),
      shortTermLufs: l.shortTermLufs(),
      rangeLu: l.rangeLu(),
    };
  }

  private stereoL = new Float32Array(1024);
  private stereoR = new Float32Array(1024);

  private spectrumBins = new Float32Array(4096);

  /** Master spectrum in dB per FFT bin, for the analyzer (null without analysers). */
  masterSpectrum(): { bins: Float32Array; sampleRate: number; fftSize: number } | null {
    const a = this.graph.masterSpectrumAnalyser;
    if (!a) return null;
    if (this.spectrumBins.length !== a.frequencyBinCount) this.spectrumBins = new Float32Array(a.frequencyBinCount);
    a.getFloatFrequencyData(this.spectrumBins as Float32Array<ArrayBuffer>);
    return { bins: this.spectrumBins, sampleRate: this.ctx.sampleRate, fftSize: a.fftSize };
  }

  /** Latest left and right samples of the master, for the phase scope (null without analysers). */
  masterStereo(): { left: Float32Array; right: Float32Array } | null {
    const a = this.graph.masterAnalyserL;
    const b = this.graph.masterAnalyserR;
    if (!a || !b) return null;
    if (this.stereoL.length !== a.fftSize) { this.stereoL = new Float32Array(a.fftSize); this.stereoR = new Float32Array(b.fftSize); }
    a.getFloatTimeDomainData(this.stereoL as Float32Array<ArrayBuffer>);
    b.getFloatTimeDomainData(this.stereoR as Float32Array<ArrayBuffer>);
    return { left: this.stereoL, right: this.stereoR };
  }

  dispose(): void {
    this.stop();
    this.graph.dispose();
  }
}

let singleton: StudioEngine | null = null;
export function getStudioEngine(): StudioEngine {
  if (!singleton) singleton = new StudioEngine();
  return singleton;
}
