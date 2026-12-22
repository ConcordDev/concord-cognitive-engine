// FIX-veterinary-001 pin: the visit (medical-record) delete must gain a
// confirmation step matching the patient-delete pattern, instead of
// deleting instantly with no confirmation and no undo. Review 3's SPLIT
// (live GB-1842) found patient delete WORKING — gated by the inline
// 'Confirm delete?' / 'Cancel delete' step — while visit delete FAILED
// in both methods. Vaccine delete shares the exact same unconfirmed
// one-click path, so the cure covers it too. The shared control is
// StickyDeleteConfirm (already imported and used for patient delete).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(
    root,
    "concord-frontend/components/veterinary/PatientsPanel.tsx",
  ),
  "utf8",
);

test("visit delete goes through StickyDeleteConfirm, not a bare button", () => {
  assert.doesNotMatch(panel, /onClick=\{\(\) => removeVisit\(v\.id\)\}/);
  assert.match(panel, /onConfirm=\{\(\) => removeVisit\(v\.id\)\}/);
  assert.match(panel, /armAriaLabel=\{`Delete visit \$\{v\.kind\} \$\{v\.date\}`\}/);
});

test("vaccine delete goes through StickyDeleteConfirm, not a bare button", () => {
  assert.doesNotMatch(panel, /onClick=\{\(\) => removeVaccine\(v\.id\)\}/);
  assert.match(panel, /onConfirm=\{\(\) => removeVaccine\(v\.id\)\}/);
  assert.match(panel, /armAriaLabel=\{`Delete vaccination \$\{v\.vaccine\}`\}/);
});

test("patient delete still uses StickyDeleteConfirm", () => {
  assert.match(panel, /onConfirm=\{\(\) => removePatient\(p\.id\)\}/);
  assert.match(panel, /armAriaLabel="Delete patient"/);
});

test("the shared control is imported", () => {
  assert.match(
    panel,
    /import \{ StickyDeleteConfirm \} from '@\/components\/common\/StickyDeleteConfirm';/,
  );
});
