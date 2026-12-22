// S3: the list check reads FDA label text; it never shows a severity grade.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '../components/pharmacy/RxAdherencePanel.tsx'), 'utf8');

describe('Rx adherence panel interaction check', () => {
  it('calls the label check, not the retired graded API', () => {
    expect(src).toContain("'drugInteractionCheck'");
    expect(src).not.toContain('interaction-grade');
    expect(src).not.toMatch(/highestSeverity|Clinical interaction grading/);
  });
  it('a match says review with a pharmacist and quotes the label; no match is grey and not a clearance', () => {
    expect(src).toContain('Review with a pharmacist');
    expect(src).toContain('ix.sentence');
    expect(src).toContain("not proof they're safe");
    const section = src.slice(src.indexOf('Label check:'));
    expect(section).not.toMatch(/emerald|green|86efac/);
  });
});
