// GB-1829 pin — the skip target starts after the skip
// link. Pristine behaviour: #philosophy-skip wraps the
// link, so the next Tab lands on the link again.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../concord-frontend/app/lenses/philosophy/page.tsx', import.meta.url), 'utf8');

test('skip target is the destination nav, after the link', () => {
  assert.match(page, /<nav id="philosophy-skip" tabIndex=\{-1\}/);
  assert.doesNotMatch(page, /<div id="philosophy-skip"/);
  assert.ok(page.indexOf('href="#philosophy-skip"') < page.indexOf('<nav id="philosophy-skip"'));
});
