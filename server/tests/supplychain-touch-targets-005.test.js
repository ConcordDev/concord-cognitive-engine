// supplychain-005 pin — the lens's smallest touch targets meet
// the 24px size floor. Pristine behaviour: icon-only delete
// buttons render 14x14, checkpoint chips 18px tall, text buttons
// 17px tall (measured live at 390px).
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const planner = readFileSync(new URL('../../concord-frontend/components/supplychain/SupplyChainPlanner.tsx', import.meta.url), 'utf8');
const overview = readFileSync(new URL('../../concord-frontend/components/supplychain/SupplyChainOverview.tsx', import.meta.url), 'utf8');

test('smallest supplychain targets carry the size floor', () => {
  assert.match(planner, /min-h-6 min-w-6 items-center justify-center text-zinc-400 hover:text-rose-400" aria-label="Delete shipment"/, 'shipment delete floored');
  assert.match(planner, /min-h-6 min-w-6 items-center justify-center text-zinc-400 hover:text-rose-400" aria-label=\{`Delete \$\{wo.poNumber\}`\}/, 'work-order delete floored');
  assert.match(planner, /inline-flex min-h-6 items-center rounded bg-zinc-800 px-2/, 'checkpoint chips floored');
  assert.match(planner, /inline-flex min-h-6 min-w-6 items-center justify-center text-zinc-400 hover:text-rose-400"\s*\/>/, 'scenario delete floored');
  assert.match(overview, /flex min-h-6 items-center gap-1\.5 text-\[11px\] text-zinc-400/, 'refresh floored');
  assert.match(overview, /flex min-h-6 items-center gap-1 text-\[11px\] text-teal-300/, 'manage floored');
});
