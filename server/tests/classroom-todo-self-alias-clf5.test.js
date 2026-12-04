// CL-F5 — To-do misclassified a graded assignment as UPCOMING
// (Review 5, Pair 3 Draw 5, 2026-12-03; reproduced live by B8's
// solo-submission exercise, 2026-12-04): the battery submission was
// keyed by the literal string "Tester" (the name typed into the
// Student id field), the standing records key the account UUID, and
// the to-do's blank = me lookup by UUID could not see the
// name-keyed record — a submitted, graded assignment stood as
// UPCOMING (1) with DONE (0) for the person who submitted it.
//
// The cure, both halves pinned here:
//  1. submission-create canonicalizes a studentId that is the
//     caller's own handle to the caller's account id, so the record
//     is born under the key every lookup uses.
//  2. todo, when resolving the caller's own list, also matches
//     records keyed by the caller's handle — records created before
//     the cure classify correctly. An explicit lookup for another
//     student still matches that exact key only, and a submission
//     recorded under someone else's id is never claimed as the
//     caller's.
//
// On the pre-cure code all three tests fail: the typed name is
// stored verbatim, and the seeded name-keyed record reads UPCOMING.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerClassroomActions from "../domains/classroom.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) {
  assert.equal(domain, "classroom", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`classroom.${name} not registered`);
  const virtualArtifact = { id: null, domain: "classroom", type: "domain_action", data: input || {}, meta: {} };
  return fn(ctx, virtualArtifact, input || {});
}

before(() => { registerClassroomActions(registerLensAction); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});

const CTX = { actor: { userId: "0a6c582d-5029-4372-b249-530a9675509c", username: "Tester" } };
const UUID = CTX.actor.userId;

function makeAssignment(ctx) {
  const r = call("assignment-create", ctx, { cohortId: 12, title: "Battery", points: 100 });
  assert.equal(r.ok, true);
  return r.result.assignment;
}

describe("CL-F5 — the caller's own name is the caller's id", () => {
  it("submission-create canonicalizes the caller's typed handle to the account id", () => {
    const a = makeAssignment(CTX);
    const r = call("submission-create", CTX, { assignmentId: a.id, content: "named work", studentId: "Tester" });
    assert.equal(r.ok, true);
    assert.equal(r.result.submission.studentId, UUID);
    // …and the to-do classifies it without any special casing.
    call("grade-submission", CTX, { submissionId: r.result.submission.id, score: 80, feedback: "ok", returned: true });
    const todo = call("todo", CTX, {});
    assert.equal(todo.result.counts.done, 1);
    assert.equal(todo.result.counts.upcoming, 0);
  });

  it("todo sees a legacy record keyed by the caller's handle (seeded pre-cure shape)", () => {
    const a = makeAssignment(CTX);
    // Seed the exact pre-cure shape directly into the store: a
    // submission + grade keyed by the literal name string.
    const s = globalThis._concordSTATE.classroomLens;
    s.submissions.set(UUID, [{
      id: "sub_legacy", assignmentId: a.id, studentId: "Tester",
      content: "battery work", dtuId: null, attachments: [],
      status: "returned", submittedAt: new Date().toISOString(),
    }]);
    s.grades.set(UUID, [{
      id: "grd_legacy", submissionId: "sub_legacy", assignmentId: a.id,
      studentId: "Tester", score: 80, maxPoints: 100, percent: 80,
      feedback: "", rubricScores: [], returned: true, gradedAt: new Date().toISOString(),
    }]);
    const todo = call("todo", CTX, {});
    assert.equal(todo.result.counts.done, 1, "the graded legacy record must land in DONE");
    assert.equal(todo.result.counts.upcoming, 0);
    assert.equal(todo.result.done[0].status, "graded");
    assert.equal(todo.result.done[0].score, 80);
  });

  it("another student's key is never rewritten or claimed", () => {
    const a = makeAssignment(CTX);
    const r = call("submission-create", CTX, { assignmentId: a.id, content: "on behalf", studentId: "student-xyz" });
    assert.equal(r.ok, true);
    assert.equal(r.result.submission.studentId, "student-xyz", "a teacher recording another student keeps that key");
    const todo = call("todo", CTX, {});
    assert.equal(todo.result.counts.done, 0);
    assert.equal(todo.result.counts.upcoming, 1, "the other student's work does not complete the caller's to-do");
    // An explicit lookup for that student still finds it exactly.
    const theirs = call("todo", CTX, { studentId: "student-xyz" });
    assert.equal(theirs.result.counts.done, 1);
  });
});
