// FIX-sub-worlds-006 pin: focus did not return to Settings &
// accessibility after Escape, and the search palette did not return
// focus to Search (Review 3 SPLIT, live 708345fb0c, run 2026-12-05
// 17:24–17:27 ET). Both legs live in the world lens the sub-worlds flow
// travels into: the World menu's Settings & accessibility button opens
// WorldAccessibilityMenu, whose Escape returns to the menu with focus
// stranded on the unmounted panel; and the HUD search palette (C key)
// focused its input on open and restored nothing on close.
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
const palette = readFileSync(
  path.join(root, "concord-frontend/components/world/concordia-hud/CommandPalette.tsx"),
  "utf8",
);

test("the Settings & accessibility button is focusable by ref", () => {
  assert.match(shell, /const settingsBtnRef = useRef<HTMLButtonElement>\(null\);/);
  assert.match(shell, /<button\s+ref=\{settingsBtnRef\}\s+type="button"\s+onClick=\{\(\) => setPanel\('settings'\)\}/);
});

test("the settings→menu transition returns focus to that button", () => {
  const start = shell.indexOf("FIX-sub-worlds-006");
  assert.notEqual(start, -1);
  const body = shell.slice(start, shell.indexOf("const leaveLens", start));
  assert.match(body, /if \(panel === 'menu' && prevPanelRef\.current === 'settings'\)/);
  assert.match(body, /settingsBtnRef\.current\?\.focus\(\);/);
  assert.match(body, /prevPanelRef\.current = panel;/);
});

test("opening the menu fresh does not steal focus to the settings button", () => {
  const start = shell.indexOf("FIX-sub-worlds-006");
  const body = shell.slice(start, shell.indexOf("const leaveLens", start));
  // The refocus is gated on the previous panel being 'settings' — a
  // fresh null→menu open does not satisfy it.
  assert.doesNotMatch(body, /prevPanelRef\.current === null/);
  assert.match(body, /prevPanelRef\.current === 'settings'/);
});

test("the search palette captures the previously focused element on open", () => {
  const start = palette.indexOf("FIX-sub-worlds-006");
  assert.notEqual(start, -1);
  const body = palette.slice(start);
  assert.match(body, /const prevFocusRef = useRef<HTMLElement \| null>\(null\);/);
  assert.match(body, /if \(a instanceof HTMLElement && a !== document\.body && !inputRef\.current\?\.contains\(a\)\)/);
  assert.match(body, /prevFocusRef\.current = a;/);
});

test("the search palette restores focus on close", () => {
  const start = palette.indexOf("FIX-sub-worlds-006");
  const body = palette.slice(start);
  assert.match(body, /else if \(prevFocusRef\.current\) \{/);
  assert.match(body, /prevFocusRef\.current = null;/);
  assert.match(body, /requestAnimationFrame\(\(\) => \{ if \(target\.isConnected\) target\.focus\(\); \}\)/);
});

test("the palette still focuses its input on open", () => {
  assert.match(palette, /if \(open && inputRef\.current\) inputRef\.current\.focus\(\);/);
});
