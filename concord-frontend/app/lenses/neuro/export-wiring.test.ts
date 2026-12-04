// MST-W1-23 (neuro leg): the page handed DTUExportButton the realtime
// FEED object (data={realtimeData || {}}). The button serializes any
// non-empty data object directly as the export payload, so once the
// feed ticked, "export" downloaded the feed instead of the user's
// neuro content; before it ticked, the same button fetched the shared
// export — behaviour depended on feed timing. The cured shape is the
// one dtus / urban-planning already use: data={{}} — an empty object
// tells the button to fetch the lens's real export rows from
// /api/lens/neuro/export (the shared exporter) and to show the honest
// "nothing to export yet" state when there are none.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = readFileSync(join(__dirname, 'page.tsx'), 'utf8');
const BUTTON = readFileSync(join(__dirname, '..', '..', '..', 'components', 'lens', 'DTUExportButton.tsx'), 'utf8');

describe('Neuro export wiring (MST-W1-23)', () => {
  it('the export button receives the empty-object fetch signal', () => {
    expect(SRC).toContain('<DTUExportButton domain="neuro" data={{}} compact />');
  });

  it('the realtime feed object is never handed to the export button', () => {
    expect(SRC).not.toMatch(/DTUExportButton[^>]*data=\{realtimeData/);
  });

  it('the button contract the wiring relies on still holds: empty data fetches the shared export', () => {
    expect(BUTTON).toContain('/api/lens/${domain}/export');
    expect(BUTTON).toContain('Nothing to export yet');
  });

  it('the realtime feed still renders in its own panel (the fix moves the export, not the feed)', () => {
    expect(SRC).toContain('<RealtimeDataPanel domain="neuro" data={realtimeData}');
  });
});
