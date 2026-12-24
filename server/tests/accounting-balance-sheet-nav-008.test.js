// accounting-008 pin: the balance sheet must be one press away and come from
// the server. It has its own place on the Reports page; the shell keeps the id.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'accounting', f), 'utf8');

test('Books REPORTS nav includes a Balance sheet item', () => {
  const shell = read('BooksShell.tsx');
  assert.match(shell, /\| 'balance'/);
  assert.match(shell, /\{ id: 'balance',\s+label: 'Balance sheet',[^}]*group: 'reports' \}/);
});

test('the Reports page shows the balance sheet the server worked out', () => {
  const book = read('DayBook.tsx');
  assert.match(book, /\['reports', 'Reports'\]/);
  assert.match(book, /run<Balance>\('balance-sheet-compute', \{ asOf: range\.end \}\)/);
  assert.match(book, /\{room === 'reports' && <ReportsPage [^>]*balance=\{balance\}/);
  assert.match(read('book/ReportsPage.tsx'), /<Sheet title="Balance sheet"/);
});
