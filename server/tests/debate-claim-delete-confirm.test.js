// debate-012 pin — deleting a claim asks first.
// Pristine behaviour: the Delete claim button removed
// the argument on the first click.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const map = readFileSync(new URL('../../concord-frontend/components/debate/KialoArgumentMap.tsx', import.meta.url), 'utf8');

test('claim delete is a two-step confirm', () => {
  assert.match(map, /armedDelete/);
  assert.match(map, /Confirm delete claim/);
  assert.doesNotMatch(map, /onClick=\{\(\) => onDelete\(claim\.id\)\}/);
});
