// FIX-privacy-014 pin: the disabled Schedule account deletion label
// must meet AA contrast in Dark theme. Review 3 (live 7b05948273)
// measured it at 2.20:1: disabled:opacity-40 blended the rose-300
// label toward the dark button background. The disabled state is now
// carried by the cursor and a stable background, not by fading the
// label below AA.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/privacy/DataControlsPanel.tsx"),
  "utf8",
);
const section = panel.slice(panel.indexOf("function AccountDeletionSection()"));

test("schedule deletion button does not fade its label when disabled", () => {
  const button = section.match(/disabled=\{!canDelete \|\| busy !== null\}[\s\S]{0,400}Schedule account deletion/)?.[0] ?? "";
  assert.match(button, /text-rose-300/);
  assert.match(button, /disabled:cursor-not-allowed/);
  assert.doesNotMatch(button, /disabled:opacity-/);
});
