// Pair 4 — world-observatory badge pin (F9 + F4's "26" arm).
// Source-read pin: the cured behaviours are structural in the page.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const page = readFileSync(join(process.cwd(), 'app/lenses/world-observatory/page.tsx'), 'utf8');

describe('pair4 world-observatory badges (FE)', () => {
  it('the headline states its distinct basis', () => {
    expect(page).toContain('{totalStuck} distinct stuck scheduler{');
  });
  it('the world-card badge is labelled with what it counts', () => {
    expect(page).toContain('{w.stuckFactionSchedulers} stuck');
    expect(page).toContain('Stuck faction schedulers in this world');
  });
  it('the faction card phase carries its label', () => {
    expect(page).toContain('phase {s.phase}');
  });
});
