import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/pharmacy/RxMedicationsPanel.tsx', import.meta.url), 'utf8');

test('dose Undo requires a confirmation step', () => {
  assert.match(src, /const \[undoArmed, setUndoArmed\] = useState<string \| null>\(null\)/);
  assert.match(src, /Confirm undo/);
  const undoCalls = src.match(/lensRun\('pharmacy', 'dose-undo'/g) || [];
  assert.equal(undoCalls.length, 1);
  assert.match(src, /setUndoArmed\(null\); void lensRun\('pharmacy', 'dose-undo'/);
});
