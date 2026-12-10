import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/podcast/press/Rooms.tsx', import.meta.url), 'utf8');

test('subscribe and unsubscribe both show feedback', () => {
  assert.match(src, /Subscribed to \$\{show\.title\}/);
  assert.match(src, /Unsubscribed from \$\{show\.title\}/);
});
