import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/news/room/DeskDrawer.tsx', import.meta.url), 'utf8');

test('news Desk tablists switch on ArrowRight via the roving contract', () => {
  assert.equal((src.match(/onKeyDown=\{onRovingTabsKeyDown\}/g) || []).length, 2);
  assert.match(src, /tabIndex=\{rovingTabIndex\(tab === t\.id, i, true\)\}/);
  assert.match(src, /tabIndex=\{rovingTabIndex\(view === v, i, true\)\}/);
});
