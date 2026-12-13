/**
 * A render under 3 seconds has no short-term loudness or loudness range,
 * so the report says it needs 3 s of audio instead of showing −∞ and 0.0 LU.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LoudnessTable } from '@/components/studio/daw/Dialogs';
import { measureLoudness, SHORT_TERM_SECONDS } from '@/lib/daw/dsp/loudness';

const FS = 48000;
function tone(seconds: number): Float32Array[] {
  const n = Math.round(seconds * FS);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = 0.3 * Math.sin((2 * Math.PI * 1000 * i) / FS);
  return [ch, ch.slice()];
}

describe('export report on a short render', () => {
  it('records how long the measured audio was', () => {
    expect(measureLoudness(tone(1.7), FS).seconds).toBeCloseTo(1.7, 3);
    expect(measureLoudness([], FS).seconds).toBe(0);
  });

  it('says "needs 3 s of audio" for short-term max and range on a one-bar render', () => {
    const r = measureLoudness(tone(1.7), FS); // one bar at 140 BPM
    expect(r.shortTermMaxLufs).toBe(-Infinity);
    render(<LoudnessTable r={r} />);
    const text = screen.getByTestId('studio-loudness-report').textContent || '';
    expect(text.match(new RegExp(`needs ${SHORT_TERM_SECONDS} s of audio`, 'g'))).toHaveLength(2);
    expect(text).not.toMatch(/-∞ LUFS.*Sample peak/);
    expect(text).not.toMatch(/0\.0 LU\b/);
    // Integrated loudness and peaks still show.
    expect(text).toMatch(/Integrated-?\d/);
  });

  it('shows the numbers once the render is long enough', () => {
    const r = measureLoudness(tone(4), FS);
    render(<LoudnessTable r={r} />);
    const text = screen.getByTestId('studio-loudness-report').textContent || '';
    expect(text).not.toMatch(/needs 3 s/);
    expect(Number.isFinite(r.shortTermMaxLufs)).toBe(true);
  });

  it('a report without a length (older saved results) shows the numbers as before', () => {
    render(<LoudnessTable r={{ integratedLufs: -14, shortTermMaxLufs: -12, momentaryMaxLufs: -10, lra: 5, truePeakDbtp: -1, samplePeakDbfs: -1.2 }} />);
    expect(screen.getByTestId('studio-loudness-report').textContent).toMatch(/5\.0 LU/);
  });
});
