/**
 * Dec 25 walk: a Monte Carlo scenario with min 20 and max 10 saved without a
 * word and every draw came out as 20. Ranges are checked before save and run.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({ api: {}, apiHelpers: {}, lensRun: vi.fn() }));

import { variableRangeProblem } from '@/components/sim/SimConsole';

const v = (over: Record<string, unknown>) => ({
  id: 'v1', name: 'Bench build hours', type: 'continuous', min: 10, max: 20, defaultValue: 15,
  distribution: 'uniform', sensitive: false, description: '', ...over,
}) as Parameters<typeof variableRangeProblem>[0][number];

describe('Sim variable ranges', () => {
  it('refuses min above max, naming the variable', () => {
    expect(variableRangeProblem([v({ min: 20, max: 10 })])).toBe('Bench build hours: min (20) must be less than max (10).');
  });
  it('refuses min equal to max and a default outside the range', () => {
    expect(variableRangeProblem([v({ min: 10, max: 10, defaultValue: 10 })])).toMatch(/must be less than max/);
    expect(variableRangeProblem([v({ defaultValue: 25 })])).toMatch(/default \(25\) must be between/);
  });
  it('accepts a sensible range', () => {
    expect(variableRangeProblem([v({})])).toBeNull();
  });
});
