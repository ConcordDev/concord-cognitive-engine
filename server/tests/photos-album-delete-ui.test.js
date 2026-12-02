// FIX-photos-004 pin — the Darkroom Library must offer an album
// delete control wired to the existing album-delete verb, with an
// arm/confirm step. Pristine behaviour: album rows are a bare
// name+count button; the verb has no caller in the UI at all.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'photos', 'darkroom', 'Library.tsx'),
  'utf8'
);

test('album rows carry a delete control that calls album-delete with confirm', () => {
  assert.ok(src.includes("dr('album-delete'"), 'the delete control calls the album-delete verb');
  assert.ok(src.includes('Delete album'), 'the control is labelled for the album it removes');
  assert.ok(src.includes('dr-album-delete-confirm'), 'an explicit confirm step stands before the call');
  assert.ok(src.includes('Its photos are kept'), 'the outcome tells the user the photos survive');
});
