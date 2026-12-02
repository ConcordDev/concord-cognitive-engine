// FIX-math-007 pin (import leg) — the Formula Notebook must offer
// an Import control that reads the header export's own formats back
// in (CSV/JSON carrying title, LaTeX body and category) and creates
// formulas through the panel's existing create path, so the export
// round-trips. Pristine behaviour: no import control exists anywhere
// on the surface.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'math', 'FormulaNotebookPanel.tsx'),
  'utf8'
);

test('an Import control with a file input exists on the Notebook surface', () => {
  assert.ok(src.includes('aria-label="Import formulas from a CSV or JSON export"'), 'the import file input is labelled');
  assert.ok(src.includes('accept=".csv,.json'), 'it accepts the export formats');
});

test('the importer parses the export columns and creates through the panel create path', () => {
  assert.ok(src.includes('parseFormulaImport'), 'a parser for the export formats exists');
  assert.ok(src.includes("'latex', 'body'"), 'the LaTeX column aliases are read');
  assert.ok(src.includes("'name', 'title'"), 'the name column aliases are read');
  const at = src.indexOf('const rowsIn = parseFormulaImport');
  assert.ok(at >= 0, 'the file handler invokes the parser');
  const after = src.slice(at, at + 2800);
  assert.ok(after.includes('createFormula('), 'parsed rows are created through createFormula');
  assert.ok(after.includes('Imported '), 'the outcome is reported to the user');
});
