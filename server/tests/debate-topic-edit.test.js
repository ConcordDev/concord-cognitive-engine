// debate-011 pin — topic edit control exists and
// argument edits mirror to the map store. Pristine
// behaviour: no edit control for topic/description/
// format, and floor argument edits never reached the
// argument-map store.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const floor = readFileSync(new URL('../../concord-frontend/components/debate/LiveFloorPanel.tsx', import.meta.url), 'utf8');

test('debate edit control and claim mirror are wired', () => {
  assert.match(floor, /aria-label="Edit debate"/);
  assert.match(floor, /saveTopicEdit/);
  assert.match(floor, /'claim-edit'/);
});
