import { describe, expect, it } from 'vitest';
import { detectTempo, projectBpmFrom } from '@/lib/daw/dsp/tempo-detect';

const SR = 44100;

/** A drum loop: kick on 1 and 3, snare on 2 and 4, hats on eighths, plus a sustained pad. */
function groove(bpm: number, seconds: number, swingNoise = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  const beat = (60 / bpm) * SR;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const hit = (at: number, len: number, f: (t: number) => number) => {
    for (let i = 0; i < len && at + i < out.length; i++) out[Math.round(at) + i] += f(i / SR);
  };
  for (let b = 0; b * beat < out.length; b++) {
    const t0 = b * beat + swingNoise * rnd() * SR * 0.01;
    if (b % 2 === 0) hit(t0, 6000, (t) => 0.8 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t * 18));
    else hit(t0, 5000, (t) => 0.5 * rnd() * Math.exp(-t * 25));
    hit(t0, 1500, (t) => 0.15 * rnd() * Math.exp(-t * 80));
    hit(t0 + beat / 2, 1500, (t) => 0.12 * rnd() * Math.exp(-t * 80));
  }
  for (let i = 0; i < out.length; i++) out[i] += 0.05 * Math.sin((2 * Math.PI * 220 * i) / SR);
  return out;
}

describe('detectTempo', () => {
  for (const bpm of [80, 92, 96, 120, 128, 140]) {
    it(`finds ${bpm} BPM in a drum loop`, () => {
      const est = detectTempo([groove(bpm, 30, 1)], SR);
      expect(est).not.toBeNull();
      expect(Math.abs(est!.bpm - bpm)).toBeLessThanOrEqual(0.3);
      expect(projectBpmFrom(est!)).toBe(bpm);
    });
  }

  // Very slow and very fast grooves are ambiguous by nature (70 with eighth
  // hats can read as 140; 160 and drum and bass are often felt at half time). The grid
  // still lines up at half or double, so either is accepted.
  for (const bpm of [70, 160, 174]) {
    it(`lands on ${bpm} BPM or its half/double`, () => {
      const est = detectTempo([groove(bpm, 30, 1)], SR)!;
      const ok = [bpm, bpm * 2, bpm / 2].some((b) => Math.abs(est.bpm - b) <= 0.5);
      expect(ok, `got ${est.bpm}`).toBe(true);
    });
  }

  it('works on stereo at 48 kHz', () => {
    const g = groove(100, 20);
    // resample-free: same samples played at 48 kHz are 100 * 48000/44100 BPM
    const est = detectTempo([g, g], 48000);
    expect(Math.abs(est!.bpm - (100 * 48000) / 44100)).toBeLessThanOrEqual(1);
  });

  it('gives up on audio with no pulse', () => {
    const tone = new Float32Array(SR * 20);
    for (let i = 0; i < tone.length; i++) tone[i] = 0.3 * Math.sin((2 * Math.PI * 330 * i) / SR);
    expect(detectTempo([tone], SR)).toBeNull();
    expect(detectTempo([new Float32Array(SR * 20)], SR)).toBeNull();
  });

  it('reads a quiet master the same as a loud one', () => {
    const g = groove(96, 20);
    const quiet = g.map((v) => v * 0.01);
    expect(detectTempo([quiet], SR)!.bpm).toBe(detectTempo([g], SR)!.bpm);
  });

  it('needs a few seconds of audio', () => {
    expect(detectTempo([groove(120, 3)], SR)).toBeNull();
  });
});
