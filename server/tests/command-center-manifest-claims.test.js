// command-center-004 pin — the lens manifest claims
// only the visible Alert panel. Pristine behaviour: the
// manifest advertised dashboards, incidents, playbooks
// and post-mortem exports the page does not show, and
// Ask repeated them.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const manifest = readFileSync(new URL('../../concord-frontend/lib/lenses/manifest.ts', import.meta.url), 'utf8');
const start = manifest.indexOf("domain: 'command-center'");
const block = manifest.slice(start, manifest.indexOf("domain: 'commonsense'"));

test('command-center copy matches the visible surface', () => {
  assert.match(block, /artifacts: \['alert'\]/);
  assert.doesNotMatch(block, /dashboard|incident|playbook|post-mortem|heartbeat/i);
});
