// Pin for FIX-civic-bonds-013: the bond list carries working search, filter,
// and sort controls (desktop leg; the mobile floating-button leg routes to B7).
// Reads the real helpers out of the lens page, strips their TS annotations,
// and runs them — no copy of the logic lives in this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(
  new URL('../concord-frontend/app/lenses/civic-bonds/page.tsx', import.meta.url),
  'utf8',
);

function extract(name) {
  const m = page.match(new RegExp(`function ${name}[\\s\\S]*?\\n\\}\\n`));
  if (!m) return null;
  // The helpers carry only simple TS annotations — strip them for node eval.
  const js = m[0].replace(/: [A-Za-z_][A-Za-z0-9_\[\]]*/g, '');
  // One eval: the declaration binds the name, the trailing expression returns it.
  return eval(`${js}\n${name};`);
}

const filterCivicBonds = extract('filterCivicBonds');
const sortCivicBonds = extract('sortCivicBonds');

const bonds = [
  { title: 'River Bridge', description: 'Repair the old river crossing', status: 'voting', target_amount: 500, current_pledged: 120 },
  { title: 'School Roof', description: 'Replace the school roof', status: 'funding', target_amount: 300, current_pledged: 280 },
  { title: 'Park Lights', description: null, status: 'proposed', target_amount: 100, current_pledged: 0 },
];
const titles = (rows) => rows.map((b) => b.title);

test('search matches title, case-insensitive', () => {
  assert.ok(filterCivicBonds, 'filterCivicBonds must exist in the page');
  assert.deepEqual(titles(filterCivicBonds(bonds, 'river', '')), ['River Bridge']);
  assert.deepEqual(titles(filterCivicBonds(bonds, 'RIVER', '')), ['River Bridge']);
});

test('search matches description too', () => {
  assert.ok(filterCivicBonds, 'filterCivicBonds must exist in the page');
  assert.deepEqual(titles(filterCivicBonds(bonds, 'crossing', '')), ['River Bridge']);
  assert.deepEqual(titles(filterCivicBonds(bonds, 'zzz', '')), []);
});

test('status filter keeps only that status', () => {
  assert.ok(filterCivicBonds, 'filterCivicBonds must exist in the page');
  assert.deepEqual(titles(filterCivicBonds(bonds, '', 'voting')), ['River Bridge']);
  assert.deepEqual(titles(filterCivicBonds(bonds, '', 'funding')), ['School Roof']);
  assert.deepEqual(titles(filterCivicBonds(bonds, 'roof', 'funding')), ['School Roof']);
  assert.deepEqual(titles(filterCivicBonds(bonds, 'roof', 'voting')), []);
});

test('sort orders: title A-Z, target high-low, pledged high-low, list order kept', () => {
  assert.ok(sortCivicBonds, 'sortCivicBonds must exist in the page');
  assert.deepEqual(titles(sortCivicBonds(bonds, 'title')), ['Park Lights', 'River Bridge', 'School Roof']);
  assert.deepEqual(titles(sortCivicBonds(bonds, 'target-desc')), ['River Bridge', 'School Roof', 'Park Lights']);
  assert.deepEqual(titles(sortCivicBonds(bonds, 'target-asc')), ['Park Lights', 'School Roof', 'River Bridge']);
  assert.deepEqual(titles(sortCivicBonds(bonds, 'pledged-desc')), ['School Roof', 'River Bridge', 'Park Lights']);
  assert.deepEqual(titles(sortCivicBonds(bonds, 'list')), ['River Bridge', 'School Roof', 'Park Lights']);
});

test('controls are wired in the list JSX', () => {
  assert.ok(page.includes('aria-label="Search bonds"'), 'search input present');
  assert.ok(page.includes('aria-label="Filter bonds by status"'), 'status filter present');
  assert.ok(page.includes('aria-label="Sort bonds"'), 'sort select present');
  assert.ok(page.includes('No bonds match'), 'no-match message present');
  assert.ok(page.includes('visibleBonds.map'), 'list renders the filtered/sorted rows');
  assert.ok(page.includes('All statuses'), 'status filter offers all statuses');
});
