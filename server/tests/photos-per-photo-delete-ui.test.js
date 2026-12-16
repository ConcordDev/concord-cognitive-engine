// NT-104 pin — every photo in the Darkroom Library grid must carry
// its own delete control wired to the per-photo delete route, with
// an arm/confirm step. Pristine behaviour: the only delete path is
// the selection toolbar's bulk delete; a single photo cannot be
// deleted without first selecting it.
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

test('photo thumbnails carry a per-photo delete control with confirm', () => {
  assert.ok(src.includes('Delete photo'), 'the control is labelled for the photo it removes');
  assert.ok(src.includes('dr-photo-delete-confirm'), 'an explicit confirm step stands before the call');
  assert.ok(src.includes('/api/photos/${p.id}/delete'), 'the confirm calls the per-photo delete route for that photo');
  assert.ok(src.includes('confirmPhotoDelete'), 'the confirm state is per photo, not the bulk selection state');
});
