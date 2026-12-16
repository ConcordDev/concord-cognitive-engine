// FIX-masonry-017 (remainder) pin — the pending-only bound for
// inspection field edits. The circle-back re-walk (2026-12-01) proved
// the shipped field-edit path had no bound: after a PASS result an
// edit still saved. Change orders refuse non-pending at the head of
// change-order-update; inspections must refuse the same way, and the
// Edit control must render only while the result is pending.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const masonry = fs.readFileSync(path.join(__dirname, '..', 'domains', 'masonry.js'), 'utf8');
const suite = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'masonry', 'ContractorSuite.tsx'),
  'utf8'
);

function inspectionUpdateSection(src) {
  const start = src.indexOf('"inspection-update"');
  assert.ok(start >= 0, 'inspection-update action exists');
  const next = src.indexOf('registerLensAction', start + 10);
  return src.slice(start, next > start ? next : undefined);
}

test('inspection-update refuses field edits on a resulted inspection', () => {
  const section = inspectionUpdateSection(masonry);
  assert.ok(
    section.includes('Only a pending inspection can be edited'),
    'the named refusal is present in inspection-update'
  );
  assert.ok(
    section.includes('insp.result !== "pending"') || section.includes("insp.result !== 'pending'"),
    'the guard keys on the inspection result being non-pending'
  );
});

test('the refusal fires before any field is mutated', () => {
  const section = inspectionUpdateSection(masonry);
  const guardAt = section.indexOf('Only a pending inspection can be edited');
  const mutateAt = section.indexOf('insp.inspectionType = t');
  assert.ok(mutateAt > 0, 'the field-mutation block exists');
  assert.ok(guardAt >= 0 && guardAt < mutateAt, 'guard precedes the first field mutation');
});

test('the inspection Edit control renders only while the result is pending', () => {
  assert.ok(
    suite.includes("i.result === 'pending'") && suite.includes('beginEdit(i)'),
    'ContractorSuite gates the inspection Edit control on a pending result'
  );
});
