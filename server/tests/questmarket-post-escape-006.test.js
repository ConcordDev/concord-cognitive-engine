// questmarket-006 pin: Escape must close the Post Quest/Bounty dialog
// from anywhere inside it. The overlay's Enter/Space handler only fires
// when the overlay itself holds focus, so a window keydown listener
// scoped to the open dialog carries the Escape leg.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const board = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'questmarket', 'QuestBoard.tsx'), 'utf8');

test('Post dialog closes on Escape via a showPost-scoped keydown listener', () => {
  assert.match(board, /if \(e\.key === 'Escape'\) setShowPost\(false\);/);
  assert.match(board, /window\.addEventListener\('keydown', onKey\);/);
  assert.match(board, /window\.removeEventListener\('keydown', onKey\);/);
  assert.match(board, /\}, \[showPost\]\);/);
});
