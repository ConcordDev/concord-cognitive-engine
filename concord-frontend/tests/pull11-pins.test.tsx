// Pins for the pull-11 fixes (B7, CB-1451). Run from concord-frontend/ with vitest.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// FIX-offline-008 — at 390px the Offline lens's fixed "Open
// replication" CTA covered the last section's text at scroll bottom:
// the page's content wrapper carried no bottom padding, so the final
// lines could never scroll clear of the fixed button (the same shape
// forecast-003 was cured for with pb-28 on its wrapper). The cure is
// at the class level — the rendered clearance is a layout outcome
// jsdom cannot evaluate — so this pin is source-level, the pull-4 /
// pull-10 shape: the content wrapper must carry pb-28.
describe('FIX-offline-008 offline content clears the fixed CTA', () => {
  const src = readFileSync(resolve(__dirname, '../app/lenses/offline/page.tsx'), 'utf8');
  it('the content wrapper carries pb-28', () => {
    expect(src.includes('className="space-y-6 pb-28"')).toBe(true);
  });
  it('the Open replication CTA is still the frames cta', () => {
    expect(src.includes("cta={{ label: 'Open replication'")).toBe(true);
  });
});
