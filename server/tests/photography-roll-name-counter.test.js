// photography-006 pin — the roll name input shows a
// character counter. Pristine behaviour: the capped name
// input renders no counter on either method.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/photography/page.tsx', import.meta.url), 'utf8');

test('roll name input shows its character counter', () => {
  assert.match(src, /data-testid="ph-name"\s*\n\s*maxLength=\{120\}/);
  assert.match(src, /\{name\.length\}\/120/, 'counter beside the name input');
});
