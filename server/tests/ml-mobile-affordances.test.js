// FIX-ml-009 pin (lens-local legs) — the ML page's tab strip must
// give a scroll affordance on phones and its tabs must meet the
// 44px tap standard, and the 'Run a model' FAB must ride above the
// shared Help button's corner on small screens so its label is not
// covered. Pristine behaviour: the strip has no cue, the tabs are
// py-1.5 only (~33px), and the FAB sits at bottom-8 right-8 in the
// Help button's band. (The Help-over-DMCA and theme-toggle legs are
// shared-shell items, not asserted here.)
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'app', 'lenses', 'ml', 'page.tsx'),
  'utf8'
);

test('tab buttons meet the 44px tap standard on phones', () => {
  assert.ok(src.includes('min-h-11'), 'tab buttons carry a 44px minimum height');
});

test('the tab strip carries a scroll affordance on small screens', () => {
  assert.ok(src.includes('bg-gradient-to-l'), 'a right-edge fade cues the scroll');
  assert.ok(src.includes('pointer-events-none'), 'the cue never intercepts taps');
});

test('the FAB clears the shared Help corner on small screens', () => {
  assert.ok(src.includes('bottom-28 right-4'), 'the FAB rides above the Help band on phones');
  assert.ok(src.includes('sm:bottom-8 sm:right-8'), 'the desktop position is unchanged');
});
