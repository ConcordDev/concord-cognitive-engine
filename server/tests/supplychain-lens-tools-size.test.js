// supplychain-005 pin — the Lens tools control is at
// least 40px tall at every breakpoint. Pristine
// behaviour: md:h-7 shrank it to 28px on desktop.
// Main's LensToolbar is now h-11 w-11 at every breakpoint
// (44px, FIX-platform-008), so the pin accepts that —
// no md: shrink step (GB-1857).
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const toolbar = readFileSync(new URL('../../concord-frontend/components/lens/LensToolbar.tsx', import.meta.url), 'utf8');

test('Lens tools button meets the 40px floor', () => {
  assert.match(toolbar, /data-testid="lens-tools-menu"/);
  assert.match(toolbar, /h-11 w-11/);
  assert.doesNotMatch(toolbar, /md:h-7 md:w-7/);
});
