// bridge-009 pin — walker rows carry their observed
// contract rate. Pristine behaviour: listAvailableWalkers
// selects no rate, so every rate reads "not reported".
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const lib = readFileSync(new URL('../lib/concord-link-walkers.js', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../../concord-frontend/components/bridge/ConcordLinkWalkers.tsx', import.meta.url), 'utf8');

test('walker list carries avg fee and the label reads it', () => {
  assert.match(lib, /AVG\(fee_sparks\)/);
  assert.match(lib, /avg_fee_sparks/);
  assert.match(panel, /sparks avg fee/);
});
