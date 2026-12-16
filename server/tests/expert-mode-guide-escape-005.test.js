// FIX-expert-mode-005 pin — the Guide panel must be reachable by the
// shared overlay keyboard: a role="dialog" surface whose collapse
// control carries data-overlay-close, so Escape collapses it like
// every other overlay. Pristine: the panel is a plain fixed div and
// its "Collapse guide panel" label matches no close name, so Escape
// leaves it open.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/guidance/SystemGuidePanel.tsx', import.meta.url), 'utf8');

test('Guide panel is an overlay-keyboard dialog with an explicit close control', () => {
  assert.match(src, /role="dialog"[\s\S]*?aria-label="Guide"/, 'panel carries role=dialog + Guide label');
  assert.match(src, /aria-label="Collapse guide panel"\s*\n\s*data-overlay-close/, 'collapse control carries data-overlay-close');
});
