import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/chat/ChatWorkspacePanel.tsx', import.meta.url), 'utf8');

test('black-market Ask grounding identifies prices as Sparks', () => {
  assert.match(src, /identify them as Sparks/);
  assert.match(src, /do not say the lens data leaves the currency unidentified/);
});
