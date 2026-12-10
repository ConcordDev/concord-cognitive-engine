// supplychain-001 pin — a confirmed scenario delete must show
// feedback text. Pristine behaviour: del() deletes and reloads
// silently; the card vanishes with no confirmation text.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/supplychain/SupplyChainPlanner.tsx', import.meta.url), 'utf8');

test('scenario delete notifies feedback naming the scenario', () => {
  assert.match(src, /const del = async \(id: string, name: string\)/, 'del takes the scenario name');
  assert.match(src, /notify\(\{ kind: 'ok', text: `Scenario "\$\{name\}" deleted\.` \}\)/, 'delete success notifies feedback text');
  assert.match(src, /onConfirm=\{\(\) => del\(s\.id, s\.name\)\}/, 'confirm passes the name through');
});
