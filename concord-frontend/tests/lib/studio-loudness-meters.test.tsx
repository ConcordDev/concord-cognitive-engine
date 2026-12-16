import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({}) }));
vi.mock('@/components/studio/daw/engine-hooks', async () => {
  const React = await import('react');
  return { useBeatFrame: (fn: (b: number) => void) => { React.useEffect(() => { fn(0); }); } };
});

import { LiveLoudness, SHORT_TERM_BLOCKS } from '@/lib/daw/dsp/live-loudness';
import { integratedLoudness, loudnessRange, loudnessRangeFromShortTerm } from '@/lib/daw/dsp/loudness';
import { phaseLabel, phaseReading, scopePoints } from '@/lib/daw/phase-scope';
import { MasterLoudness, loudnessText } from '@/components/studio/booth/MasterLoudness';
import { PhaseScope } from '@/components/studio/booth/PhaseScope';
import type { MasterLoudnessReading } from '@/lib/daw/playback-engine';

const FS = 24000;

/** 1 kHz tone, each segment at its own level in dBFS. */
function tone(segments: Array<{ sec: number; db: number }>): Float32Array {
  const n = segments.reduce((a, s) => a + Math.round(s.sec * FS), 0);
  const out = new Float32Array(n);
  let i = 0;
  for (const s of segments) {
    const amp = Math.pow(10, s.db / 20);
    const end = i + Math.round(s.sec * FS);
    for (; i < end; i++) out[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / FS);
  }
  return out;
}

function feed(meter: LiveLoudness, x: Float32Array, upTo = x.length) {
  for (let i = 0; i < upTo; i += 2048) {
    const a = x.subarray(i, Math.min(upTo, i + 2048));
    meter.push(a, a, FS);
  }
}

describe('live loudness meter', () => {
  it('has no short-term reading until three seconds have played', () => {
    const m = new LiveLoudness();
    const x = tone([{ sec: 2.5, db: -20 }]);
    feed(m, x);
    expect(Number.isFinite(m.momentaryLufs())).toBe(true);
    expect(m.shortTermLufs()).toBe(-Infinity);
    expect(m.rangeLu()).toBe(0);
  });

  it('reads a steady tone the same on every scale, matching the offline meter', () => {
    const m = new LiveLoudness();
    const x = tone([{ sec: 6, db: -20 }]);
    feed(m, x);
    const offline = integratedLoudness([x, x], FS);
    expect(m.momentaryLufs()).toBeCloseTo(offline, 0);
    expect(m.shortTermLufs()).toBeCloseTo(offline, 0);
    expect(m.integratedLufs()).toBeCloseTo(offline, 0);
    expect(m.rangeLu()).toBeLessThan(0.5);
  });

  it('follows a jump in level: momentary first, short-term within three seconds', () => {
    const m = new LiveLoudness();
    const x = tone([{ sec: 6, db: -30 }, { sec: 6, db: -10 }]);
    const jump = 6 * FS;
    feed(m, x, jump + Math.round(0.6 * FS));
    const quiet = integratedLoudness([x.subarray(0, jump), x.subarray(0, jump)], FS);
    expect(m.momentaryLufs()).toBeGreaterThan(quiet + 15);
    expect(m.shortTermLufs()).toBeLessThan(m.momentaryLufs() - 5);
  });

  it('measures loudness range close to the offline report', () => {
    const m = new LiveLoudness();
    const x = tone([{ sec: 10, db: -24 }, { sec: 10, db: -12 }]);
    feed(m, x);
    const offline = loudnessRange([x, x], FS);
    expect(offline).toBeGreaterThan(9);
    expect(Math.abs(m.rangeLu() - offline)).toBeLessThan(1);
  });

  it('clears everything when playback stops', () => {
    const m = new LiveLoudness();
    feed(m, tone([{ sec: 4, db: -20 }]));
    m.reset();
    expect(m.momentaryLufs()).toBe(-Infinity);
    expect(m.shortTermLufs()).toBe(-Infinity);
    expect(m.rangeLu()).toBe(0);
  });

  it('uses the blocks that fit inside three seconds', () => {
    expect(SHORT_TERM_BLOCKS).toBe(27);
  });
});

