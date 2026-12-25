import { describe, it, expect } from 'vitest';
import { fitEq, LOUDEST, matchMaster, MATCH_HZ, MOST_EQ_DB, toneGap, toneShape } from '@/lib/daw/match-master';
import { toneOf } from '@/lib/daw/vocal/tone';
import { bandMagnitude, readEqBands } from '@/lib/daw/dsp/eq-bands';
import { integratedLoudness } from '@/lib/daw/dsp/loudness';
import { masterOrder, matchedTarget } from '@/lib/daw/master-chain';
import { createProject } from '@/lib/daw/project';
import { ReferencePlayer } from '@/lib/daw/reference';
import type { DAWProject } from '@/lib/daw/types';
import type { PcmAudio, renderProject } from '@/lib/daw/render';

const SR = 44100;

/** Noise through a one-pole filter: `dark` near 1 has little treble. */
function band(dark: number, level: number, seconds = 8, side = 0.2, seed = 5): PcmAudio {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s / 2147483647) * 2 - 1; };
  const n = seconds * SR;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  let m = 0;
  let d = 0;
  for (let i = 0; i < n; i++) {
    m = dark * m + (1 - dark) * rnd();
    d = dark * d + (1 - dark) * rnd();
    l[i] = level * (m + side * d);
    r[i] = level * (m - side * d);
  }
  return { channels: [l, r], sampleRate: SR };
}

/** Runs the mastering devices for real, on the numbers they were given. */
function studio(mix: PcmAudio): typeof renderProject {
  return (async (p: DAWProject) => {
    const m = p.masteringChain;
    if (!m.enabled) return { ...mix, channels: mix.channels.map((c) => c.slice()) };
    const bands = m.eq.type === 'eq8' ? readEqBands(m.eq.params) : [];
    const gain = Math.pow(10, Number(m.limiter.params.gain || 0) / 20);
    const channels = mix.channels.map((c) => {
      let x = c.slice();
      for (const b of bands) if (b.gain) x = biquad(x, b);
      return x.map((v) => Math.tanh(v * gain * 1.2) / 1.2);
    });
    return { channels, sampleRate: mix.sampleRate };
  }) as unknown as typeof renderProject;
}

