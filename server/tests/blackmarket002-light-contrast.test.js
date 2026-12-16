import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/black-market/page.tsx', import.meta.url), 'utf8');

test('secondary text and sort combobox ride the zinc ramp the Light retrofit flips', () => {
  assert.doesNotMatch(src, /text-slate-400/);
  assert.match(src, /bg-zinc-900 border border-zinc-700 rounded px-1\.5 py-0\.5 text-zinc-300/);
});
