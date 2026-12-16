// GB-1832 pin — no zinc-500/600 text in
// SupplyChainOverview (mirrors the a11y-bundle case).
// Pristine behaviour: the "Last scan judged" line kept
// text-zinc-500.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const overview = readFileSync(new URL('../../concord-frontend/components/supplychain/SupplyChainOverview.tsx', import.meta.url), 'utf8');

test('overview carries no dim zinc text', () => {
  assert.ok(!overview.includes('text-zinc-500'));
  assert.ok(!overview.includes('text-zinc-600'));
  assert.match(overview, /text-\[10px\] text-zinc-400 mb-2/);
});
