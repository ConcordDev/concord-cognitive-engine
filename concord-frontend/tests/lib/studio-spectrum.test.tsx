import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({}) }));
vi.mock('@/components/studio/daw/engine-hooks', async () => {
  const React = await import('react');
  return { useBeatFrame: (fn: (b: number) => void) => { React.useEffect(() => { fn(0); }); } };
});

import {
  SPECTRUM_FLOOR_DB,
  binsToBands,
  fmtHz,
  freqToX,
  holdPeaks,
  levelToY,
  makeBands,
  strongestBand,
  tilt,
} from '@/lib/daw/spectrum';
import { SpectrumAnalyzer } from '@/components/studio/booth/SpectrumAnalyzer';

const FS = 48000;
const FFT = 8192;
const bands = makeBands();

/** Analyser-style bins: everything at the floor except a peak at `hz`. */
function binsWithPeak(hz: number, db = -6) {
  const bins = new Float32Array(FFT / 2).fill(-120);
  bins[Math.round(hz / (FS / FFT))] = db;
  return bins;
}

const bandOf = (hz: number) => bands.findIndex((b) => hz >= b.lo && hz < b.hi);

describe('spectrum bands', () => {
  it('covers 20 Hz to 20 kHz in sixth-octave steps centred on 1 kHz', () => {
    expect(bands[0].center).toBeGreaterThanOrEqual(20);
    expect(bands[0].lo).toBeLessThan(21);
    expect(bands[bands.length - 1].center).toBeLessThanOrEqual(20000);
    expect(bands[bands.length - 1].hi).toBeGreaterThan(19000);
    expect(bands).toHaveLength(59);
    for (const b of bands) expect(b.hi / b.lo).toBeCloseTo(Math.pow(2, 1 / 6), 6);
    for (let i = 1; i < bands.length; i++) expect(bands[i].lo).toBeCloseTo(bands[i - 1].hi, 6);
    expect(bands.some((b) => Math.abs(b.center - 1000) < 1e-9)).toBe(true);
    expect(fmtHz(bands[bandOf(63)].center)).toBe('63 Hz');
  });

  it('puts a 1 kHz tone in the band holding 1 kHz', () => {
    const levels = binsToBands(binsWithPeak(1000), FS, FFT, bands);
    const i = bandOf(1000);
    expect(levels[i]).toBeCloseTo(-6, 0);
    expect(Math.max(...levels.filter((_, j) => j !== i))).toBe(SPECTRUM_FLOOR_DB);
    expect(strongestBand(levels, bands)?.center).toBeCloseTo(bands[i].center);
  });

  it('adds power across bins, so broadband noise rises with band width', () => {
    const flat = new Float32Array(FFT / 2).fill(-60);
    const levels = binsToBands(flat, FS, FFT, bands);
    expect(levels[bandOf(10000)]).toBeGreaterThan(levels[bandOf(200)] + 15);
  });

  it('reads the nearest bin for low bands narrower than one bin', () => {
    const levels = binsToBands(binsWithPeak(23.4, -10), FS, FFT, bands);
    expect(levels[bandOf(23)]).toBeCloseTo(-10, 0);
  });

  it('treats -Infinity bins as the floor', () => {
    const silent = new Float32Array(FFT / 2).fill(-Infinity);
    expect(Array.from(binsToBands(silent, FS, FFT, bands)).every((v) => v === SPECTRUM_FLOOR_DB)).toBe(true);
    expect(strongestBand(binsToBands(silent, FS, FFT, bands), bands)).toBeNull();
  });
});

describe('spectrum display', () => {
  it('tilts around 1 kHz', () => {
    expect(tilt(-20, 1000, 4.5)).toBe(-20);
    expect(tilt(-20, 2000, 4.5)).toBeCloseTo(-15.5);
    expect(tilt(-20, 500, 4.5)).toBeCloseTo(-24.5);
  });

  it('holds peaks and lets them fall back slowly', () => {
    const held = holdPeaks(new Float32Array([-10, -40]), new Float32Array([-30, -20]), 0.5, 12);
    expect(Array.from(held)).toEqual([-16, -20]);
  });

  it('maps levels and frequencies onto the canvas', () => {
    expect(levelToY(0)).toBe(0);
    expect(levelToY(SPECTRUM_FLOOR_DB)).toBe(1);
    expect(levelToY(10)).toBe(0);
    expect(freqToX(20)).toBe(0);
    expect(freqToX(20000)).toBe(1);
    expect(freqToX(632.5)).toBeCloseTo(0.5, 2);
  });

  it('names frequencies the way engineers say them', () => {
    expect(fmtHz(63)).toBe('63 Hz');
    expect(fmtHz(1000)).toBe('1 kHz');
    expect(fmtHz(2500)).toBe('2.5 kHz');
    expect(fmtHz(12600)).toBe('13 kHz');
  });
});

describe('SpectrumAnalyzer panel', () => {
  it('names the strongest band of the master', () => {
    render(<SpectrumAnalyzer read={() => ({ bins: binsWithPeak(63), sampleRate: FS, fftSize: FFT })} />);
    expect(screen.getByTestId('booth-spectrum-strongest')).toHaveTextContent(fmtHz(bands[bandOf(63)].center));
    expect(screen.getByRole('img', { name: 'Master spectrum, 20 Hz to 20 kHz' })).toBeInTheDocument();
  });

  it('shows a dash when the master is silent or not running', () => {
    render(<SpectrumAnalyzer read={() => null} />);
    expect(screen.getByTestId('booth-spectrum-strongest')).toHaveTextContent('—');
  });

  it('starts with the slope on and peak hold off, and toggles both', () => {
    render(<SpectrumAnalyzer read={() => ({ bins: binsWithPeak(1000), sampleRate: FS, fftSize: FFT })} />);
    const slope = screen.getByLabelText('Slope 4.5 dB/oct') as HTMLInputElement;
    const hold = screen.getByLabelText('Hold peaks') as HTMLInputElement;
    expect(slope.checked).toBe(true);
    expect(hold.checked).toBe(false);
    fireEvent.click(slope);
    fireEvent.click(hold);
    expect(slope.checked).toBe(false);
    expect(hold.checked).toBe(true);
    expect(screen.getByTestId('booth-spectrum-strongest')).toHaveTextContent('1 kHz');
  });
});
