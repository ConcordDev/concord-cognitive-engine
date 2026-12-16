// FIX-staking-001 pin: the workspace pill must not list the current lens.
//
// Review 3's proof (live 47484886bd) found two 'Staking' labels on the top
// bar: the standalone current-lens label plus the highlighted Staking item
// in the Finance workspace pill. PR #3022 removed only the standalone label
// (layout.tsx yields it when a workspace pill renders); the Dec 8 live
// re-walk still found two labels — the pill's active Staking tab and the
// page H1 (NorthStarFrame crumb). The pill is navigation to sibling lenses;
// the current lens is named once by the page heading, so the active tab is
// omitted from the strip. The first visible tab stays the single Tab stop
// (roving-tabs: first when none is active).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tabs = readFileSync(
  path.join(REPO, "concord-frontend/components/common/WorkspaceTabs.tsx"),
  "utf8",
);
const layout = readFileSync(
  path.join(REPO, "concord-frontend/app/lenses/layout.tsx"),
  "utf8",
);
const frame = readFileSync(
  path.join(REPO, "concord-frontend/components/lens/NorthStarFrame.tsx"),
  "utf8",
);

test("workspace pill omits the current lens tab", () => {
  assert.match(tabs, /const visibleTabs = tabs\.filter\(\(tab\) => tab\.path !== activePath\);/);
  assert.match(tabs, /visibleTabs\.map\(\(tab, i\) => \{/);
  assert.doesNotMatch(tabs, /\{tabs\.map\(\(tab, i\) => \{/);
});

test("no active-tab styling remains and the first visible tab is the Tab stop", () => {
  assert.doesNotMatch(tabs, /aria-current/);
  assert.doesNotMatch(tabs, /bg-white\/\[0\.09\]/);
  assert.match(tabs, /tabIndex=\{rovingTabIndex\(false, i, false\)\}/);
});

test("the page heading still names the lens once", () => {
  assert.match(frame, /<h1 className=\{cn\('font-vault mt-1 text-\[1\.75rem\] leading-tight text-zinc-100 sm:text-5xl', subtitle \? 'mb-1' : 'mb-5'\)\}>\s*\{crumb\}\s*<\/h1>/);
  assert.match(layout, /the page heading already names the\s*current lens, so the standalone label would duplicate it/);
});
