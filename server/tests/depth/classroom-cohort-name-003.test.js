// tests/depth/classroom-cohort-name-003.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-classroom-003 (cohort leg) — create_cohort checked only `!name`,
// so a whitespace-only name minted a cohort with a blank name (live
// probe: cohort #76 on builder06, created by the walk). The macro now
// trims, refuses blank-after-trim with the existing missing_name
// reason, and stores the trimmed name. On the pristine server the
// whitespace case succeeds with a blank name and the padded case
// stores its padding — both assertions fail there.
//
// Run: node --test --test-timeout=300000 server/tests/depth/classroom-cohort-name-003.test.js

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "./_harness.js";

describe("FIX-classroom-003 — classroom.create_cohort name hygiene", () => {
  let runMacro, teacher, db;

  before(async () => {
    ({ runMacro, ctx: teacher } = await macroRuntime("cohort-name-teacher"));
    db = teacher.db;
  });

  it("refuses a whitespace-only name and mints nothing", async () => {
    const before = db.prepare("SELECT COUNT(*) AS n FROM classroom_cohorts").get().n;
    const r = await runMacro("classroom", "create_cohort", { name: "   " }, teacher);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "missing_name");
    const after = db.prepare("SELECT COUNT(*) AS n FROM classroom_cohorts").get().n;
    assert.equal(after, before);
  });

  it("refuses an empty name with the same reason", async () => {
    const r = await runMacro("classroom", "create_cohort", { name: "" }, teacher);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "missing_name");
  });

  it("stores a padded name trimmed", async () => {
    const r = await runMacro("classroom", "create_cohort", { name: "  Trim Probe Cohort  " }, teacher);
    assert.equal(r.ok, true);
    const row = db.prepare("SELECT name FROM classroom_cohorts WHERE id = ?").get(r.cohortId);
    assert.equal(row.name, "Trim Probe Cohort");
  });
});
