// queue-006 pin — the Jobs list carries filter and
// sort controls beside search. Pristine behaviour: only
// a search input; no status filter, no sort.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const list = readFileSync(new URL('../../concord-frontend/components/queue/JobList.tsx', import.meta.url), 'utf8');

test('jobs list has status filter and sort', () => {
  assert.match(list, /aria-label="Filter jobs by status"/);
  assert.match(list, /aria-label="Sort jobs"/);
  assert.match(list, /statusFilter === 'all'/);
});
