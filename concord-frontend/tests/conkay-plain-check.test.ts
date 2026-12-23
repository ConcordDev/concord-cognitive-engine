import { describe, expect, it } from 'vitest';
import { partNames, plainCheck, tightest } from '@/lib/conkay/plain-check';
import { distanceToFrame } from '@/lib/conkay/camera-fit';
import type { BuildCheck } from '@/lib/conkay/build-report';

const names = partNames([{ id: 'ASM', name: 'electric go-kart', kind: 'Assembly', children: [{ id: 'LEFT_RAIL', name: 'left rail', kind: 'Part', children: [] }] }]);
const row = (check: string, over: Partial<BuildCheck> = {}): BuildCheck => ({ solver: 's', target: 'ASM', targetName: 'electric go-kart', status: 'PASS', check, pass: true, demand: '113 MPa', capacity: '166.7 MPa', utilization: 0.678, basis: null, ...over });

describe('checks in plain words', () => {
  it('names the part, what was checked, the load case and the safety factor', () => {
    expect(plainCheck(row('bump-2g: LEFT_RAIL_1 von Mises ≤ Fy / 1.5'), names)).toEqual({
      title: 'Left rail strength', detail: 'Bump 2g · includes a 1.5× safety factor', numbers: '113 MPa of 166.7 MPa allowed · 68 %', known: true });
    expect(plainCheck(row('braking: LEFT_RAIL_1 thin-wall local buckling ≤ σcr / 1.5'), names).title).toBe('Left rail wall buckling');
    expect(plainCheck(row('braking: panel DECK_2 shear ≤ Fy/√3 / 1.5'), names)).toMatchObject({ title: 'Deck 2 shear strength', detail: 'Braking · includes a 1.5× safety factor' });
  });

  it('a minimum reads as what it needs and what it has', () => {
    expect(plainCheck(row('bump: buckling factor ≥ 2', { demand: '2', capacity: '14' }), names)).toMatchObject({ title: 'Electric go-kart buckling', numbers: 'needs 2, has 14' });
  });

  it('a check it does not know is shown exactly as the solver wrote it', () => {
    expect(plainCheck(row('spec min ≤ worst-case min'), names)).toMatchObject({ title: 'electric go-kart: spec min ≤ worst-case min', numbers: '113 MPa vs 166.7 MPa · 68 %', known: false });
  });

  it('the tightest list has each part and kind once, failures first', () => {
    const rows = [row('a: LEFT_RAIL_1 von Mises ≤ Fy / 1.5'), row('a: LEFT_RAIL_2 von Mises ≤ Fy / 1.5', { utilization: 0.9 }), row('hoop stress ≤ strength', { pass: false, utilization: 0.1 })];
    expect(tightest(rows, names, 3).map((c) => c.utilization)).toEqual([0.1, 0.9]);
  });
});

describe('distanceToFrame', () => {
  const kart = { min: [-727, 0, -530], max: [727, 440, 530] } as { min: [number, number, number]; max: [number, number, number] };
  const dir = [0.57, 0.456, 0.684] as [number, number, number];
  it('a wide view brings a long model closer, never past its edges', () => {
    const wide = distanceToFrame(kart, dir, 40, 3, 0.9);
    const tall = distanceToFrame(kart, dir, 40, 0.6, 0.9);
    expect(wide).toBeLessThan(tall);
    expect(wide).toBeGreaterThan(Math.hypot(727, 220, 530)); // outside the model
  });
  it('a face-on square fills exactly the asked share of the height', () => {
    const d = distanceToFrame({ min: [-1, -1, 0], max: [1, 1, 0] }, [0, 0, 1], 90, 1, 0.5);
    expect(d).toBeCloseTo(2, 10); // half-height 1 is half of tan(45°)·2
  });
});
