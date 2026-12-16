// P0-17 pin — the backup-delta report covers the whole delta, assigned.
//
// MODEL STATED ON ITS FACE: content assertions against the checked-out
// report. The delta's ground truth (250 files, +13,986 / −46, refs in
// the report header) was measured at the premise from the two branches;
// this pin guards the report's completeness properties in the tree:
// exactly 250 file rows, no row left UNASSIGNED, and the summary counts
// agreeing with the table (224 + 18 + 1 + 4 + 1 + 2 = 250).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const report = fs.readFileSync(path.join(ROOT, "apps/concordia-living-world/unity-client/.Aura/BACKUP_DELTA_REPORT.md"), "utf8");
const table = report.split("**Every file.**")[1];
const rows = table.split("\n").filter((l) => /^\| [AMDR]/.test(l));

describe("P0-17 backup delta report", () => {
  it("covers exactly the 250-file delta, every file assigned", () => {
    assert.equal(rows.length, 250);
    for (const r of rows) assert.doesNotMatch(r, /UNASSIGNED/);
    const count = (s) => rows.filter((r) => r.includes(s)).length;
    assert.equal(count("P0-05 rail (Mixamo)"), 224);
    assert.equal(count("| DROP |"), 18);
    assert.equal(count("L7 follow-up"), 1);
    assert.equal(count("proposed L9"), 4);
    assert.equal(count("proposed L10"), 1);
    assert.equal(count("proposed L11"), 2);
  });
  it("states its refs and the verified figures", () => {
    assert.match(report, /51908c2565e8005c0e70762c6af8d3d7d264d0ef/);
    assert.match(report, /60b7ab9f8cdccb68fb3252d00d50673c34991f9e/);
    assert.match(report, /250 files changed, \+13,986 insertions/);
  });
});
