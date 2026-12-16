// Pair 4 — eco FE pin (source-read): the log's lifecycle surface and the
// species rows' honest confidence rendering are structural.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const climate = readFileSync(join(process.cwd(), 'components/eco/ClimateActions.tsx'), 'utf8');
const species = readFileSync(join(process.cwd(), 'components/eco/SpeciesSuggest.tsx'), 'utf8');

describe('pair4 eco FE', () => {
  it('the climate panel lists entries and removes them via the two-step confirm', () => {
    expect(climate).toContain('climate-actions-unlog');
    expect(climate).toContain('StickyDeleteConfirm');
    expect(climate).toContain('Your log · last 30 days');
  });
  it('species rows render unscored instead of a fabricated 0%', () => {
    expect(species).toContain('confidence: number | null');
    expect(species).toContain('unscored');
    expect(species).toContain("c.status !== 'ACCEPTED'");
  });
});
