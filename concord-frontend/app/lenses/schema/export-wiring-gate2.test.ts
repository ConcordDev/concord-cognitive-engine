/**
 * Gate 2 exporter family (CB-0808) — anon · voice · schema export wiring.
 * Each page handed its export button the live realtime feed object
 * (data={realtimeData || {}}): with a non-empty feed the button
 * serializes the feed and never fetches the shared export — the
 * MST-W1-23 neuro defect, three more instances. The cure is the same:
 * the button receives an empty object, fetches
 * GET /api/lens/<domain>/export, and exports those rows (or shows the
 * honest "Nothing to export yet"). The feed still renders in its panel.
 * Source pins in the fleet's beside-the-page style.
 *
 * Fixer-authored gate evidence (BUILDER-RULES §6 flag).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGES: Array<[string, string]> = [
  ['anon', '../anon/page.tsx'],
  ['voice', '../voice/page.tsx'],
  ['schema', './page.tsx'],
];

describe('Gate 2 export wiring — anon · voice · schema', () => {
  for (const [domain, rel] of PAGES) {
    const src = readFileSync(resolve(__dirname, rel), 'utf8');
    it(`${domain}: the export button fetches the shared export (empty data object)`, () => {
      expect(src).toContain(`<DTUExportButton domain="${domain}" data={{}} compact />`);
    });
    it(`${domain}: the realtime feed is never handed to the export button`, () => {
      expect(src).not.toContain(`<DTUExportButton domain="${domain}" data={realtimeData`);
    });
    it(`${domain}: the feed still renders in its realtime panel`, () => {
      expect(src).toContain('data={realtimeData}');
    });
  }

  it('the button contract still holds: empty data fetches the lens export', () => {
    const btn = readFileSync(resolve(__dirname, '../../../components/lens/DTUExportButton.tsx'), 'utf8');
    expect(btn).toContain('/api/lens/${domain}/export');
    expect(btn).toContain('Nothing to export yet');
  });
});
