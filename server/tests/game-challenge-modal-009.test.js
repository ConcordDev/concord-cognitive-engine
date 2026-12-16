// game-009 pin — Escape closes the New challenge modal, Tab
// stays inside it, and focus returns to the opener. Pristine
// behaviour: the modal panel carries no dialog semantics, so the
// shared overlay keyboard contract never sees it.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/game/GameApp.tsx', import.meta.url), 'utf8');

test('New challenge modal carries the overlay keyboard contract', () => {
  assert.match(src, /role="dialog"\s*\n\s*aria-modal="true"\s*\n\s*aria-label="Create Challenge"/, 'dialog semantics on the modal panel');
  assert.match(src, /aria-label="Close"><X className="w-5 h-5" \/>/, 'Close control the Escape path activates');
  assert.match(src, /rememberOverlayOpener\(e\.currentTarget\)/, 'opener registered for focus return');
  assert.match(src, /from '@\/lib\/a11y\/overlay-keyboard'/, 'shared overlay contract imported');
});
