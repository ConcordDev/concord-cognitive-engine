/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-simulation-003 — the Results view's Risk Assessment printed
 * impossible percentages ('Below 4.2755 — HIGH — 500.0%', 'Above
 * 94.4761 — LOW — 500.0%', 'High volatility (CV > 50%) — MEDIUM —
 * 5800.0%'), contradicted by the run's own distribution on the same
 * page. Unit mismatch inside SimConsole: the risk computation stores
 * probability ALREADY as a percent (the P5/P95 entries store 5; the
 * volatility entry stores round(CV * 100) = 58), and the renderer
 * multiplied by 100 again. The cure renders the stored percent. On
 * pristine main the renderer still multiplies, and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/sim/SimConsole.tsx'),
  'utf8',
);

describe('FIX-simulation-003 — risk percentages render in the units they are stored in', () => {
  it('the risk entries store probability as a percent, counted from the run for the P5/P95 tails', () => {
    // Dec 25 walk: a fixed 5 claimed tail draws a constant run never had;
    // the tails are now counted from the sorted draws, still as a percent.
    expect(src).toContain('const belowP5Pct = Math.round((sorted.filter((x) => x < p5).length / n) * 1000) / 10;');
    expect(src).toContain('const aboveP95Pct = Math.round((sorted.filter((x) => x > p95).length / n) * 1000) / 10;');
    expect(src).toContain('probability: Math.round((stdDev / (Math.abs(mean) || 1)) * 100),');
  });

  it('the renderer no longer multiplies the stored percent by 100', () => {
    expect(src).not.toContain('(r.probability * 100).toFixed(1)');
    expect(src).toContain('{r.probability.toFixed(1)}%');
  });
});
