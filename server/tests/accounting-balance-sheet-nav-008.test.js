// accounting-008 pin: the Books sidebar REPORTS list must carry a
// Balance sheet item, and selecting it must mount the real
// macro-backed BalanceSheetTab (the same panel the Workbench shows).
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

test('BooksSection mounts BalanceSheetTab for the balance nav', () => {
  const section = read('BooksSection.tsx');
  assert.match(section, /import \{ BalanceSheetTab \} from '\.\/AccountingWorkbench';/);
  assert.match(section, /\{nav === 'balance'\s+&& <BalanceSheetTab \/>\}/);
  const workbench = read('AccountingWorkbench.tsx');
  assert.match(workbench, /export function BalanceSheetTab\(\)/);
});
