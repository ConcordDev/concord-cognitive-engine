import { describe, it, expect } from 'vitest';
import { leakVerdict, slope, DEFAULT_LIMITS } from '@/lib/soak/leak-verdict';

// The 2026-11-28 signed-in code-lens soak (heap MB; nodes/listeners were flat).
const measured = [[0.5, 24.34], [2.5, 24.63], [4.5, 24.74], [6.5, 24.79], [8.5, 24.85], [10.5, 24.88], [12.5, 24.91], [14.5, 25.02], [16.5, 25.03], [18.5, 25.08]]
  .map(([min, heapMB]) => ({ min, heapMB, nodes: 826, listeners: 895 }));

describe('leak-soak verdict', () => {
  it('slope is least squares', () => {
    expect(slope([[0, 1], [1, 3], [2, 5]])).toBeCloseTo(2, 10);
    expect(slope([[0, 5]])).toBe(0);
  });

  it('passes the measured healthy soak (warm-up excluded, ~0.024 MB/min)', () => {
    const v = leakVerdict(measured);
    expect(v.ok).toBe(true);
    expect(v.heapMBPerMin).toBeGreaterThan(0.015);
    expect(v.heapMBPerMin).toBeLessThan(0.035);
    expect(v.samplesUsed).toBe(8);
  });

  it('fails a heap that keeps climbing, and says by how much', () => {
    const leaking = measured.map((s) => ({ ...s, heapMB: 24 + s.min * 0.5 }));
    const v = leakVerdict(leaking);
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toMatch(/0\.500 MB\/min/);
  });

  it('one noisy sample cannot fail it (slope, not first vs last)', () => {
    const spiky = measured.map((s, i) => (i === measured.length - 1 ? { ...s, heapMB: s.heapMB + 3 } : s));
    expect(leakVerdict(spiky, { ...DEFAULT_LIMITS, maxHeapMBPerMin: 0.25 }).ok).toBe(true);
  });

  it('fails growing DOM nodes or listeners even with a flat heap', () => {
    const domLeak = measured.map((s) => ({ ...s, nodes: 826 + Math.round(s.min * 40) }));
    expect(leakVerdict(domLeak).reasons.join()).toMatch(/DOM nodes grew/);
    const lisLeak = measured.map((s) => ({ ...s, listeners: 895 + Math.round(s.min * 30) }));
    expect(leakVerdict(lisLeak).reasons.join()).toMatch(/JS listeners grew/);
  });

  it('too short a run is a failure, not a pass', () => {
    expect(leakVerdict(measured.slice(0, 4)).ok).toBe(false);
  });
});
