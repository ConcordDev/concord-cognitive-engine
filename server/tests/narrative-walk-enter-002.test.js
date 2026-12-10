// narrative-walk-002 pin — Enter advances the beat.
// Pristine behaviour: the key listener handles arrows
// only, so Enter leaves the shown beat unchanged.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../concord-frontend/app/lenses/narrative-walk/page.tsx', import.meta.url), 'utf8');

test('Enter advances unless an interactive control holds focus', () => {
  assert.match(page, /e\.key === 'Enter' && !\(t && t\.closest\('button, a, \[role="button"\]'\)\)/);
  assert.match(page, /e\.key === 'ArrowRight'.*beginOrAdvance\(\)/);
  assert.match(page, /e\.key === 'ArrowLeft'.*goBack\(\)/);
});
