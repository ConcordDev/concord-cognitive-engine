// FIX-sub-worlds-007 pin: after a play-resume the World menu still read
// "Resume play", with no Pause/Active/Resumed label (Review 3 FAILING,
// live 708345fb0c, run 2026-12-05 17:27–17:30 ET). The menu item never
// reflected the live play state the shell already knew
// (useReleaseWhenHidden: released once the tab was hidden 5 min,
// resume() clears it), and it never even called resume(). The cure makes
// the item state-aware: "Resume play" (and a real resume) while released,
// "Back to world" with an Active badge while live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shell = readFileSync(
  path.join(root, "concord-frontend/components/world/WorldUnityShell.tsx"),
  "utf8",
);

function fixBody() {
  // Start at the comment opener, not the FIX marker inside it, so the
  // comment strips cleanly in the "no pause action" leg below.
  const start = shell.indexOf("{/* FIX-sub-worlds-007");
  assert.notEqual(start, -1, "no FIX-sub-worlds-007 block");
  const end = shell.indexOf("</button>", start);
  assert.notEqual(end, -1);
  return shell.slice(start, end);
}

test("the menu item reads the live play state", () => {
  const body = fixBody();
  assert.match(body, /\{released \? \(\s*'Resume play'/);
  assert.match(body, /Back to world/);
});

test("the live state carries an Active label", () => {
  const body = fixBody();
  assert.match(body, /Active/);
  assert.match(body, /text-\[10px\] uppercase tracking-wide/);
});

test("Resume play actually resumes a released world", () => {
  const body = fixBody();
  assert.match(body, /if \(released\) resume\(\);/);
  // The menu still closes and refocuses the game iframe afterwards.
  assert.match(body, /setPanel\(null\);/);
  assert.match(body, /document\.getElementById\(UNITY_IFRAME_ID\)\?\.focus\(\);/);
});

test("no pause action is invented", () => {
  const body = fixBody();
  // The FIX comment names "Pause" as a rejected option — strip comments
  // and assert on the rendered JSX only.
  const code = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /Pause/);
});
