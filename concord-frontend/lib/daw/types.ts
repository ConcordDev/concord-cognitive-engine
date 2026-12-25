/**
 * DAW Engine Types — Core type definitions for Concord Studio Lens
 * Covers: sequencer, mixer, piano roll, synths, effects, automation, DTU integration
 */

import type { AudioTake, CompRegion } from './take-types';
import type { PitchEditDoc } from './pitch-edit-types';

export type { AudioTake, CompRegion, PitchEditDoc };

// ============================================================================
// Transport & Timeline
// ============================================================================

export type TransportState = 'stopped' | 'playing' | 'recording' | 'paused';
export type TimeSignature = [number, number];
export type SnapMode = 'off' | '1/1' | '1/2' | '1/4' | '1/8' | '1/16' | '1/32';

export interface TransportConfig {
  bpm: number;
  timeSignature: TimeSignature;
  swing: number; // 0-100
  loopEnabled: boolean;
  loopStart: number; // in beats
  loopEnd: number; // in beats
  metronome: boolean;
  preRoll: number; // bars
  /** When loop is on, record one take per pass instead of a single arrangement clip. */
  loopRecord?: boolean;
  /** Capture continuously and keep only the punch range. */
  punchEnabled?: boolean;
  /** Used when the loop is off. Beats. */
  punchIn?: number;
  punchOut?: number;
  /** Bars of playback before the punch. 0–4. */
  punchPreRollBars?: number;
  /** Read plays lanes. Touch and latch also write knob moves made while the song plays. */
  automation?: 'read' | 'off' | 'touch' | 'latch';
}

// ============================================================================
// Tracks & Clips
// ============================================================================

export type TrackType = 'audio' | 'midi' | 'bus' | 'master';
export type ClipType = 'audio' | 'midi' | 'pattern';

export interface DAWTrack {
  id: string;
  name: string;
  type: TrackType;
  color: string;
  volume: number; // dB, -Infinity to +6
  pan: number; // -1 to 1
  mute: boolean;
  solo: boolean;
  armed: boolean;
  frozen: boolean;
  height: number; // px
  instrumentId: string | null;
  /**
   * Synth tracks: glide time in seconds for this track only. Left out, the
   * track uses its preset's glide, so other tracks on the same preset are
   * unaffected by this one.
   */
  glide?: number;
  effectChain: EffectInstance[];
  sendLevels: Record<string, number>; // busId -> dB, 0 is unity
  sendPre?: Record<string, boolean>; // busId -> pre-fader when true
  clips: DAWClip[];
  automationLanes: AutomationLane[];
  inputSource: string | null; // for audio recording
  outputTarget: string; // 'master' or bus id
  vca?: boolean;
  /** For a bus: 'group' sums the tracks routed to it (drums, vocals); a return takes sends. Missing means return. */
  busRole?: 'group' | 'return';
  vcaId?: string | null;
  trimDb?: number; // pre-insert trim, dB
  /** Flip the polarity (phase) at the channel input, before the inserts. */
  phaseInvert?: boolean;
  /** Mix role (drives Auto Mix cleanup choices). */
  role?: TrackRole;
  duck?: { sourceTrackId: string; depthDb: number; releaseMs: number; pitches?: number[] };
  slices?: Array<{ start: number; end: number; pitch: number; reverse: boolean; attack: number; decay: number; sustain: number; release: number }>;
  /** Sampler tracks: the audio asset the sampler slices. Older songs leave it out and use the first audio clip on the track. */
  sampleId?: string;
  /** Kit tracks: per-note sound, tuning, level and pan. Keyed by MIDI note number. */
  drumPads?: Record<string, KitPad>;
  /** Kit tracks: tune, length and drive for the whole kit's built-in voices. */
  kit?: KitShape;
  /** Recorded instruments: how this track plays the sound. Left out, it plays as it was recorded. */
  shape?: SoundShape;
  /** A made double: the vocal track it was sung from. */
  doubleOf?: string;
  /** Recording input settings for this track. */
  recordInput?: { channelMode: 'stereo' | 'mono1' | 'mono2'; latencyMs?: number };
  /** Recorded passes. Audio assets are immutable; deleting a take does not delete the asset. */
  takes?: AudioTake[];
  /**
   * Comp lane. When this is non-empty, these regions replace arrangement audio
   * clips where they overlap. Flatten clears this and keeps the takes.
   */
  comp?: CompRegion[];
}

