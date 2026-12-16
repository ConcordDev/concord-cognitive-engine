// FIX-sentinel-012 pin (source-level) — the Sentinel tab panel section
// carries bottom padding so the last row of every tab clears the fixed
// Open triage CTA at scroll bottom (the forecast-003 / offline-008 shape).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('app/lenses/sentinel/page.tsx', 'utf8');

describe('FIX-sentinel-012 sentinel content padding', () => {
  it('the page still passes the Open triage CTA to the frame', () => {
    expect(src).toContain("label: 'Open triage'");
  });
  it('the tab panel motion.section carries pb-28', () => {
    expect(src).toMatch(/<motion\.section\s+className="pb-28"/);
  });
});
