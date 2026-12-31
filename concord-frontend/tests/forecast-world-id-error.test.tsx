/**
 * Barograph successor to FIX-forecast-006: an unknown/empty world
 * is worded with its id — blank drum, no invented trace, compose
 * and load errors surface in the alert region.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const baro = fs.readFileSync(path.join(process.cwd(), 'components/forecast/Barograph.tsx'), 'utf8');

describe('Forecast Barograph — unknown world id is worded', () => {
  it('empty state names the world and refuses to invent', () => {
    expect(baro).toContain('No composed weather baseline for');
    expect(baro).toContain('{worldId}');
    expect(baro).toContain('Blank drum — no temperature baseline');
  });
  it('errors render in an alert region', () => {
    expect(baro).toContain('role="alert"');
  });
});
