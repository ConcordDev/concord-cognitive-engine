// creative-009 pin — Escape closes the library uploader.
// Pristine behaviour: ArtifactUploader renders unconditionally in
// the library view, so Escape leaves it shown.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/creative/page.tsx', import.meta.url), 'utf8');

test('Escape closes the library uploader', () => {
  assert.match(src, /const \[uploaderOpen, setUploaderOpen\] = useState\(true\)/, 'uploader visibility state');
  assert.match(src, /if \(view !== 'library' \|\| !uploaderOpen\) return;/, 'listener scoped to the open uploader');
  assert.match(src, /e\.key === 'Escape'\) setUploaderOpen\(false\)/, 'Escape closes the uploader');
  assert.match(src, /\{uploaderOpen && <ArtifactUploader/, 'uploader renders only while open');
  assert.match(src, /setView\('library'\); setUploaderOpen\(true\)/, 'CTA reopens the uploader');
});
