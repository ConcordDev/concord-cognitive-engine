// FIX-telecommunications-001 pin: ArrowRight did not move focus/selection
// to the next RF Network Planner tab (Review 3 FAILING, live 7b05948273,
// run 2026-12-05 14:26–14:27 ET). The tab strip was plain buttons with
// only onClick — no tablist semantics, no roving tabindex, no arrow-key
// handler. The cure makes it a roving-tabindex tablist with automatic
// activation, following this seat's fashion-011 cure (PR #2598).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(
    root,
    "concord-frontend/components/telecommunications/RFPlanner.tsx",
  ),
  "utf8",
);

test("the tab strip is a tablist with roving tabindex", () => {
  assert.match(panel, /role="tablist"/);
  assert.match(panel, /role="tab"/);
  assert.match(panel, /aria-selected=\{tab === key\}/);
  assert.match(panel, /tabIndex=\{tab === key \? 0 : -1\}/);
});

test("ArrowRight moves focus and selection to the next tab, wrapping", () => {
  assert.match(panel, /if \(e\.key === 'ArrowRight'\) next = \(index \+ 1\) % TABS\.length;/);
  assert.match(panel, /setTab\(TABS\[next\]\.key\);/);
  assert.match(panel, /tabButtonRefs\.current\[next\]\?\.focus\(\);/);
});

test("ArrowLeft, Home and End are handled the same way", () => {
  assert.match(panel, /else if \(e\.key === 'ArrowLeft'\) next = \(index - 1 \+ TABS\.length\) % TABS\.length;/);
  assert.match(panel, /else if \(e\.key === 'Home'\) next = 0;/);
  assert.match(panel, /else if \(e\.key === 'End'\) next = TABS\.length - 1;/);
  assert.match(panel, /e\.preventDefault\(\);/);
});

test("the arrow-key handler calls the shared setTab (both tab modes)", () => {
  // setTab is onTabChange ?? setInternalTab, so the keys work whether the
  // host page drives the tab or the planner owns it.
  assert.match(panel, /const setTab = onTabChange \?\? setInternalTab;/);
});
