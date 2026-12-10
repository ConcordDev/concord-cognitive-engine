import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../../concord-frontend/components/resonance/resonance-ui.tsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../../concord-frontend/app/lenses/resonance/page.tsx', import.meta.url), 'utf8');

test('resonance export reports its result', () => {
  assert.match(ui, /if \(!scan && history\.length === 0\) return false;/);
  assert.match(page, /Nothing to export yet/);
  assert.match(page, /role="status"/);
});
