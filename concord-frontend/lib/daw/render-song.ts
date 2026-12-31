/**
 * Turns a song from studio.compose into audio in the browser, without touching
 * the live output.
 *
 * Songs written now name a sound from Studio's library on every track, drums
 * included, and are rendered by Studio's own exporter: the recorded instruments
 * load, the mix is levelled, and what plays here is what Studio plays. Songs
 * made before that carry a `drums` pattern and three synths; they still render
 * the way they were made.
 */

import { SynthEngine, DrumMachineEngine, DEFAULT_SYNTH_PRESETS } from './engine';
import { encodeDAWBufferToWavBlob } from './audio-buffer-edit';
import type { AudioBuffer as DAWAudioBuffer } from './types';

export interface ComposedSong {
  title: string;
  genre: string;
  bpm: number;
  key: string;
  scale: string;
  bars: number;
  durationSec: number;
  tracks: {
    name: string;
    role: 'chords' | 'bass' | 'melody' | 'drums';
    preset: string;
    /** The sound's name, for people. Songs on Studio's library have it. */
    sound?: string;
    // studio.compose emits DAW MIDINote shape (lengthBeats); durationBeats is accepted too.
    notes: { pitch: number; startBeat: number; lengthBeats?: number; durationBeats?: number; velocity?: number }[];
  }[];
  sections?: { name: string; startBar: number; bars: number; parts: string[] }[];
  /** Track levels in dB. */
  mixer?: { levels?: Partial<Record<string, number>> } | null;
  /** Only on songs made with the older synth writer. */
  drums?: {
    steps: number;
    stepBeats: number;
    lanes: { pad: 'kick' | 'snare' | 'hat'; hits: number[] }[];
  };
}

export interface RenderSongOptions {
  sampleRate?: number;
  tailSec?: number;
  masterGain?: number;
  channels?: number;
  /** A smaller file for saving. Library songs only; the older ones are always WAV. */
  format?: 'wav' | 'mp3';
}

export interface RenderedSong { blob: Blob; buffer?: DAWAudioBuffer; durationSec: number }

/** The song as a Studio project: one track per part, on the sounds it names. */
async function songProject(song: ComposedSong) {
  const { createMidiClip, createProject, createTrack } = await import('./project');
  const project = createProject(song.title);
  const tracks = song.tracks.map((t, i) => {
    const track = { ...createTrack(t.role === 'drums' ? 'drums' : 'instrument', i), name: t.name, instrumentId: t.preset, volume: song.mixer?.levels?.[t.role] ?? 0 };
    const clip = { ...createMidiClip(track, 0, song.bars * 4), midiNotes: t.notes.map((n, k) => ({ id: `${t.role}_${k}`, pitch: n.pitch, velocity: n.velocity ?? 100, startBeat: n.startBeat, lengthBeats: Number(n.lengthBeats ?? n.durationBeats) || 0.25, channel: 0 })) };
    return { ...track, clips: [clip] };
  });
  return { ...project, bpm: song.bpm, key: song.key, scale: song.scale, genre: song.genre, tracks, transport: { ...project.transport, bpm: song.bpm } };
}

async function renderLibrarySong(song: ComposedSong, opts: RenderSongOptions): Promise<RenderedSong> {
  const { exportProject } = await import('./render');
  const { mix } = await exportProject(await songProject(song), new Map(), {
    format: opts.format ?? 'wav', bitDepth: 16, sampleRate: opts.sampleRate ?? 44100, bitrate: 320, target: { lufs: -14, ceilingDb: -1 }, stems: false,
  });
  return { blob: mix.blob, durationSec: song.durationSec };
}

const PAD_MAP: Record<'kick' | 'snare' | 'hat', string> = {
  kick: 'pad_0',
  snare: 'pad_1',
  hat: 'pad_2',
};

