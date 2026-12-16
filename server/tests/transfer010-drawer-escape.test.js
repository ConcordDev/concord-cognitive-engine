import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/lens/ConnectiveTissueBar.tsx', import.meta.url), 'utf8');

test('Search DTUs panel closes on Escape', () => {
  assert.match(src, /e\.key === 'Escape'\) onClose\(\)/);
});
