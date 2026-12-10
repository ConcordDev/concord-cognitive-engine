// repair-telemetry-001 pin — Export hides on the
// operator-gated surface. Pristine behaviour: the
// toolbar rendered Export for every viewer.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const toolbar = readFileSync(new URL('../../concord-frontend/components/lens/LensToolbar.tsx', import.meta.url), 'utf8');

test('export is gated with the surface', () => {
  assert.match(toolbar, /exportGated = domain === 'repair-telemetry' && !canViewRepairTelemetry\(user\)/);
  assert.match(toolbar, /\{!exportGated && <ExportMenu/);
});