function biquad(x: Float32Array, b: ReturnType<typeof readEqBands>[number]): Float32Array {
  const A = Math.pow(10, b.gain / 40);
  const w = (2 * Math.PI * b.freq) / SR;
  const c = Math.cos(w);
  const al = Math.sin(w) / (2 * b.q);
  const k = 2 * Math.sqrt(A) * al;
  const s = b.type === 'lowshelf' ? 1 : -1;
  const [b0, b1, b2, a0, a1, a2] = b.type === 'peak'
    ? [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A]
    : [A * (A + 1 - s * (A - 1) * c + k), s * 2 * A * (A - 1 - s * (A + 1) * c), A * (A + 1 - s * (A - 1) * c - k), A + 1 + s * (A - 1) * c + k, -s * 2 * (A - 1 + s * (A + 1) * c), A + 1 + s * (A - 1) * c - k];
  const y = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

describe('fitting the EQ', () => {
  it('draws the curve it was asked for', () => {
    const want = MATCH_HZ.map((f) => 3 * Math.log10(f / 700));
    const bands = fitEq(want);
    const got = MATCH_HZ.map((f) => bands.reduce((s, b) => s + 20 * Math.log10(bandMagnitude(b, f, 48000)), 0));
    const mean = got.reduce((a, b) => a + b, 0) / got.length;
    const wantMean = want.reduce((a, b) => a + b, 0) / want.length;
    got.forEach((v, i) => expect(Math.abs(v - mean - (want[i] - wantMean))).toBeLessThan(0.9));
  });

  it('asks for nothing when nothing is off, and never goes past the limit', () => {
    expect(fitEq(MATCH_HZ.map(() => 4)).every((b) => Math.abs(b.gain) < 0.05)).toBe(true);
    expect(fitEq(MATCH_HZ.map((f) => (f < 300 ? 30 : -30))).every((b) => Math.abs(b.gain) <= MOST_EQ_DB)).toBe(true);
  });
});

describe('reading a song’s tone', () => {
  it('ignores loudness and hears brightness', () => {
    const a = toneShape(toneOf(band(0.9, 0.5).channels, SR)!);
    const b = toneShape(toneOf(band(0.9, 0.05).channels, SR)!);
    const bright = toneShape(toneOf(band(0.5, 0.5).channels, SR)!);
    expect(toneGap(a, b)).toBeLessThan(0.05);
    expect(bright.at(-1)! - a.at(-1)!).toBeGreaterThan(3);
  });

  it('measures width, and has nothing to say about silence', () => {
    expect(toneOf(band(0.9, 0.5, 4, 0).channels, SR)!.sideDb).toBe(-Infinity);
    expect(toneOf(band(0.9, 0.5, 4, 0.5).channels, SR)!.sideDb).toBeCloseTo(-6, 0);
    expect(toneOf([new Float32Array(SR)], SR)).toBeNull();
    expect(toneOf([new Float32Array(10)], SR)).toBeNull();
  });
});

describe('mastering to a reference', () => {
  const project = createProject('Song');

  it('lands near the reference in tone and loudness, on the song’s own devices', async () => {
    const mix = band(0.93, 0.35);
    const ref = band(0.8, 0.9);
    const steps: string[] = [];
    const r = await matchMaster(project, new Map(), { name: 'My favourite.mp3', pcm: ref }, { amount: 1, render: studio(mix), onProgress: (l) => steps.push(l) });
    const goal = Math.max(-20, Math.min(LOUDEST, integratedLoudness(ref.channels, SR)));
    expect(r.toneGapAfter).toBeLessThan(r.toneGapBefore * 0.45);
    expect(Math.abs(r.afterLufs - goal)).toBeLessThan(0.7);
    expect(r.project.masteringChain).toMatchObject({ enabled: true, matchedTo: 'My favourite', eq: { type: 'eq8' } });
    expect(masterOrder(r.project.masteringChain)).toHaveLength(4);
    expect(r.notes[0]).toMatch(/more treble/);
    expect(steps.at(-1)).toBe('Done');
    expect(project.masteringChain.matchedTo).toBeUndefined();
  });

  it('leaves the tone alone at 0% and still matches the loudness', async () => {
    const r = await matchMaster(project, new Map(), { name: 'x', pcm: band(0.6, 0.8) }, { amount: 0, render: studio(band(0.93, 0.35)) });
    expect(readEqBands(r.project.masteringChain.eq.params).every((b) => b.gain === 0)).toBe(true);
    expect(r.notes[0]).toMatch(/left alone/);
  });

  it('says so when it cannot', async () => {
    const quiet: PcmAudio = { channels: [new Float32Array(SR * 4)], sampleRate: SR };
    await expect(matchMaster(project, new Map(), { name: 'x', pcm: quiet }, { render: studio(band(0.9, 0.3)) })).rejects.toThrow(/reference is silent/);
    await expect(matchMaster(project, new Map(), { name: 'x', pcm: band(0.9, 0.3) }, { render: studio(quiet) })).rejects.toThrow(/Your song is silent/);
  });

  it('exports where it was mastered to, unless mastering is off', () => {
    const chain = { ...project.masteringChain, enabled: true, matchedTo: 'Ref', loudnessTarget: -9 };
    expect(matchedTarget({ masteringChain: chain })).toEqual({ name: 'Ref', lufs: -9, ceilingDb: -1 });
    expect(matchedTarget({ masteringChain: { ...chain, enabled: false } })).toBeNull();
    expect(matchedTarget(project)).toBeNull();
  });

  it('gives the loaded reference to the matcher', () => {
    const g = { gain: { value: 0 }, connect() {}, disconnect() {} };
    const player = new ReferencePlayer({ currentTime: 0, createGain: () => g, createBufferSource: () => ({}) } as never, {} as never, g as never);
    expect(player.audio()).toBeNull();
    const data = band(0.9, 0.3, 1).channels;
    player.loadBuffer('Ref', { numberOfChannels: 2, sampleRate: SR, duration: 1, getChannelData: (c: number) => data[c] } as never);
    expect(player.audio()!.channels).toHaveLength(2);
  });
});
