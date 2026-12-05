// FIX-auction-002 pin: a refused auction post must render a visible
// in-dialog refusal on both submit paths. Review 3's proof (live
// 47484886bd) found fake inventory ids created no listing, but the
// click path showed only a transient raw code behind the modal
// backdrop (the panel flash renders under the overlay) and the Enter
// path closed the dialog silently (the backdrop closed on Enter).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(
  path.join(REPO, "concord-frontend/components/auction/BoardPanel.tsx"),
  "utf8",
);

test("server refusal renders in-dialog via createError, not the backdrop-hidden flash", () => {
  const create = src.slice(src.indexOf("const handleCreate"), src.indexOf("return (", src.indexOf("const handleCreate")));
  assert.match(create, /setCreateError\(msg\)/);
  assert.match(create, /not_authorized/);
  assert.match(create, /isn't yours to list/);
  assert.doesNotMatch(create, /showFlash\('err', msg\)/);
  assert.match(src, /\{createError && <p role="alert"/);
});

test("Enter submits the listing dialog instead of silently closing it", () => {
  const dialog = src.slice(src.indexOf('aria-label="Close listing dialog"'));
  const backdrop = dialog.slice(0, dialog.indexOf('role="dialog"'));
  assert.match(backdrop, /e\.key === 'Escape'/);
  assert.doesNotMatch(backdrop, /e\.key === 'Enter'[^}]*setShowCreate\(false\)/);
  assert.match(dialog, /e\.key === 'Enter'[^}]*handleCreate\(\)/);
});
