import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/worldmodel/page.tsx', import.meta.url), 'utf8');

test('worldmodel tab strip switches on ArrowRight via the roving contract', () => {
  assert.match(src, /onKeyDown=\{onRovingTabsKeyDown\}/);
  assert.match(src, /tabIndex=\{rovingTabIndex\(on, i, true\)\}/);
});
