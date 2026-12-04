// Pair 4 — deities repairs pin (attribution in the mint + missing receipts).
// Source-read pin: the cured behaviours are structural in the components.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const saveBtn = read('components/dtu/SaveAsDtuButton.tsx');
const page = read('app/lenses/deities/page.tsx');
const detail = read('components/deities/DeityDetailPanel.tsx');

describe('pair4 deities repairs (FE)', () => {
  it('the mint carries CC BY-SA attribution into the record and the dialog', () => {
    expect(saveBtn).toContain('export function sourceAttribution');
    expect(saveBtn).toContain('meta.attribution = attribution.text');
    expect(saveBtn).toContain('meta.licenseUrl = attribution.href');
    expect(saveBtn).toContain('— Source: ${attribution.name}');
    expect(saveBtn).toContain('Source attribution — saved into the DTU');
  });
  it('Pilgrimage receipts on the page status line, success and failure', () => {
    expect(page).toContain('Pilgrimage made to ${deityName');
    expect(page).toContain('Pilgrimage failed: ${r.data.error');
  });
  it('Claim receipts in the Blessings section from the returned blessing', () => {
    expect(detail).toContain('Blessing claimed: ${b.tierLabel}');
    expect(detail).toContain('{claimStatus && <p role="status"');
  });
});
