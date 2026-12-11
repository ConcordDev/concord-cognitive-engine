/**
 * Audio devices (insert effects) for Concord Studio.
 *
 * Built only from native Web Audio nodes with deterministic parameters (seeded
 * reverb impulse), so the live graph and the OfflineAudioContext export graph
 * are constructed by the same code and sound the same. All processing is
 * 32-bit float (Web Audio's native format).
 */

import type { EffectInstance } from '../types';
import { mulberry32, hashString, dbToGain } from './rng';
import { createPitchDevice } from './pitch/runtime';
import { pitchWorkletReady } from '../worklets/load-pitch-worklet';
import { PITCH_RANGES, pitchLatencySamples } from './pitch/core';
import { eq8HasBands } from './eq-bands';
import { createDeesser, createEightBand, createKeyedCompressor, createUtility } from './mix-devices';
import { bandSettings, crossovers, type MbBand } from '../multiband';

export interface DeviceNode {
  input: AudioNode;
  output: AudioNode;
  /** External sidechain key. Unset when the device listens to itself. */
  keyInput?: AudioNode;
  latencySamples?: number;
  reduction?: () => number;
  /**
   * Knobs a lane can move without rebuilding the device, keyed as in
   * automation-targets.ts. `rest` is the knob's own value, restored on stop.
   */
  automate?: Record<string, AutoParam>;
  dispose(): void;
}

export interface AutoParam {
  targets: Array<{ param: AudioParam; map: (v: number) => number }>;
  rest: number;
}

const clampFn = (lo: number, hi: number) => (v: number) => Math.max(lo, Math.min(hi, v));
const one = (param: AudioParam, map: (v: number) => number, rest: number): AutoParam => ({ targets: [{ param, map }], rest });

const num = (v: unknown, d: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/** Wet/dry wrapper for time-based effects. */
function wetDry(ctx: BaseAudioContext, wetPath: { input: AudioNode; output: AudioNode }, wet: number): DeviceNode {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wetG = ctx.createGain();
  const w = Math.max(0, Math.min(1, wet));
  dry.gain.value = 1 - w;
  wetG.gain.value = w;
  input.connect(dry).connect(output);
  input.connect(wetPath.input);
  wetPath.output.connect(wetG).connect(output);
  const unit = clampFn(0, 1);
  return {
    input,
    output,
    automate: { wet: { targets: [{ param: dry.gain, map: (v) => 1 - unit(v) }, { param: wetG.gain, map: unit }], rest: w } },
    dispose: () => { try { input.disconnect(); output.disconnect(); } catch { /* noop */ } },
  };
}

function chain(nodes: AudioNode[]): DeviceNode {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return {
    input: nodes[0],
    output: nodes[nodes.length - 1],
    dispose: () => nodes.forEach((n) => { try { n.disconnect(); } catch { /* noop */ } }),
  };
}

const irCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

export function reverbImpulse(ctx: BaseAudioContext, decaySec: number, preDelay: number, seedKey: string): AudioBuffer {
  let m = irCache.get(ctx);
  if (!m) { m = new Map(); irCache.set(ctx, m); }
  const key = `${decaySec.toFixed(2)}|${preDelay.toFixed(3)}|${seedKey}`;
  const hit = m.get(key);
  if (hit) return hit;
  const sr = ctx.sampleRate;
  const pre = Math.floor(Math.max(0, preDelay) * sr);
  const len = Math.max(1, Math.floor(Math.max(0.1, Math.min(10, decaySec)) * sr) + pre);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry32(hashString(seedKey) + ch * 7919);
    const d = buf.getChannelData(ch);
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre);
      d[i] = (rnd() * 2 - 1) * Math.pow(1 - t, 2.5) * 0.5;
    }
  }
  m.set(key, buf);
  return buf;
}

// ─── Noise gate ────────────────────────────────────────────────────────────
//
// A real downward gate built from native nodes (no worklet), so the live
// graph and the OfflineAudioContext export construct it identically:
//
//   in ─┬──────────────────────────────────────────────── VCA ── out
//       └─ |x| → envelope LP (release) → threshold curve → de-click LP ─┘ (drives VCA gain)
//
// The rectified signal is low-passed into an amplitude envelope whose time
// constant is the release; a WaveShaper maps envelope → gain (unity at or
// above the threshold, `range` dB of attenuation below it, 6 dB soft knee);
// a short low-pass removes zipper clicks. No look-ahead, so the track gets
// no extra latency. Loud hits open the gate within a few milliseconds
// (the envelope crosses the threshold early in its rise).

