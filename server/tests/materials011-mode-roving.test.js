import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/materials/MaterialsLibraryPanel.tsx', import.meta.url), 'utf8');

test('catalog mode strip is one Tab stop with arrow-key movement', () => {
  assert.match(src, /onKeyDown=\{onRovingTabsKeyDown\}/);
  assert.match(src, /tabIndex=\{rovingTabIndex\(mode === 'overview', 0, true\)\}/);
  assert.match(src, /tabIndex=\{rovingTabIndex\(mode === tab\.id, i \+ 1, true\)\}/);
});
