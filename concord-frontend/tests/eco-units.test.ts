import { describe, it, expect } from 'vitest';
import { tempOf, tempUnit, windOf } from '@/components/eco/units';

describe('Eco weather units', () => {
  it('US English reads °F and mph; others read the source °C and km/h', () => {
    expect([tempOf(-2, true), tempUnit(true), windOf(3.7, true)]).toEqual([28, '°F', '2 mph']);
    expect([tempOf(-2, false), tempUnit(false), windOf(3.7, false)]).toEqual([-2, '°C', '4 km/h']);
  });
});