export const GATE_CURVE_SIZE = 65537;

/** WaveShaper curve over input [-1, 1]: envelope amplitude → gate gain. */
export function gateCurve(thresholdDb: number, rangeDb: number, n = GATE_CURVE_SIZE): Float32Array<ArrayBuffer> {
  const thr = dbToGain(Math.max(-100, Math.min(0, thresholdDb)));
  const floor = dbToGain(Math.max(-100, Math.min(0, rangeDb)));
  const knee = thr / dbToGain(6);
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.abs((i * 2) / (n - 1) - 1);
    if (x >= thr) curve[i] = 1;
    else if (x <= knee) curve[i] = floor;
    else curve[i] = floor + (1 - floor) * ((x - knee) / (thr - knee));
  }
  return curve;
}

/** Steady-state gate gain for a sustained input at `levelDb` peak (what the curve settles to). */
export function gateGainFor(levelDb: number, thresholdDb: number, rangeDb: number, n = 8193): number {
  const c = gateCurve(thresholdDb, rangeDb, n);
  const x = Math.min(1, dbToGain(levelDb));
  return c[Math.round(((x + 1) / 2) * (n - 1))];
}

/** Low-pass cutoff (Hz) whose time constant is `sec`. */
export function cutoffForTime(sec: number): number {
  return 1 / (2 * Math.PI * Math.max(0.0005, sec));
}

export const GATE_DEFAULTS = { threshold: -45, range: -60, release: 0.12 } as const;

function createGate(ctx: BaseAudioContext, p: Record<string, unknown>): DeviceNode {
  const threshold = num(p.threshold, GATE_DEFAULTS.threshold);
  const range = num(p.range, GATE_DEFAULTS.range);
  const release = Math.max(0.01, Math.min(2, num(p.release, GATE_DEFAULTS.release)));
  const input = ctx.createGain();
  const output = ctx.createGain();
  const vca = ctx.createGain();
  vca.gain.value = 0; // set entirely by the control signal below
  input.connect(vca).connect(output);

  const rect = ctx.createWaveShaper();
  const rc = new Float32Array(1025);
  for (let i = 0; i < rc.length; i++) rc[i] = Math.abs((i * 2) / (rc.length - 1) - 1);
  rect.curve = rc;
  const env = ctx.createBiquadFilter();
  env.type = 'lowpass';
  env.frequency.value = cutoffForTime(release);
  env.Q.value = 0;
  // Mean of a full-wave-rectified sine is 2/π of its peak: scale back to peak.
  const envGain = ctx.createGain();
  envGain.gain.value = Math.PI / 2;
  const shaper = ctx.createWaveShaper();
  shaper.curve = gateCurve(threshold, range);
  const declick = ctx.createBiquadFilter();
  declick.type = 'lowpass';
  declick.frequency.value = cutoffForTime(0.002);
  declick.Q.value = 0;
  const key = ctx.createGain();
  const external = typeof p.sidechain === 'string' && p.sidechain.length > 0;
  const hpfHz = num(p.scHpf, 0);
  const keyNodes: AudioNode[] = [];
  let src: AudioNode = external ? key : input;
  if (hpfHz > 20) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = Math.min(5000, hpfHz);
    hp.Q.value = 0.707;
    src.connect(hp);
    src = hp;
    keyNodes.push(hp);
  }
  src.connect(rect);
  rect.connect(env).connect(envGain).connect(shaper).connect(declick).connect(vca.gain);
  const nodes: AudioNode[] = [input, output, vca, rect, env, envGain, shaper, declick, key, ...keyNodes];
  return {
    input,
    output,
    keyInput: external ? key : undefined,
    dispose: () => nodes.forEach((n) => { try { n.disconnect(); } catch { /* noop */ } }),
  };
}

function createEq3(ctx: BaseAudioContext, p: Record<string, unknown>): DeviceNode {
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = num(p.lowFreq, 200);
  low.gain.value = num(p.lowGain, 0);
  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = num(p.midFreq, 1000);
  mid.Q.value = num(p.midQ, 0.9);
  mid.gain.value = num(p.midGain, 0);
  const high = ctx.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = num(p.highFreq, 6000);
  high.gain.value = num(p.highGain, 0);
  const nodes: AudioNode[] = [];
  if (num(p.highPass, 0) > 0) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = num(p.highPass, 80);
    hp.Q.value = 0.707;
    nodes.push(hp);
  }
  nodes.push(low, mid, high);
  return chain(nodes);
}

