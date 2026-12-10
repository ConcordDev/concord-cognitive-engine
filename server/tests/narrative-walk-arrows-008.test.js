// creative-writing-008 pin — the Narrative trail beat responds
// to ArrowRight and ArrowLeft. Pristine behaviour: no arrow-key
// listener exists, so the beat stays at Step 1 of 11.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/narrative-walk/page.tsx', import.meta.url), 'utf8');

test('ArrowRight and ArrowLeft move the trail beat', () => {
  assert.match(src, /e\.key === 'ArrowRight'\) \{ e\.preventDefault\(\); beginOrAdvance\(\); \}/, 'ArrowRight advances');
  assert.match(src, /e\.key === 'ArrowLeft'\) \{ e\.preventDefault\(\); goBack\(\); \}/, 'ArrowLeft steps back');
  assert.match(src, /window\.addEventListener\('keydown', onKey\)/, 'keydown listener registered');
  assert.match(src, /window\.removeEventListener\('keydown', onKey\)/, 'listener cleaned up');
  assert.match(src, /t\.tagName === 'INPUT'/, 'typing targets exempt');
});
