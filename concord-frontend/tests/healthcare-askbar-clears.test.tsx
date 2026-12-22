// P8 / ticket 005: the Ask answer clears when the tab or patient changes.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Ask bar', () => {
  it('is keyed by patient and tab so a stale answer cannot follow you', () => {
    const src = readFileSync(join(__dirname, '../components/healthcare/EpicSection.tsx'), 'utf8');
    expect(src).toMatch(/<EpicAskBar key=\{`\$\{patientId \?\? 'none'\}:\$\{nav\}`\}/);
  });
});
