// Pair 4 — ingest FE pin (source-read): the honest dedup refusal and
// the schedule toggle's accessible surface are structural in the panels.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const workbench = readFileSync(join(process.cwd(), 'components/ingest/WorkbenchPanel.tsx'), 'utf8');
const pipeline = readFileSync(join(process.cwd(), 'components/ingest/PipelinePanel.tsx'), 'utf8');

describe('pair4 ingest FE', () => {
  it('a failed ingest clears the stale receipt and surfaces the server reason', () => {
    expect(workbench).toContain('setReceipt(null);');
    expect(workbench).toContain('err instanceof Error && err.message ? err.message');
  });
  it('the receipt banner names the existing DTU a dedup refused against', () => {
    expect(workbench).toContain('receipt.deduped[0].dtuId');
  });
  it('the schedule toggle carries a name and a pressed state', () => {
    expect(pipeline).toContain('aria-pressed={s.enabled}');
    expect(pipeline).toContain('aria-label={`Schedule for ${s.connectorName}');
  });
});