describe('loudness range from short-term readings', () => {
  it('ignores silence and passages far below the rest', () => {
    const readings = [...Array(50).fill(-14), ...Array(50).fill(-8), ...Array(20).fill(-80), ...Array(10).fill(-45)];
    expect(loudnessRangeFromShortTerm(readings)).toBeCloseTo(6, 1);
  });

  it('is 0 with too little to measure', () => {
    expect(loudnessRangeFromShortTerm([])).toBe(0);
    expect(loudnessRangeFromShortTerm([-14])).toBe(0);
  });
});

describe('phase scope', () => {
  const n = 512;
  const sig = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 7));
  const inverted = sig.map((v) => -v);
  const noise = (seed: number) => {
    let s = seed;
    return Float32Array.from({ length: n }, () => { s = (s * 16807) % 2147483647; return (s / 2147483647 - 0.5) * 0.8; });
  };

  it('stands mono on the vertical and out-of-phase on the horizontal', () => {
    for (const p of scopePoints(sig, sig, 4)) expect(p.x).toBeCloseTo(0, 6);
    for (const p of scopePoints(sig, inverted, 4)) expect(p.y).toBeCloseTo(0, 6);
  });

  it('keeps points inside the scope', () => {
    const loud = new Float32Array(8).fill(2);
    for (const p of scopePoints(loud, loud, 1)) expect(Math.abs(p.y)).toBeLessThanOrEqual(1);
  });

  it('names mono, wide, out-of-phase and silent windows', () => {
    expect(phaseReading(sig, sig).zone).toBe('mono');
    expect(phaseReading(noise(3), noise(99)).zone).toBe('wide');
    expect(phaseReading(sig, inverted)).toEqual({ correlation: -1, zone: 'out-of-phase' });
    expect(phaseReading(new Float32Array(n), new Float32Array(n)).zone).toBe('silent');
    expect(phaseLabel('out-of-phase')).toMatch(/cancel in mono/);
  });

  it('shows the correlation and a plain warning when out of phase', () => {
    render(<PhaseScope read={() => ({ left: sig, right: inverted })} />);
    expect(screen.getByTestId('booth-phase-correlation')).toHaveTextContent('-1.00');
    expect(screen.getByTestId('booth-phase-correlation').dataset.zone).toBe('out-of-phase');
    expect(screen.getByTestId('booth-phase-label')).toHaveTextContent('Out of phase: parts will cancel in mono');
  });

  it('shows a plus sign and the mono label for a centred signal', () => {
    render(<PhaseScope read={() => ({ left: sig, right: sig })} />);
    expect(screen.getByTestId('booth-phase-correlation')).toHaveTextContent('+1.00');
    expect(screen.getByTestId('booth-phase-label')).toHaveTextContent('Close to mono');
  });
});

describe('master loudness panel', () => {
  const reading = (over: Partial<MasterLoudnessReading> = {}): MasterLoudnessReading => ({
    integratedLufs: -13.84,
    truePeakDbtp: -0.6,
    momentaryLufs: -11.2,
    shortTermLufs: -12.96,
    rangeLu: 5.43,
    ...over,
  });

  it('shows momentary, short-term, integrated, range and true peak', () => {
    render(<MasterLoudness read={() => reading()} readStereo={() => null} />);
    expect(screen.getByLabelText('Momentary LUFS')).toHaveTextContent('-11.2');
    expect(screen.getByLabelText('Short-term LUFS')).toHaveTextContent('-13.0');
    expect(screen.getByLabelText('Integrated LUFS')).toHaveTextContent('-13.8');
    expect(screen.getByLabelText('Range LU')).toHaveTextContent('5.4');
    expect(screen.getByLabelText('True peak dBTP')).toHaveTextContent('-0.6');
    expect(screen.getByLabelText('True peak dBTP').dataset.zone).toBe('clip');
  });

  it('shows dashes before anything has played', () => {
    const t = loudnessText(reading({ integratedLufs: -Infinity, truePeakDbtp: -Infinity, momentaryLufs: -Infinity, shortTermLufs: -Infinity, rangeLu: 0 }));
    expect(t).toEqual({ momentary: '—', shortTerm: '—', integrated: '—', range: '—', truePeak: '—', peakZone: 'ok' });
  });
});
