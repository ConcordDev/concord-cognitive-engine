import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/transfer/page.tsx', import.meta.url), 'utf8');

test('transfer surfaces use the zinc ramp the Light retrofit flips', () => {
  assert.doesNotMatch(src, /bg-\[#111\]/);
  assert.match(src, /bg-zinc-900/);
});
