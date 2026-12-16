// FIX-move-builder-007 pin: 'Your moves' carried no search, filter or
// sort control in either method, empty or populated with a probe move
// (Review 3 FAILING, dossier 7087, live 95687a6b, run 2026-12-06
// 04:40–04:41 ET). The search input existed but only rendered past one
// move, and filter/sort did not exist at all. The cure renders the
// controls whenever moves exist: search (name/element/skill-kind), an
// element filter and a skill-kind filter from the distinct values in
// the list, and a sort (list order, name A–Z, tier high-to-low, tier
// low-to-high — the move record carries no date, so no newest sort).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/move-builder/MintedMovesPanel.tsx"),
  "utf8",
);

test("the controls render whenever moves exist, not past one move", () => {
  assert.match(panel, /\(moves \?\? \[\]\)\.length >= 1 && \(/);
  assert.doesNotMatch(panel, /\(moves \?\? \[\]\)\.length > 1 && \(/);
});

test("search, element filter, skill filter, and sort are all present", () => {
  assert.match(panel, /aria-label="Search your moves"/);
  assert.match(panel, /aria-label="Filter by element"/);
  assert.match(panel, /aria-label="Filter by skill kind"/);
  assert.match(panel, /aria-label="Sort moves"/);
});

test("the filters draw their options from the distinct values in the list", () => {
  assert.match(panel, /const elements = \[\.\.\.new Set\(\(moves \?\? \[\]\)\.map\(\(m\) => m\.element\)/);
  assert.match(panel, /const skillKinds = \[\.\.\.new Set\(\(moves \?\? \[\]\)\.map\(\(m\) => m\.skillKind\)/);
  assert.match(panel, /<option value="">All elements<\/option>/);
  assert.match(panel, /<option value="">All skill kinds<\/option>/);
});

test("the sort covers name and tier in both directions", () => {
  assert.match(panel, /if \(sortBy === 'name'\) return a\.name\.localeCompare\(b\.name\);/);
  assert.match(panel, /if \(sortBy === 'tier-desc'\) return \(b\.tier \?\? 1\) - \(a\.tier \?\? 1\);/);
  assert.match(panel, /if \(sortBy === 'tier-asc'\) return \(a\.tier \?\? 1\) - \(b\.tier \?\? 1\);/);
});

test("the no-match message names the active query or the filters", () => {
  assert.match(panel, /No moves match &ldquo;\{moveQuery\.trim\(\)\}&rdquo;\./);
  assert.match(panel, /No moves match the selected filters\./);
});
