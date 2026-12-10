// database-001 pin — Analysis reads the history field
// the server returns. Pristine behaviour: the panel read
// result.entries (server returns { history, count }), so
// opening Analysis crashed into the lens error view.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const panel = readFileSync(new URL('../../concord-frontend/components/database/AnalysisPanel.tsx', import.meta.url), 'utf8');

test('history read uses the server field with a guard', () => {
  assert.match(panel, /result\.history \?\? h\.data\.result\.entries \?\? \[\]/);
  assert.doesNotMatch(panel, /setHistory\(h\.data\.result\.entries\)/);
});
