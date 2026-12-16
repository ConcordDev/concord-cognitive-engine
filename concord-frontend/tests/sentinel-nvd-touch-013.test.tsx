/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-sentinel-013 (NVD chips leg) — the rest of the Sentinel console
 * had been cured to the 44px touch floor, but the NVD panel's
 * severity filter (the CRITICAL/HIGH/MEDIUM select in SentinelCves)
 * still measured 28px tall (px-2 py-1 at text-xs). The cure gives the
 * control a 44px minimum height and an accessible name. On pristine
 * main the control carries no min-height and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/sentinel/SentinelCves.tsx'),
  'utf8',
);
const select = src.match(/<select id="sentinel-sentinelcves-field"[\s\S]{0,420}/)?.[0] ?? '';

describe('FIX-sentinel-013 — the NVD severity filter meets the touch floor', () => {
  it('the severity select exists and carries a 44px minimum height', () => {
    expect(select.length).toBeGreaterThan(0);
    expect(select).toContain('min-h-[44px]');
  });

  it('the severity select is named for assistive tech', () => {
    expect(select).toContain('aria-label="Severity filter"');
  });

  it('the severity options are unchanged (the cure is size, not behaviour)', () => {
    expect(src).toContain("const SEVERITY = ['CRITICAL', 'HIGH', 'MEDIUM'] as const");
    expect(select).toContain('value={sev}');
  });
});
