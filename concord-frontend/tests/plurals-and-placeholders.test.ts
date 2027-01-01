import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('no test-looking placeholders or "1 frames" counts', () => {
  it('Emergency services placeholders are examples, not TEST records', () => {
    expect(read('components/emergency-services/DispatchBoard.tsx')).not.toMatch(/placeholder="TEST/);
  });
  it('Animation and Fashion counts agree with the number', () => {
    expect(read('components/animation/AnimationStudioSection.tsx')).toMatch(/frameCount === 1 \? 'frame' : 'frames'/);
    expect(read('components/fashion/CleanersRail.tsx')).not.toMatch(/\{item\.timesWorn\} wears/);
    expect(read('components/fashion/CleanersRail.tsx')).not.toMatch(/\{agg\.pieces\} pieces/);
  });
  it('Daily browse explains where entries come from', () => {
    expect(read('components/daily/FiveYearDiary.tsx')).toContain('Everything you write on Today shows up here to browse.');
  });
});
