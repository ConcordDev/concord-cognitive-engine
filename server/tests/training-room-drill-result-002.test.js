// training-room-002 pin — a finished drill records a
// score, a result, and a history. Pristine behaviour:
// Run the drill only animates phases and keeps nothing.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../concord-frontend/app/lenses/training-room/page.tsx', import.meta.url), 'utf8');

test('drill completion records score, result and history', () => {
  assert.match(page, /training-room:drill-history/);
  assert.match(page, /score: '3\/3 phases'/);
  assert.match(page, /data-testid="drill-history"/);
  assert.match(page, /Latest: \{drillHistory\[0\]\.score\}/);
});
