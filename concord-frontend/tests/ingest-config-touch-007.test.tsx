// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6.
// FIX-ingest-007 (surviving leg): the workbench header "Config" button
// measured 63x20px — a sub-24px touch target. It now carries a 44px
// minimum height.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(process.cwd(), 'components/ingest/WorkbenchPanel.tsx'), 'utf8');

describe('FIX-ingest-007 — Config touch target', () => {
  it('Config button carries a 44px minimum height', () => {
    const idx = src.indexOf('setShowConfig(!showConfig)');
    expect(idx).toBeGreaterThan(-1);
    const slice = src.slice(idx, idx + 300);
    expect(slice).toContain('min-h-[44px]');
    expect(slice).toContain('Config');
  });
});
