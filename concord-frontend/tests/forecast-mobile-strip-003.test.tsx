/**
 * Barograph successor to FIX-forecast-003: rooms are one wrapping
 * nav (flex-wrap, min-h-11 targets) so every room stays reachable
 * at 390px with no horizontal strip to scroll and no unwrapped
 * header row widening the column. Fresh-load true-390 walk is the
 * live proof; this pins the source contract.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const baro = fs.readFileSync(path.join(process.cwd(), 'components/forecast/Barograph.tsx'), 'utf8');

describe('Forecast Barograph — rooms reachable at phone width', () => {
  it('control row wraps', () => {
    expect(baro).toContain('flex flex-wrap items-end gap-2');
  });
  it('rooms nav wraps with 44px targets, one strip only', () => {
    expect(baro).toContain('aria-label="Forecast rooms"');
    expect(baro).toContain('flex flex-wrap gap-1.5');
    expect(baro).toContain('min-h-11');
    expect(baro.match(/aria-label="Forecast rooms"/g)).toHaveLength(1);
  });
  it('wide tables scroll inside their panels, not the page', () => {
    expect(baro).toContain('overflow-x-auto');
    expect(baro).toContain('min-w-[760px]');
  });
});
