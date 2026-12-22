// robotics-001 pin: every tab's own content existed below the arXiv
// panel, but selecting a tab did not visibly present that content in
// the viewport (Review 3 SPLIT, dossier 6454, 2026-12-06) — the page's
// onTab was a bare setActiveTab with no ref on the content region, no
// scrollIntoView, and no focus management on tab change. The cure adds
// a ref on the tab-content region plus a useEffect on activeTab that
// scrolls it into view (block 'nearest'). Keyboard commands and the
// Register CTA funnel through setActiveTab, so the same effect covers
// them. The live behaviour (click a tab, its content comes into view)
// is Review 3's re-walk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(root, "concord-frontend/app/lenses/robotics/page.tsx"),
  "utf8",
);

test("a ref marks the tab-content region", () => {
  assert.match(page, /const tabContentRef = useRef<HTMLDivElement \| null>\(null\);/);
  assert.match(page, /<div ref=\{tabContentRef\}>/);
});

test("a tab change scrolls the content region into view", () => {
  assert.match(page, /useEffect\(\(\) => \{/);
  assert.match(page, /tabContentRef\.current\?\.scrollIntoView\(\{ behavior: 'smooth', block: 'nearest' \}\);/);
  assert.match(page, /\}, \[activeTab\]\);/);
});

test("the ref wraps the tab-swapped panels, not the shared sections below", () => {
  const open = page.indexOf("<div ref={tabContentRef}>");
  assert.notEqual(open, -1, "no ref div");
  const close = page.indexOf("{/* Calculator workbench */}", open);
  assert.notEqual(close, -1);
  const region = page.slice(open, close);
  assert.match(region, /activeTab === 'fleet'/);
  assert.match(region, /activeTab === 'telemetry'/);
  assert.match(region, /activeTab === 'missions'/);
  assert.match(region, /activeTab === 'kinematics'/);
  assert.match(region, /activeTab === 'pathplan'/);
  assert.match(region, /activeTab === 'urdf'/);
  assert.match(region, /activeTab === 'teleop'/);
  assert.match(region, /activeTab === 'sensors'/);
  assert.match(region, /Robot selector/);
  assert.doesNotMatch(region, /RoboticsActionPanel/);
  assert.doesNotMatch(region, /RoboticsRepos/);
});

test("the arXiv panel stays bounded above the tab content", () => {
  const arxiv = page.indexOf('<div className="max-h-64 overflow-y-auto">');
  const ref = page.indexOf("<div ref={tabContentRef}>");
  assert.notEqual(arxiv, -1, "no bounded arXiv panel");
  assert.ok(arxiv < ref, "the ref div must come after the arXiv panel");
});

test("tab selection itself is untouched — the same setActiveTab paths", () => {
  assert.match(page, /onTab=\{\(id\) => setActiveTab\(id as Tab\)\}/);
  assert.match(page, /cta=\{\{ label: 'Register a robot', icon: Plus, onClick: \(\) => setActiveTab\('fleet'\) \}\}/);
  assert.match(page, /action: \(\) => setActiveTab\('fleet'\)/);
});
