// dreams-001 pin — the Read dialog carries dialog
// semantics so Escape closes it. Pristine behaviour: the
// panel had no dialog role, invisible to the shared
// overlay keyboard contract.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const reader = readFileSync(new URL('../../concord-frontend/components/dreams/DreamReader.tsx', import.meta.url), 'utf8');

test('Read panel is a modal dialog', () => {
  assert.match(reader, /role="dialog" aria-modal="true" aria-label="Read dream"/);
});
