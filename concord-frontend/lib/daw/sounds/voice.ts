/** Playing recorded notes and drum hits through Web Audio. Used by live playback and export alike. */

import type { Voice } from '../dsp/instruments';
import type { KitPad, SoundShape } from '../types';
import { driveStage } from '../dsp/shape';
import { dbToGain } from '../dsp/rng';
import { padDecay, padIsNeutral, padOutput } from '../drum-pads';
import type { SoundStore, Decoded, Bank, BankZone } from './bank';
import { nearestReady, pickHit, pickNote, pieceFor } from './pick';
import type { RecordedInstrument, RecordedKit } from './recorded';

/** Banks are levelled to one loudness; this puts them beside the built-in synths. */
export const NOTE_GAIN_DB = -3;
export const HIT_GAIN_DB = 6;
/** Loudness curve of a played note: full at 127, about 4 dB down at 100, 11 dB down at 64. */
export const dynamics = (velocity: number): number => Math.max(0.008, Math.min(1, velocity / 127)) ** 1.8;

const nowOf = (ctx: BaseAudioContext, at?: number) => Math.max(at ?? 0, (ctx as AudioContext).currentTime ?? 0);

/** The decoded note to play now: the right one, or the closest that has finished decoding. */
function readyZone(store: SoundStore, ctx: BaseAudioContext, bank: Bank, index: number): { zone: BankZone; sound: Decoded } | null {
  if (index < 0) return null;
  const id = bank.header.id;
  const sound = store.get(id, index, ctx.sampleRate);
  if (sound) return { zone: bank.header.zones[index], sound };
  void store.decode(ctx, bank, index).catch(() => undefined);
  const near = nearestReady(bank, bank.header.zones[index], (i) => !!store.get(id, i, ctx.sampleRate));
  if (near < 0) return null;
  return { zone: bank.header.zones[near], sound: store.get(id, near, ctx.sampleRate) as Decoded };
}

export interface NoteOptions {
  pitch: number;
  velocity: number;
  time: number;
  dur: number;
  beat: number;
  /** Pitch the last note was on, and seconds to slide from it. */
  glideFrom?: number;
  glideSec?: number;
  /** The track's own changes to the sound. */
  shape?: SoundShape;
}

/**
 * One note of a recorded instrument. Null when none of its sounds are loaded
 * yet (loading starts, so the next note plays).
 */
