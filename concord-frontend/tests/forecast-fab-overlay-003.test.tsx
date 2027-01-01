/**
 * Barograph successor to FIX-forecast-003 leg (c): the old fixed
 * "Refresh forecast" FAB is gone entirely — compose is an in-flow
 * button in the top control row, so nothing can overlay content at
 * phone width. Pins that no fixed-position compose control returns.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const page = fs.readFileSync(path.join(process.cwd(), 'app/lenses/forecast/page.tsx'), 'utf8');
const baro = fs.readFileSync(path.join(process.cwd(), 'components/forecast/Barograph.tsx'), 'utf8');

describe('Forecast Barograph — no overlay compose FAB', () => {
  it('page is a thin shell mounting Barograph, with the agent FAB off', () => {
    expect(page).toContain("import Barograph from '@/components/forecast/Barograph';");
    expect(page).toContain('<Barograph />');
    // LensShell carries the lens plumbing; its floating agent button stays
    // off so nothing fixed can overlay the drum at phone width.
    expect(page).toMatch(/<LensShell lensId="forecast"[^>]*disableAgentFab=\{true\}/);
    expect(page).not.toMatch(/className="[^"]*\bfixed\b/);
  });
  it('compose control exists in flow with its handler', () => {
    expect(baro).toContain('Compose fresh forecast');
    expect(baro).toContain('onClick={composeFresh}');
  });
  it('no fixed-position button anywhere in the lens component', () => {
    expect(baro).not.toMatch(/className="[^"]*\bfixed\b/);
    expect(baro).not.toContain('bottom-8 right-8');
  });
});