export function createDevice(ctx: BaseAudioContext, effect: EffectInstance): DeviceNode | null {
  const p = effect.params || {};
  switch (effect.type) {
    case 'eq8':
    case 'parametricEQ':
      if (eq8HasBands(p)) return createEightBand(ctx, p);
      // Legacy eq8 stored a 3-band curve. Keep that sound until the user opts into bands.
      return createEq3(ctx, p);
    case 'eq3':
      return createEq3(ctx, p);
    case 'deesser':
      return createDeesser(ctx, p);
    case 'utility': {
      const u = createUtility(ctx, p);
      return { ...u, automate: { gain: one(u.gainParam, (v) => dbToGain(Math.max(-60, Math.min(24, v))), Math.max(-60, Math.min(24, num(p.gain, 0)))) } };
    }
    case 'compressor': {
      const external = typeof p.sidechain === 'string' && String(p.sidechain).length > 0;
      if (external) return createKeyedCompressor(ctx, p, true);
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = num(p.threshold, -18);
      c.ratio.value = num(p.ratio, 3);
      c.attack.value = num(p.attack, 0.01);
      c.release.value = num(p.release, 0.2);
      // Leave the browser knee (30 dB) when the project has no knee, so old compressors stay put.
      if (p.knee != null && Number.isFinite(Number(p.knee))) c.knee.value = Number(p.knee);
      const makeup = ctx.createGain();
      const auto = num(p.autoMakeup, 0) !== 0;
      const makeupDb = auto ? Math.max(0, -num(p.threshold, -18) * (1 - 1 / Math.max(1, num(p.ratio, 3))) * 0.5) : num(p.makeup, 0);
      makeup.gain.value = dbToGain(makeupDb);
      return {
        ...chain([c, makeup]),
        reduction: () => c.reduction,
        automate: {
          threshold: one(c.threshold, clampFn(-100, 0), c.threshold.value),
          ratio: one(c.ratio, clampFn(1, 20), c.ratio.value),
          makeup: one(makeup.gain, (v) => dbToGain(Math.max(0, Math.min(24, v))), makeupDb),
        },
      };
    }
    case 'filter':
    case 'autoFilter': {
      const f = ctx.createBiquadFilter();
      const t = String(p.type || 'lowpass') as BiquadFilterType;
      f.type = ['lowpass', 'highpass', 'bandpass', 'notch', 'lowshelf', 'highshelf', 'peaking', 'allpass'].includes(t) ? t : 'lowpass';
      f.frequency.value = num(p.frequency, 1000);
      f.Q.value = num(p.resonance, 0.707);
      return {
        ...chain([f]),
        automate: {
          frequency: one(f.frequency, clampFn(10, 22000), f.frequency.value),
          resonance: one(f.Q, clampFn(0.0001, 30), f.Q.value),
        },
      };
    }
    case 'limiter': {
      // Live-safe brickwall approximation. Exports additionally run the
      // look-ahead true-peak limiter (dsp/limiter.ts) on the rendered mix.
      const pre = ctx.createGain();
      pre.gain.value = dbToGain(num(p.gain, 0));
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = num(p.ceiling, -1);
      c.ratio.value = 20;
      c.attack.value = 0.001;
      c.release.value = num(p.release, 0.1);
      c.knee.value = 0;
      return {
        ...chain([pre, c]),
        automate: {
          gain: one(pre.gain, (v) => dbToGain(Math.max(-24, Math.min(24, v))), num(p.gain, 0)),
          ceiling: one(c.threshold, clampFn(-24, 0), c.threshold.value),
        },
      };
    }
    case 'reverb': {
      const conv = ctx.createConvolver();
      conv.normalize = true;
      conv.buffer = reverbImpulse(ctx, num(p.decay, 2), num(p.preDelay, 0.01), effect.id || 'rv');
      return wetDry(ctx, { input: conv, output: conv }, num(effect.wet, 0.25));
    }
    case 'delay':
    case 'pingPongDelay': {
      const delay = ctx.createDelay(4);
      delay.delayTime.value = Math.min(4, Math.max(0.001, num(p.time, 0.375)));
      const fb = ctx.createGain();
      fb.gain.value = Math.min(0.92, Math.max(0, num(p.feedback, 0.3)));
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = num(p.tone, 6000);
      delay.connect(tone).connect(fb).connect(delay);
      const dev = wetDry(ctx, { input: delay, output: tone }, num(effect.wet, 0.25));
      dev.automate = {
        ...dev.automate,
        time: one(delay.delayTime, clampFn(0.001, 4), delay.delayTime.value),
        feedback: one(fb.gain, clampFn(0, 0.92), fb.gain.value),
        tone: one(tone.frequency, clampFn(20, 22000), tone.frequency.value),
      };
      return dev;
    }
    case 'distortion':
    case 'overdrive': {
      const amount = Math.max(0, num(p.amount, 30));
      const shaper = ctx.createWaveShaper();
      const n = 4096;
      const curve = new Float32Array(n);
      const k = amount;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        curve[i] = ((1 + k / 10) * x) / (1 + (k / 10) * Math.abs(x));
      }
      shaper.curve = curve;
      shaper.oversample = '4x';
      return wetDry(ctx, { input: shaper, output: shaper }, num(effect.wet, 1));
    }
    case 'chorus':
    case 'flanger': {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = num(p.delay, 0.012);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = num(p.rate, 0.8);
      const depth = ctx.createGain();
      depth.gain.value = num(p.depth, 0.5) * 0.003;
      lfo.connect(depth).connect(d.delayTime);
      lfo.start(0);
      const dev = wetDry(ctx, { input: d, output: d }, num(effect.wet, 0.3));
      dev.automate = {
        ...dev.automate,
        rate: one(lfo.frequency, clampFn(0.01, 20), lfo.frequency.value),
        depth: one(depth.gain, (v) => Math.max(0, Math.min(1, v)) * 0.003, num(p.depth, 0.5)),
      };
      const disp = dev.dispose;
      dev.dispose = () => { try { lfo.stop(); lfo.disconnect(); } catch { /* noop */ } disp(); };
      return dev;
    }
    case 'stereoWidener': {
      // Mid/side width with mono-compatible lows: content below `monoBelow` Hz is summed to mono.
      const width = Math.max(0, Math.min(2, num(p.width, 1)));
      const monoBelow = num(p.monoBelow, 0);
      const input = ctx.createGain();
      const output = ctx.createGain();
      const split = ctx.createChannelSplitter(2);
      const merge = ctx.createChannelMerger(2);
      input.connect(split);
      // M = (L+R)/2, S = (L-R)/2; L' = M + wS, R' = M - wS
      const mid = ctx.createGain(); mid.gain.value = 0.5;
      const sideL = ctx.createGain(); sideL.gain.value = 0.5;
      const sideR = ctx.createGain(); sideR.gain.value = -0.5;
      split.connect(mid, 0); split.connect(mid, 1);
      split.connect(sideL, 0); split.connect(sideR, 1);
      const side = ctx.createGain(); side.gain.value = width;
      sideL.connect(side); sideR.connect(side);
      let sideOut: AudioNode = side;
      if (monoBelow > 0) {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = monoBelow;
        side.connect(hp);
        sideOut = hp;
      }
      const sideInv = ctx.createGain(); sideInv.gain.value = -1;
      sideOut.connect(sideInv);
      mid.connect(merge, 0, 0); mid.connect(merge, 0, 1);
      sideOut.connect(merge, 0, 0);
      sideInv.connect(merge, 0, 1);
      merge.connect(output);
      return {
        input,
        output,
        automate: { width: one(side.gain, clampFn(0, 2), width) },
        dispose: () => { try { input.disconnect(); merge.disconnect(); } catch { /* noop */ } },
      };
    }
    case 'multibandCompressor': {
      // 3-band (LR4 crossovers at low / high), with threshold, ratio and gain per band.
      const x = crossovers(p);
      const input = ctx.createGain();
      const output = ctx.createGain();
      const bq = (type: BiquadFilterType, f: number) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = 0.7071; return b; };
      const band = (name: MbBand) => {
        const s = bandSettings(p, name);
        const c = ctx.createDynamicsCompressor();
        c.threshold.value = s.threshold;
        c.ratio.value = s.ratio;
        c.attack.value = num(p.attack, 0.02);
        c.release.value = num(p.release, 0.25);
        c.knee.value = 6;
        const g = ctx.createGain();
        g.gain.value = dbToGain(s.gain);
        c.connect(g);
        return { in: c, out: g };
      };
      const l1 = bq('lowpass', x.low), l2 = bq('lowpass', x.low);
      const h1 = bq('highpass', x.low), h2 = bq('highpass', x.low);
      const m1 = bq('lowpass', x.high), m2 = bq('lowpass', x.high);
      const t1 = bq('highpass', x.high), t2 = bq('highpass', x.high);
      const bl = band('low'), bm = band('mid'), bh = band('high');
      const makeup = ctx.createGain(); makeup.gain.value = dbToGain(num(p.makeup, 0));
      input.connect(l1).connect(l2).connect(bl.in);
      input.connect(h1).connect(h2);
      h2.connect(m1).connect(m2).connect(bm.in);
      h2.connect(t1).connect(t2).connect(bh.in);
      bl.out.connect(makeup); bm.out.connect(makeup); bh.out.connect(makeup);
      makeup.connect(output);
      return { input, output, dispose: () => { try { input.disconnect(); output.disconnect(); makeup.disconnect(); } catch { /* noop */ } } };
    }
    case 'gate':
      return createGate(ctx, p);
    case 'pitchCorrect': {
      const node = createPitchDevice(ctx, effect);
      if (!node) return null;
      const idx = Math.max(0, Math.min(PITCH_RANGES.length - 1, Math.round(num(p.range, 1))));
      const mode = num(p.quality, 0) !== 0 ? 'quality' as const : 'low' as const;
      return { ...node, latencySamples: pitchLatencySamples(ctx.sampleRate || 48000, PITCH_RANGES[idx].minHz, mode) };
    }
    default:
      return null;
  }
}

