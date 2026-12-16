// tests/depth/classroom-roster-006.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-classroom-006 — the cohort view disclosed "A named student roster
// is not available in this view yet": enrolments existed
// (classroom_enrolments) and list_cohorts returned counts, but no
// macro returned WHO is enrolled. classroom.list_roster now does,
// under the file's own disciplines: members only (teacher or enrolled
// student), and public labels only — internal student ids are never
// returned (cohort ids are sequential; the list_cohorts harvesting
// rule). On the pristine server list_roster is an unknown macro and
// every case fails.
//
// Run: node --test --test-timeout=300000 server/tests/depth/classroom-roster-006.test.js

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "./_harness.js";

describe("FIX-classroom-006 — classroom.list_roster", () => {
  let runMacro, teacher, db;
  const asUser = (userId) => ({ ...teacher, actor: { ...teacher.actor, userId } });

  before(async () => {
    ({ runMacro, ctx: teacher } = await macroRuntime("roster-teacher"));
    db = teacher.db;
    db.prepare("INSERT OR IGNORE INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .run("stu-alice-id", "alice-student", "alice@example.test", "x", "2026-01-01T00:00:00.000Z");
  });

  it("the teacher reads a named roster; ids never leave the server", async () => {
    const c = await runMacro("classroom", "create_cohort", { name: "Roster Probe" }, teacher);
    assert.equal(c.ok, true);
    await runMacro("classroom", "enrol", { cohortId: c.cohortId, studentUserId: "stu-alice-id" }, teacher);
    await runMacro("classroom", "enrol", { cohortId: c.cohortId, studentUserId: "stu-ghost-id" }, teacher);

    const r = await runMacro("classroom", "list_roster", { cohortId: c.cohortId }, teacher);
    assert.equal(r.ok, true);
    assert.equal(r.count, 2);
    assert.deepEqual(r.students.map((s) => s.display_name), ["alice-student", "Unnamed student"]);
    assert.ok(!JSON.stringify(r).includes("stu-alice-id"), "raw student id leaked");
    assert.ok(!JSON.stringify(r).includes("stu-ghost-id"), "raw student id leaked");
  });

  it("an enrolled student may read it; a non-member may not", async () => {
    const c = await runMacro("classroom", "create_cohort", { name: "Roster Probe 2" }, teacher);
    await runMacro("classroom", "enrol", { cohortId: c.cohortId, studentUserId: "stu-alice-id" }, teacher);

    const member = await runMacro("classroom", "list_roster", { cohortId: c.cohortId }, asUser("stu-alice-id"));
    assert.equal(member.ok, true);
    assert.equal(member.count, 1);

    const outsider = await runMacro("classroom", "list_roster", { cohortId: c.cohortId }, asUser("total-outsider"));
    assert.equal(outsider.ok, false);
    assert.equal(outsider.reason, "not_in_cohort");
  });

  it("a missing cohort refuses as cohort_not_found", async () => {
    const r = await runMacro("classroom", "list_roster", { cohortId: 999999 }, teacher);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "cohort_not_found");
  });
});
