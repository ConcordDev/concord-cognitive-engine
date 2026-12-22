// S5, S6, S7, F4: no HIPAA badge, no data-tier banner over private records, no unrelated live feed.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

describe('Healthcare honesty chrome', () => {
  it('the Records desk makes no HIPAA claim', () => {
    expect(read('components/healthcare/ClinicalArtifactsPanel.tsx')).not.toMatch(/HIPAA/);
  });
  it('Healthcare and Pharmacy show no data-tier banner', () => {
    expect(read('app/lenses/healthcare/page.tsx')).not.toContain('DepthBadge');
    expect(read('app/lenses/pharmacy/page.tsx')).not.toContain('DepthBadge');
  });
  it('Healthcare has no live feed, realtime panel or live indicator, and says what is real and private', () => {
    const src = read('app/lenses/healthcare/page.tsx');
    for (const gone of ['LiveFeed', 'RealtimeDataPanel', 'LiveIndicator', 'LensFeedPanel', 'useRealtimeLens']) expect(src).not.toContain(gone);
    expect(src).toContain('Not a medical device. Not medical advice.');
    expect(src).toContain('private to you');
  });
});
