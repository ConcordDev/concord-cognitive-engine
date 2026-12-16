// NT-103 pin — the photos lens-wide export must carry the library's
// own records. Pristine behaviour: photos live in SQLite
// (user_photos) with no registered export provider, so
// collectLensExport returns nothing over a standing library.
import { test } from 'node:test';
import assert from 'node:assert';
import registerDarkroomActions from '../domains/photos-darkroom.js';
import { collectLensExport, _clearLensExportProvidersForTests } from '../lib/lens-export.js';

const PHOTOS = [
  { id: 'ph1', user_id: 'u1', caption: 'Harbour dawn', original_filename: 'IMG_1.jpg', tags: '["harbour"]', rating: 4, flag: 'pick', exif_json: '{}', edit_json: null, visibility: 'private' },
  { id: 'ph2', user_id: 'u2', caption: 'Not yours', original_filename: 'IMG_2.jpg', tags: '[]', rating: 0, flag: 'none', exif_json: '{}', edit_json: null, visibility: 'private' },
];

function fakeDb() {
  return {
    prepare(sql) {
      return {
        all: (...args) => {
          if (sql.includes('FROM user_photos')) return PHOTOS.filter((p) => p.user_id === args[0]);
          return [];
        },
        get: () => ({ c: 0 }),
      };
    },
  };
}

const runMacro = async (domain, action) => {
  if (domain === 'lens' && action === 'list') return { ok: true, artifacts: [] };
  if (domain === 'dtu' && action === 'list') return { ok: true, dtus: [] };
  return { ok: true };
};

test('photos export carries the caller library records, scoped to the caller', async () => {
  _clearLensExportProvidersForTests();
  registerDarkroomActions(() => {});
  const ctx = { actor: { userId: 'u1' }, db: fakeDb() };
  const out = await collectLensExport({ runMacro, domain: 'photos', ctx });
  assert.equal(out.ok, true);
  const titles = out.artifacts.map((r) => r.title);
  assert.ok(titles.includes('Harbour dawn'), 'the caller photo rides the export');
  assert.ok(!titles.includes('Not yours'), 'another user photo never rides');
});