export interface SoundShape {
  /** Seconds to fade each note in. */
  attack?: number;
  /** Seconds to let go. Set, it also stops notes that would ring on. */
  release?: number;
  /** Highest frequency let through, Hz. */
  tone?: number;
  /** Semitones. */
  tune?: number;
  /** 0..1 saturation. */
  drive?: number;
}

export type TrackRole = 'vocal' | 'drums' | 'kick' | 'bass' | 'keys' | 'guitar' | 'synth' | 'pad' | 'fx' | 'other';

export interface DAWClip {
  id: string;
  name: string;
  type: ClipType;
  trackId: string;
  startBeat: number;
  lengthBeats: number;
  offset: number; // seconds into the source
  color: string;
  looped: boolean;
  /** Audio that repeats without a gap for the clip's whole length, whatever the tempo (rain, a crowd, room tone). */
  seamless?: boolean;
  loopLength: number;
  fadeIn: number;
  fadeOut: number;
  fadeShape?: 'linear' | 'equalPower';
  regionEdits?: Array<{ start: number; end: number; gainDb: number; reverse: boolean }>;
  gain: number; // dB
  pitch: number; // semitones, length kept by stretch
  reversed: boolean;
  timeStretch: number; // 1 original, >1 longer
  midiNotes?: MIDINote[];
  /** Controller lanes. CC 1 is the mod wheel and moves the synth filter. */
  ccLanes?: Array<{ cc: number; points: Array<{ beat: number; value: number }> }>;
  /** Pitch bend in clip-local beats. `value` is -1..1 (±2 semitones). */
  pitchBend?: Array<{ beat: number; value: number }>;
  /** When enabled, playback and MIDI export use the arpeggio instead of the held chord. */
  arp?: {
    enabled: boolean;
    mode: 'up' | 'down' | 'up-down' | 'random';
    rate: number;
    octaves: number;
    gate: number;
  };
  audioBufferId?: string;
  pitchEdits?: PitchEditDoc; // offline Pitch Editor; derived audio is not stored
  patternId?: string;
  slot?: number; // session slot; arrangement clips omit this
}

// ============================================================================
// MIDI / Piano Roll
// ============================================================================

export interface MIDINote {
  id: string;
  pitch: number; // 0-127
  velocity: number; // 0-127
  startBeat: number;
  lengthBeats: number;
  channel: number;
}

export interface MIDIEvent {
  type: 'noteOn' | 'noteOff' | 'cc' | 'pitchBend' | 'aftertouch' | 'programChange';
  time: number;
  note?: number;
  velocity?: number;
  cc?: number;
  value?: number;
  channel: number;
}

export interface PianoRollState {
  clipId: string | null;
  zoomX: number;
  zoomY: number;
  scrollX: number;
  scrollY: number;
  snap: SnapMode;
  tool: 'select' | 'draw' | 'erase' | 'slice' | 'velocity';
  selectedNoteIds: Set<string>;
  ghostClipIds: string[];
  velocityLaneVisible: boolean;
  pitchBendLaneVisible: boolean;
  modWheelLaneVisible: boolean;
}

// ============================================================================
// Mixer
// ============================================================================

export interface MixerChannel {
  trackId: string;
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  metering: { peakL: number; peakR: number; rmsL: number; rmsR: number };
  inserts: EffectInstance[];
  sends: MixerSend[];
}

export interface MixerSend {
  id: string;
  targetBusId: string;
  level: number; // dB
  preFader: boolean;
  enabled: boolean;
}

export interface AudioAssetMeta {
  id: string;
  name: string;
  sampleRate: number;
  duration: number;
  channels: number;
  waveformPeaks: number[];
  /** Set once the file is stored server-side. */
  uploaded?: boolean;
  bytes?: number;
  /** Stock sound id when the audio came from the stock library, so placing it again reuses the asset. */
  stockId?: string;
  /** On a stem split from a song in this project: which part it is (vocals, drums, bass, other...). */
  stem?: string;
  /** On a stem: the asset id of the song it was split from. */
  stemOf?: string;
  /** Private DTU this audio was kept as ("Keep" on a breakdown). */
  dtuId?: string;
  /** On a kept stem: the song DTU its lineage points to. */
  dtuSongId?: string;
  /** Audio the vocal tools made: the asset it came from (always the same length), and how. */
  madeFrom?: string;
  madeBy?: 'clean' | 'lineUp' | 'double';
}

