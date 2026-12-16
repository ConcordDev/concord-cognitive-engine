// Pin: the Closet CATEGORY strip (All + the eight categories) carries the
// shared roving-tabs contract. PR #2502 wired the section nav instead and
// the live strip stayed nine plain buttons — nine Tab stops, inert arrows,
// no tab semantics (Review 3 re-pass FAIL, 2026-12-01). This pin holds the
// wiring on the strip the ticket actually names.
// Run: node --test concord-frontend/tests/fashion-closet-category-tabs.test.mjs
// The panel path can be overridden with CLOSET_PANEL_PATH (pristine control).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const path = process.env.CLOSET_PANEL_PATH || join(here, '..', 'components', 'fashion', 'FashionClosetPanel.tsx');
const src = readFileSync(path, 'utf8');

test('the category strip is a tablist wired to the shared helper', () => {
  assert.match(src, /import \{ onRovingTabsKeyDown, rovingTabIndex \} from '@\/lib\/a11y\/roving-tabs';/);
  assert.match(src, /role="tablist" aria-label="Closet categories" onKeyDown=\{onRovingTabsKeyDown\}/);
});

test('every category control is a tab with roving tabindex and selected state', () => {
  assert.match(src, /role="tab" aria-selected=\{filter === ''\} tabIndex=\{rovingTabIndex\(filter === '', 0, true\)\}/);
  assert.match(src, /role="tab" aria-selected=\{filter === c\} tabIndex=\{rovingTabIndex\(filter === c, i \+ 1, true\)\}/);
});
