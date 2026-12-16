// FIX-legal-007 pin: Escape must close the inline matter form.
// Review 3's SPLIT (live 7b05948273) found Tab after "New" correctly
// focuses the form's first field, but Escape left the form open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/legal/MattersPanel.tsx"),
  "utf8",
);

test("inline matter form closes on Escape", () => {
  assert.match(panel, /onKeyDown=\{\(e\) => \{ if \(e\.key === 'Escape'\) \{ e\.stopPropagation\(\); setCreating\(false\); \} \}\}/);
});

test("the Escape handler sits on the creating form container", () => {
  const formAt = panel.indexOf("{creating && (");
  const escapeAt = panel.indexOf("e.key === 'Escape'");
  const firstFieldAt = panel.indexOf('placeholder="Matter name *"', formAt);
  assert.ok(formAt >= 0 && escapeAt > formAt && escapeAt < firstFieldAt);
});