export interface MasterBus {
  volume: number;
  inserts: EffectInstance[];
  metering: { peakL: number; peakR: number; rmsL: number; rmsR: number; lufs: number };
}

// ============================================================================
// Synthesizers
// ============================================================================

export type OscillatorShape = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'pulse' | 'pwm' | 'noise';
export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'allpass' | 'lowshelf' | 'highshelf' | 'peaking';
export type SynthType = 'subtractive' | 'fm' | 'sampler' | 'drumMachine' | 'wavetable';

export interface EnvelopeParams {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface OscillatorParams {
  shape: OscillatorShape;
  detune: number; // cents
  octave: number; // -3 to +3
  level: number; // 0-1
  phase: number; // degrees
  pulseWidth?: number; // for pulse/pwm
}

export interface FilterParams {
  type: FilterType;
  frequency: number; // Hz
  resonance: number; // Q
  envelope: number; // env amount
  keyTrack: number; // 0-1
}

export interface SynthPreset {
  id: string;
  name: string;
  type: SynthType;
  category: string;
  tags: string[];
  oscillators: OscillatorParams[];
  filter: FilterParams;
  ampEnvelope: EnvelopeParams;
  filterEnvelope: EnvelopeParams;
  lfo: LFOParams[];
  effects: EffectInstance[];
  polyphony: number;
  portamento: number;
  unison: number;
  unisonDetune: number;
  /** Coarse tune in semitones, -24..24. */
  tune?: number;
  /** Pitch drop or rise at each note's start, like an 808's punch. */
  pitchEnv?: { amount: number; time: number };
  /** Saturation after the filter, 0..1. */
  drive?: number;
  meta?: Record<string, unknown>;
}

export interface LFOParams {
  shape: OscillatorShape;
  rate: number; // Hz or synced ratio
  depth: number; // 0-1
  target: string; // parameter path
  sync: boolean;
}

// ============================================================================
// Sampler
// ============================================================================

export interface SamplerZone {
  id: string;
  audioBufferId: string;
  rootNote: number; // MIDI note
  lowNote: number;
  highNote: number;
  lowVelocity: number;
  highVelocity: number;
  loopStart: number;
  loopEnd: number;
  loopEnabled: boolean;
  reverse: boolean;
  tuning: number; // cents
  volume: number; // dB
  pan: number;
  envelope: EnvelopeParams;
}

export interface SamplerPreset {
  id: string;
  name: string;
  zones: SamplerZone[];
  globalEnvelope: EnvelopeParams;
  globalFilter: FilterParams;
  polyphony: number;
}

// ============================================================================
// Drum Machine
// ============================================================================

export interface DrumPad {
  id: string;
  name: string;
  audioBufferId: string | null;
  synthPresetId: string | null;
  volume: number;
  pan: number;
  pitch: number;
  mute: boolean;
  solo: boolean;
  chokeGroup: number | null;
  effects: EffectInstance[];
  color: string;
}

export interface DrumPattern {
  id: string;
  name: string;
  steps: number; // 12, 16, 24, 32, 48 or 64
  resolution: number; // beats per step (1/16 = 0.25, 1/16 triplet = 1/6)
  tracks: DrumPatternTrack[];
  /** 0–100. Delays every second step; 100 is a full triplet feel. Separate from the song's swing. */
  swing?: number;
}

export interface DrumPatternTrack {
  padId: string;
  steps: DrumStep[];
  /** MIDI note this row fires. Older patterns leave it out and use the fixed lane order. */
  pitch?: number;
  /** Row label. Falls back to the pad name, then the lane name. */
  name?: string;
  /** Silences the row without clearing its steps. */
  mute?: boolean;
}

export interface DrumStep {
  active: boolean;
  velocity: number;
  probability: number; // 0-1
  flam: boolean;
  /** Hits inside this step (hat rolls): 1 is a single hit, up to 8. */
  ratchet?: number;
}

/** What one drum note plays on a kit track. Keyed by MIDI note on DAWTrack.drumPads. */
export interface KitPad {
  name?: string;
  /** Stock sound id. Without one the kit's own synthesized voice plays. */
  sound?: string;
  /** Semitones, -24..24. Tunes the pad's stock sound or its built-in voice. */
  tune?: number;
  /** Length, 0.25..4 times the voice's own decay. A stock sound can only get shorter. */
  decay?: number;
  /** dB, -48..12. */
  gain?: number;
  /** -1 (left) .. 1 (right). */
  pan?: number;
}

/** Kit-wide shaping of the built-in drum voices. */
export interface KitShape {
  /** Semitones, -24..24, added to each pad's tune. */
  tune?: number;
  /** Length, 0.25..4 times the voice's own decay, multiplied with each pad's. */
  decay?: number;
  /** Saturation, 0..1. */
  drive?: number;
}

// ============================================================================
// Effects
// ============================================================================

export type EffectType =
  | 'eq3' | 'eq8' | 'parametricEQ'
  | 'compressor' | 'multibandCompressor' | 'limiter' | 'gate' | 'deesser'
  | 'reverb' | 'convolutionReverb'
  | 'delay' | 'pingPongDelay'
  | 'distortion' | 'overdrive' | 'bitcrusher' | 'waveshaper'
  | 'chorus' | 'phaser' | 'flanger' | 'tremolo' | 'vibrato'
  | 'filter' | 'autoFilter' | 'autoWah'
  | 'stereoWidener' | 'pan' | 'utility'
  | 'pitchShift' | 'frequencyShifter'
  | 'pitchCorrect';

export interface EffectInstance {
  id: string;
  type: EffectType;
  name: string;
  enabled: boolean;
  wet: number; // 0-1
  params: Record<string, number | string | boolean>;
}

export interface EffectPreset {
  id: string;
  name: string;
  type: EffectType;
  category: string;
  params: Record<string, number | string | boolean>;
  wet: number;
}

// ============================================================================
// Automation
// ============================================================================

export type AutomationCurve = 'linear' | 'exponential' | 'logarithmic' | 'step';

export interface AutomationLane {
  id: string;
  parameterPath: string; // 'volume', 'pan', 'send:<busId>' or 'fx:<effectId>:<knob>' (see automation-targets.ts)
  parameterName: string;
  points: AutomationPoint[];
  visible: boolean;
  color: string;
  min: number;
  max: number;
}

export interface AutomationPoint {
  id: string;
  beat: number;
  value: number; // volume lanes store dB; pan is -1..1
  curve: AutomationCurve;
}

// ============================================================================
// Audio Recording & Editing
// ============================================================================

export interface AudioBuffer {
  id: string;
  name: string;
  sampleRate: number;
  duration: number;
  channels: number;
  bpm?: number;
  key?: string;
  waveformPeaks: number[]; // downsampled for display
  spectralProfile?: SpectralProfile;
  /** Real decoded PCM, one Float32Array per channel — present once a
   *  recording/import has been decoded via decodeBlobToDAWBuffer (see
   *  lib/daw/audio-buffer-edit.ts). Absent for buffers that only ever
   *  carry display metadata. Editing operations (cut/paste/fade/
   *  normalize/reverse) require this to do real DSP, not fabricate it. */
  channelData?: Float32Array[];
}

export interface SpectralProfile {
  bands: number[];
  centroid: number;
  brightness: number;
  warmth: number;
}

export interface AudioEditOperation {
  type: 'cut' | 'copy' | 'paste' | 'delete' | 'fadeIn' | 'fadeOut' | 'normalize' | 'reverse' | 'timeStretch' | 'pitchShift' | 'gain';
  startSample?: number;
  endSample?: number;
  params?: Record<string, number>;
}

// ============================================================================
// Mastering
// ============================================================================

export type MasterSlot = 'eq' | 'multibandCompressor' | 'stereoWidener' | 'limiter';

export interface MasteringChain {
  eq: EffectInstance;
  multibandCompressor: EffectInstance;
  stereoWidener: EffectInstance;
  limiter: EffectInstance;
  loudnessTarget: number; // LUFS
  /** Set when the master was matched to a reference song: its name. */
  matchedTo?: string;
  enabled: boolean;
  /** Processing order of the four devices; missing means EQ, multiband, width, limiter. */
  order?: MasterSlot[];
}

export interface MasteringAnalysis {
  integratedLUFS: number;
  shortTermLUFS: number;
  momentaryLUFS: number;
  truePeak: number;
  dynamicRange: number;
  // Optional: the current master analysis path (a single AnalyserNode on
  // the downmixed master bus) has no per-channel data, so true stereo
  // correlation can't be measured honestly. Left undefined rather than
  // faked; UI must treat absence as "not available", not zero.
  stereoCorrelation?: number;
  spectralBalance: number[];
}

export interface ExportSettings {
  format: 'wav' | 'mp3' | 'flac' | 'ogg';
  sampleRate: 44100 | 48000 | 88200 | 96000;
  bitDepth: 16 | 24 | 32;
  normalize: boolean;
  dithering: boolean;
  stems: boolean;
  startBeat: number;
  endBeat: number;
}

// ============================================================================
// DTU Integration
// ============================================================================

export type StudioDTUType = 'audio' | 'instrument' | 'process' | 'session' | 'effect' | 'pattern';

export interface AudioDTU {
  type: 'audio';
  audioBufferId: string;
  waveformCharacteristics: SpectralProfile;
  bpm?: number;
  key?: string;
  timbreTags: string[];
  duration: number;
  sampleRate: number;
}

export interface InstrumentDTU {
  type: 'instrument';
  synthType: SynthType;
  preset: SynthPreset;
  category: string;
  timbreTags: string[];
}

export interface ProcessDTU {
  type: 'process';
  processType: 'mixChain' | 'masterChain' | 'arrangementPattern' | 'effectChain';
  chain: EffectInstance[];
  description: string;
  genre?: string;
}

export interface SessionDTU {
  type: 'session';
  projectState: DAWProject;
  snapshotAt: number;
  parentSessionId?: string;
  changeDescription: string;
}

export interface EffectDTU {
  type: 'effect';
  preset: EffectPreset;
  genre?: string;
  useCase?: string;
}

export interface PatternDTU {
  type: 'pattern';
  pattern: DrumPattern;
  bpm: number;
  genre: string;
}

// ============================================================================
// Project (Top-level)
// ============================================================================

export interface DAWProject {
  id: string;
  /** Sounds an agent sent that are already in this song, so none is placed twice. */
  placed?: string[];
  title: string;
  bpm: number;
  key: string;
  scale: string;
  /** Bit i set means pitch class i (C = 0) is allowed. Used only when scale is "custom". */
  scaleMask?: number;
  timeSignature: TimeSignature;
  genre: string | null;
  tracks: DAWTrack[];
  masterBus: MasterBus;
  masteringChain: MasteringChain;
  arrangement: ArrangementState;
  transport: TransportConfig;
  audioBuffers: Record<string, AudioBuffer>;
  /** JSON-safe metadata for recorded/imported audio (peaks etc.); samples live in IndexedDB + server files. */
  audioAssets?: Record<string, AudioAssetMeta>;
  /** Project sample rate (exports default to it). */
  sampleRate?: number;
  synthPresets: Record<string, SynthPreset>;
  drumPatterns: Record<string, DrumPattern>;
  createdAt: number;
  updatedAt: number;
  sessionDTUIds: string[];
  /** The Write room's lyrics sheet; `[Verse]`-style lines mark song parts. */
  lyrics?: string;
}

export interface ArrangementState {
  lengthBars: number;
  sections: ArrangementSection[];
  markers: ArrangementMarker[];
  tempo: TempoAutomation[];
}

export interface ArrangementSection {
  id: string;
  name: string;
  startBar: number;
  endBar: number;
  color: string;
}

export interface ArrangementMarker {
  id: string;
  name: string;
  bar: number;
  color: string;
}

export interface TempoAutomation {
  /** Bar number (fractional when the point is off a bar line). */
  bar: number;
  /** Beat position. Wins over `bar` when set. */
  beat?: number;
  bpm: number;
  curve: AutomationCurve;
}

// ============================================================================
// Studio View State
// ============================================================================

export type StudioViewType =
  | 'session'      // Default clip-grid hero (browser left + inspector right + mixer peek)
  | 'arrange'
  | 'mixer'
  | 'pianoRoll'
  | 'drumMachine'
  | 'sampler'
  | 'audioEditor'
  | 'automation'
  | 'mastering'
  | 'soundboard'
  | 'instruments'
  | 'effects'
  | 'aiAssistant'
  | 'learn';

export interface StudioState {
  viewType: StudioViewType;
  project: DAWProject | null;
  transport: TransportState;
  playheadBeat: number;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  pianoRoll: PianoRollState;
  zoomLevel: number;
  scrollPosition: { x: number; y: number };
}
