// reasoning-005 pin: the Chains surface (ChainProofPanel) must offer an
// owner-gated chain delete control wired to the remove helper, matching
// the AnalysisPanel contract.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'reasoning', 'ChainProofPanel.tsx'), 'utf8');

test('Chains surface renders an owner-gated delete control', () => {
  assert.match(src, /chain\.ownerId === myUserId/);
  assert.match(src, /aria-label=\{`Delete chain: \$\{chain\.question\}`\}/);
});

test('delete confirm calls the reasoning remove helper', () => {
  assert.match(src, /apiHelpers\.reasoning\.remove\(chainId\)/);
  assert.match(src, /Confirm delete/);
});
