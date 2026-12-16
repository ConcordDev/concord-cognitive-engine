// philosophy-002 pin — the Philosophy skip link must come before the
// destination controls, point at a real focusable target, and move
// focus there so Tab reaches the main controls. Pristine behaviour:
// the link sits after the page content and #philosophy-skip does not
// exist, so it can never shortcut the tab order.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/philosophy/page.tsx', import.meta.url), 'utf8');

test('skip link precedes destinations and focuses its target', () => {
  const skipAt = src.indexOf('href="#philosophy-skip"');
  const navAt = src.indexOf('aria-label="Philosophy destinations"');
  assert.ok(skipAt >= 0 && navAt >= 0 && skipAt < navAt, 'skip link is before the destination controls');
  assert.match(src, /id="philosophy-skip" tabIndex=\{-1\}/, 'skip target exists and is focusable');
  assert.match(src, /getElementById\('philosophy-skip'\)[\s\S]*?target\.focus\(\)/, 'activating the skip link moves focus to the target');
});
