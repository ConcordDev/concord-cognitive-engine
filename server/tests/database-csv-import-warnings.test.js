// database-004 pin — CSV import warnings reach the
// user. Pristine behaviour: the server named renames and
// type coercions in result.warnings and the import
// message dropped them, so imports changed silently.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const client = readFileSync(new URL('../../concord-frontend/components/database/LiveDbClient.tsx', import.meta.url), 'utf8');

test('import message carries server warnings', () => {
  assert.match(client, /warnings\?: string\[\]/);
  assert.match(client, /Warnings: \$\{res\.warnings\.join/);
});