export function playRecordedNote(ctx: BaseAudioContext, dest: AudioNode, store: SoundStore, inst: RecordedInstrument, note: NoteOptions): Voice | null {
  const { pitch, velocity, time, beat } = note;
  const v = inst.voice;
  const vel = Math.max(0, Math.min(1, velocity / 127));
  const end = time + Math.max(0.02, note.dur);
  const s = note.shape || {};
  const attack = Math.max(0.0015, v.attack || 0, s.attack || 0);
  const release = Math.max(0.03, s.release ?? v.release ?? 0.2);
  const tune = Math.max(-24, Math.min(24, s.tune || 0));

  const started: Array<{ src: AudioBufferSourceNode; rate: number }> = [];
  const amp = ctx.createGain();
  let tail: AudioNode = dest;
  if (v.out) {
    const out = ctx.createGain();
    out.gain.value = dbToGain(v.out);
    out.connect(tail);
    tail = out;
  }
  tail = driveStage(ctx, tail, Math.min(1, (v.drive || 0) + (s.drive || 0)));
  if (v.lowCut) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = v.lowCut;
    hp.Q.value = 0.6;
    hp.connect(tail);
    tail = hp;
  }
  let filter: BiquadFilterNode | null = null;
  const open = Math.min(v.tone || Infinity, s.tone || Infinity);
  const base = Number.isFinite(open) ? Math.max(80, Math.min(20000, open * 2 ** (-(1 - vel) * (v.softer || 0)))) : 0;
  if (base) {
    filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = base;
    filter.Q.value = 0.5;
    filter.connect(tail);
    tail = filter;
  }
  amp.connect(tail);

  let longest = 0;
  for (const layer of inst.layers) {
    if (pitch < (layer.lo ?? 0) || pitch > (layer.hi ?? 127)) continue;
    const bank = store.peek(layer.bank);
    if (!bank) { void store.load(layer.bank).catch(() => undefined); continue; }
    const played = pitch + (layer.semis || 0);
    const got = readyZone(store, ctx, bank, pickNote(bank, played, velocity, beat, layer.strength));
    if (!got) continue;
    const { zone, sound } = got;
    const src = ctx.createBufferSource();
    src.buffer = sound.buffer;
    const rate = 2 ** ((played + tune - (zone.n ?? 60) + ((zone.c || 0) + (layer.cents || 0)) / 100) / 12);
    const glide = Math.max(0, Math.min(2, note.glideSec || 0));
    if (glide > 0 && note.glideFrom !== undefined && note.glideFrom !== pitch) {
      src.playbackRate.setValueAtTime(rate * 2 ** ((note.glideFrom - pitch) / 12), time);
      src.playbackRate.exponentialRampToValueAtTime(rate, time + glide);
    } else {
      src.playbackRate.setValueAtTime(rate, time);
    }
    const sr = bank.header.sr;
    if (zone.ls !== undefined && zone.le !== undefined) {
      src.loop = true;
      src.loopStart = sound.lead + zone.ls / sr;
      src.loopEnd = sound.lead + zone.le / sr;
      longest = Infinity;
    } else {
      longest = Math.max(longest, zone.f / sr / rate);
    }
    const g = ctx.createGain();
    g.gain.value = dbToGain(zone.g + (layer.gain || 0) + (inst.gain || 0) + NOTE_GAIN_DB);
    if (layer.pan && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = layer.pan;
      src.connect(g).connect(p).connect(amp);
    } else {
      src.connect(g).connect(amp);
    }
    src.start(time, sound.lead + (v.skip || 0));
    started.push({ src, rate });
  }
  if (!started.length) {
    try { amp.disconnect(); } catch { /* never connected */ }
    return null;
  }

  const peak = dynamics(velocity);
  amp.gain.setValueAtTime(0, time);
  amp.gain.linearRampToValueAtTime(peak, time + attack);
  const rings = v.ringsOut && s.release === undefined && Number.isFinite(longest);
  const stopAt = rings ? time + longest + 0.05 : end + release * 1.6 + 0.05;
  if (!rings) amp.gain.setTargetAtTime(0, Math.max(end, time + attack), release / 4);
  for (const x of started) x.src.stop(stopAt);

  let wobble: { osc: OscillatorNode; depth: GainNode } | null = null;
  return {
    stop(at?: number) {
      const t = nowOf(ctx, at);
      try {
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0, t, 0.012);
        for (const s of started) { try { s.src.stop(t + 0.08); } catch { /* already stopped */ } }
        wobble?.osc.stop(t + 0.08);
      } catch { /* noop */ }
    },
    bend(semitones: number, at?: number) {
      const t = nowOf(ctx, at);
      const ratio = 2 ** (Math.max(-2, Math.min(2, semitones)) / 12);
      for (const s of started) {
        try {
          s.src.playbackRate.cancelScheduledValues(t);
          s.src.playbackRate.setTargetAtTime(s.rate * ratio, t, 0.005);
        } catch { /* already stopped */ }
      }
    },
    /** Mod wheel: vibrato, as a player would add it. A filtered sound also opens up. */
    modulate(amount01: number, at?: number) {
      const amt = Math.max(0, Math.min(1, amount01));
      const t = nowOf(ctx, at);
      try {
        if (filter) filter.frequency.setTargetAtTime(Math.min(20000, base * (1 + amt * 2)), t, 0.03);
        if (!wobble && amt > 0) {
          const osc = ctx.createOscillator();
          osc.frequency.value = 5.3;
          const depth = ctx.createGain();
          depth.gain.value = 0;
          osc.connect(depth);
          for (const s of started) depth.connect(s.src.playbackRate);
          osc.start(t);
          osc.stop(stopAt);
          wobble = { osc, depth };
        }
        // 35 cents either way at full wheel.
        wobble?.depth.gain.setTargetAtTime(amt * 0.0204 * started[0].rate, t, 0.05);
      } catch { /* already stopped */ }
    },
    level(amount01: number, at?: number) {
      const amt = Math.max(0, Math.min(1, amount01));
      const t = nowOf(ctx, at);
      try {
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(Math.max(0.0001, peak * amt), t, 0.015);
        if (!rings && t < end) amp.gain.setTargetAtTime(0, end, release / 4);
      } catch { /* already stopped */ }
    },
  };
}