function presetForRole(role: ComposedSong['tracks'][number]['role']) {
  if (role === 'bass') return DEFAULT_SYNTH_PRESETS.find(p => p.id === 'sub-bass') || DEFAULT_SYNTH_PRESETS[0];
  if (role === 'chords') return DEFAULT_SYNTH_PRESETS.find(p => p.id === 'pad-warm') || DEFAULT_SYNTH_PRESETS[0];
  return DEFAULT_SYNTH_PRESETS.find(p => p.id === 'saw-lead') || DEFAULT_SYNTH_PRESETS[0];
}

function audioBufferToDawBuffer(nativeBuffer: AudioBuffer): DAWAudioBuffer {
  const channelData: Float32Array[] = [];
  for (let c = 0; c < nativeBuffer.numberOfChannels; c++) {
    channelData.push(Float32Array.from(nativeBuffer.getChannelData(c)));
  }
  return {
    id: `render_${Date.now()}`,
    name: 'Studio render',
    sampleRate: nativeBuffer.sampleRate,
    duration: nativeBuffer.duration,
    channels: nativeBuffer.numberOfChannels,
    waveformPeaks: [],
    channelData,
  };
}

export async function renderSongToWav(
  song: ComposedSong,
  opts: RenderSongOptions = {}
): Promise<RenderedSong> {
  if (!song.drums && song.tracks.some((t) => t.sound)) return renderLibrarySong(song, opts);
  const sampleRate = opts.sampleRate ?? 44100;
  const tailSec = opts.tailSec ?? 1;
  const durationSec = song.durationSec ?? (song.bars * 4 * 60) / song.bpm;
  const totalSec = durationSec + tailSec;
  const length = Math.ceil(totalSec * sampleRate);

  const channels = opts.channels ?? 2;
  const offlineCtx = new OfflineAudioContext(channels, length, sampleRate);
  const beatDurationSec = 60 / song.bpm;

  // Master gain so the mix doesn't clip.
  const master = offlineCtx.createGain();
  master.gain.value = opts.masterGain ?? 0.6;
  master.connect(offlineCtx.destination);

  const synthEngines = new Map<string, SynthEngine>();
  const drumEngine = new DrumMachineEngine(offlineCtx);
  drumEngine.connect(master);

  // Schedule melodic tracks.
  for (const track of song.tracks) {
    const preset = presetForRole(track.role);
    const engine = new SynthEngine(preset, offlineCtx);
    engine.connect(master);
    synthEngines.set(track.name, engine);

    for (const note of track.notes) {
      const lengthBeats = Number(note.lengthBeats ?? note.durationBeats);
      const startBeat = Number(note.startBeat);
      // Web Audio throws on non-finite times; skip malformed notes instead of
      // failing the whole render.
      if (!Number.isFinite(startBeat) || !Number.isFinite(lengthBeats) || lengthBeats <= 0) continue;
      const start = startBeat * beatDurationSec;
      if (start >= durationSec) continue;
      const end = start + lengthBeats * beatDurationSec;
      engine.noteOn(note.pitch, Number.isFinite(note.velocity) ? (note.velocity as number) : 100, start);
      engine.noteOff(note.pitch, end);
    }
  }

  // Schedule drums.
  // The drum lanes describe ONE bar (song.drums.steps steps); loop it for
  // every bar of the song.
  const steps = song.drums?.steps || 16;
  const stepBeats = song.drums?.stepBeats || 0.25;
  for (let bar = 0; bar < song.bars; bar++) {
    for (const lane of song.drums?.lanes || []) {
      const padId = PAD_MAP[lane.pad];
      if (!padId) continue;
      for (const step of lane.hits) {
        const time = (bar * steps + step) * stepBeats * beatDurationSec;
        if (time < durationSec) drumEngine.triggerPad(padId, 100, time);
      }
    }
  }

  const nativeBuffer = await offlineCtx.startRendering();
  const dawBuffer = audioBufferToDawBuffer(nativeBuffer);
  const blob = encodeDAWBufferToWavBlob(dawBuffer);

  // Best-effort cleanup.
  synthEngines.forEach(e => e.dispose());
  drumEngine.dispose();
  master.disconnect();

  return { blob, buffer: dawBuffer, durationSec };
}
