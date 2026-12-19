// P10: no native alert() box anywhere in components/healthcare; errors sit inline.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, '../components/healthcare');
describe('Healthcare components', () => {
  it('never call alert(), confirm-less error boxes are inline', () => {
    const bad = readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).filter((f) => /(^|[^.\w])alert\(/.test(readFileSync(join(dir, f), 'utf8')));
    expect(bad).toEqual([]);
  });
});