/** The bank that answers a drum note a kit has no recording for: claps, congas, bells, shakers. */
export const SPARE_KIT = 'kit-hands';

/** The bank and piece a kit plays for a drum note. */
export function kitPiece(store: SoundStore, kit: RecordedKit, pitch: number): { bank: Bank; piece: number } | null {
  const own = store.peek(kit.bank);
  if (own) {
    const piece = pieceFor(own, pitch);
    if (piece >= 0) return { bank: own, piece };
  }
  const spare = store.peek(SPARE_KIT);
  if (own && spare) {
    const piece = pieceFor(spare, pitch);
    if (piece >= 0) return { bank: spare, piece };
  }
  return null;
}

export interface HitOptions {
  pitch: number;
  velocity: number;
  time: number;
  beat: number;
  pad?: KitPad;
  /** Kit-wide and pad tuning together, semitones. */
  tune?: number;
  /** Kit-wide and pad length together. */
  decay?: number;
  drive?: number;
}

export function playRecordedHit(ctx: BaseAudioContext, dest: AudioNode, store: SoundStore, kit: RecordedKit, hit: HitOptions): Voice | null {
  const found = kitPiece(store, kit, hit.pitch);
  if (!found) return null;
  const got = readyZone(store, ctx, found.bank, pickHit(found.bank, found.piece, hit.velocity, hit.beat));
  if (!got) return null;
  const { zone, sound } = got;
  const { time } = hit;
  const out = padIsNeutral(hit.pad) ? dest : padOutput(ctx, dest, hit.pad, 127, time).input;
  const amp = ctx.createGain();
  amp.connect(driveStage(ctx, out, hit.drive || 0));
  const level = dbToGain(zone.g + (kit.gain || 0) + HIT_GAIN_DB) * dynamics(hit.velocity);
  amp.gain.setValueAtTime(level, time);
  const src = ctx.createBufferSource();
  src.buffer = sound.buffer;
  const rate = 2 ** ((hit.tune || 0) / 12);
  src.playbackRate.setValueAtTime(rate, time);
  src.connect(amp);
  src.start(time, sound.lead);
  const natural = zone.f / found.bank.header.sr / rate;
  const length = Math.min(1, hit.decay ?? padDecay(hit.pad));
  if (length < 1) {
    // A recording can't ring longer than it did, so Length only shortens it, with a fade.
    const stopAt = time + Math.max(0.04, natural * length);
    amp.gain.setTargetAtTime(0, time + (stopAt - time) * 0.45, (stopAt - time) * 0.14);
    src.stop(stopAt + 0.02);
  } else {
    src.stop(time + natural + 0.05);
  }
  return {
    stop(at?: number) {
      const t = nowOf(ctx, at);
      try {
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0, t, 0.018);
        src.stop(t + 0.12);
      } catch { /* already stopped */ }
    },
  };
}

/** Drum notes this piece silences when it is hit (a closed hat stops an open one). */
export function cutsOf(store: SoundStore, kit: RecordedKit, pitch: number): number[] {
  const found = kitPiece(store, kit, pitch);
  return found ? found.bank.header.pieces?.[found.piece]?.cuts || [] : [];
}
