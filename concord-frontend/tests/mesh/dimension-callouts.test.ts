import { describe, expect, it } from 'vitest';
import { boundsOf, dimensionCallouts, mmLabel, revealProgress } from '@/lib/mesh/dimension-callouts';

describe('boundsOf', () => {
  it('finds the axis-aligned box of the drawn geometry, after display scaling', () => {
    // A 0.9 m × 0.018 m × 0.25 m board in metres, shown in mm (scale 1000).
    const p = [0, 0, 0, 0.9, 0, 0, 0, 0.018, 0, 0, 0, 0.25];
    const b = boundsOf(p, 1000)!;
    expect(b.min).toEqual([0, 0, 0]);
    expect(b.max[0]).toBeCloseTo(900);
    expect(b.max[1]).toBeCloseTo(18);
    expect(b.max[2]).toBeCloseTo(250);
  });

  it('skips non-finite points and returns null when nothing is left', () => {
    expect(boundsOf([NaN, 0, 0, Infinity, 1, 1])).toBeNull();
    expect(boundsOf([])).toBeNull();
    const b = boundsOf([NaN, 0, 0, 1, 2, 3, -1, -2, -3])!;
    expect(b.min).toEqual([-1, -2, -3]);
    expect(b.max).toEqual([1, 2, 3]);
  });
});

describe('mmLabel', () => {
  it('rounds by size', () => {
    expect(mmLabel(900)).toBe('900 mm');
    expect(mmLabel(1234.5)).toBe('1235 mm');
    expect(mmLabel(18.04)).toBe('18 mm');
    expect(mmLabel(12.34)).toBe('12.3 mm');
    expect(mmLabel(0.426)).toBe('0.43 mm');
    expect(mmLabel(NaN)).toBe('');
  });
});

describe('dimensionCallouts', () => {
  const shelf = { min: [0, 0, 0] as [number, number, number], max: [900, 18, 250] as [number, number, number] };

  it('labels length, height and depth with the real measured spans', () => {
    const c = dimensionCallouts(shelf);
    expect(c.map((d) => [d.axis, d.label])).toEqual([['x', '900 mm'], ['y', '18 mm'], ['z', '250 mm']]);
    expect(c.find((d) => d.axis === 'x')!.mm).toBe(900);
  });

  it('sets each dimension line off the model, parallel to its axis, with the label at its middle', () => {
    const [x, y, z] = dimensionCallouts(shelf, { offsetFrac: 0.1 });
    // offset = 0.1 × largest span (900) = 90
    expect(x.from).toEqual([0, 0, 340]);
    expect(x.to).toEqual([900, 0, 340]);
    expect(x.labelAt).toEqual([450, 0, 340]);
    expect(x.extFrom).toEqual([[0, 0, 250], [0, 0, 340]]);
    expect(y.from).toEqual([-90, 0, 250]);
    expect(y.to).toEqual([-90, 18, 250]);
    expect(z.from).toEqual([990, 0, 0]);
    expect(z.to).toEqual([990, 0, 250]);
  });

  it('skips an axis thinner than minMm and returns nothing for an empty box', () => {
    const plate = { min: [0, 0, 0] as [number, number, number], max: [100, 0.1, 50] as [number, number, number] };
    expect(dimensionCallouts(plate).map((d) => d.axis)).toEqual(['x', 'z']);
    expect(dimensionCallouts({ min: [1, 1, 1], max: [1, 1, 1] })).toEqual([]);
    expect(dimensionCallouts(null)).toEqual([]);
  });
});

describe('revealProgress', () => {
  it('eases from 0 to 1 over the duration and holds at 1', () => {
    expect(revealProgress(0)).toBe(0);
    expect(revealProgress(-1)).toBe(0);
    expect(revealProgress(0.3, 0.6)).toBeCloseTo(1 - 0.5 ** 3);
    expect(revealProgress(0.6, 0.6)).toBe(1);
    expect(revealProgress(5, 0.6)).toBe(1);
  });

  it('jumps straight to solid under reduced motion', () => {
    expect(revealProgress(0, 0.6, true)).toBe(1);
  });
});