/** A chain of devices with a stable input/output. Rebuild with `set(effects)`. */
export class DeviceChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private devices: Array<{ id: string; node: DeviceNode }> = [];
  private key = '';
  constructor(private ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);
  }

  set(effects: EffectInstance[] | undefined): void {
    const list = (effects || []).filter((e) => e && e.enabled !== false);
    // Pitch params are pushed to the worklet without rebuilding the node.
    // Readiness is part of the key so the node appears once addModule succeeds.
    const key = JSON.stringify(list.map((e) => e.type === 'pitchCorrect' ? [e.id, e.type, e.enabled] : [e.id, e.type, e.wet, e.params])) + (pitchWorkletReady() ? '|pw' : '');
    if (key === this.key) return;
    this.key = key;
    try { this.input.disconnect(); } catch { /* noop */ }
    this.devices.forEach((d) => d.node.dispose());
    this.devices = [];
    let last: AudioNode = this.input;
    for (const e of list) {
      const d = createDevice(this.ctx, e);
      if (!d) continue;
      last.connect(d.input);
      last = d.output;
      this.devices.push({ id: e.id, node: d });
    }
    last.connect(this.output);
  }

  latencySamples(): number {
    return this.devices.reduce((sum, d) => sum + (d.node.latencySamples || 0), 0);
  }

  keyInput(effectId: string): AudioNode | null {
    return this.devices.find((d) => d.id === effectId)?.node.keyInput || null;
  }

  /** A device knob that a lane can move, or null when the device cannot be automated live. */
  autoParam(effectId: string, key: string): AutoParam | null {
    return this.devices.find((d) => d.id === effectId)?.node.automate?.[key] || null;
  }

  /** Drop scheduled lane moves and put every knob back to its own value. */
  restoreAutomation(): void {
    for (const d of this.devices) {
      for (const a of Object.values(d.node.automate || {})) {
        for (const t of a.targets) {
          try {
            t.param.cancelScheduledValues(0);
            t.param.value = t.map(a.rest);
          } catch { /* noop */ }
        }
      }
    }
  }

  reductionDb(effectId: string): number {
    const fn = this.devices.find((d) => d.id === effectId)?.node.reduction;
    return fn ? fn() : 0;
  }

  dispose(): void {
    try { this.input.disconnect(); this.output.disconnect(); } catch { /* noop */ }
    this.devices.forEach((d) => d.node.dispose());
    this.devices = [];
  }
}
