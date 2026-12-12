// tests/depth/classroom-cohort-delete-261.test.js
// NT-classroom-delete_ambiguous-261 — the selected cohort's detail
// showed no delete control tied to it (Archive/Leave live on the rows;
// no cohort-delete macro existed). The cure adds a teacher-only
// `cohort-delete` macro in the classroom domain with a full cascade
// (cohort row, enrolments, homework submissions + peer reviews, and
// every workspace record filed under the cohort in every user's
// classroomLens bucket) plus a two-step Delete in the cohort detail.
//
// The domain file imports only lib/lens-authz.js + lib/finite-input.js,
// so this pin imports it directly with a stubbed register + a tiny
// in-memory db stub — no full server boot. On the pristine domain the
// action is not registered at all, so case 1 fails there.
//
// Run: node --test server/tests/depth/classroom-cohort-delete-261.test.js
// from the server/ directory (or the repo root with the path adjusted).
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerClassroomActions from "../../domains/classroom.js";

function makeDb() {
  const tables = {
    classroom_cohorts: [
      { id: 7, teacher_user_id: "teacher-1", status: "active" },
      { id: 8, teacher_user_id: "teacher-1", status: "active" },
      { id: 9, teacher_user_id: "teacher-2", status: "archived" },
    ],
    classroom_enrolments: [
      { cohort_id: 7, student_user_id: "student-1" },
      { cohort_id: 7, student_user_id: "student-2" },
      { cohort_id: 8, student_user_id: "student-1" },
    ],
    homework_submissions: [
      { id: 51, cohort_id: 7, student_user_id: "student-1", dtu_id: "dtu-a" },
      { id: 52, cohort_id: 8, student_user_id: "student-1", dtu_id: "dtu-b" },
    ],
    peer_reviews: [
      { id: 61, submission_id: 51, reviewer_user_id: "student-2", score: 80 },
      { id: 62, submission_id: 52, reviewer_user_id: "student-2", score: 90 },
    ],
  };
  const prepare = (sql) => {
    const s = String(sql);
    // NOTE: SELECTs and DELETEs share their FROM clauses, so the read
    // branches must match on the SELECT verb, not the table alone.
    const isSelect = s.trimStart().toUpperCase().startsWith("SELECT");
    const run = (fn) => ({ run: (...a) => ({ changes: fn(...a) }) });
    if (isSelect && s.includes("FROM classroom_cohorts WHERE id")) {
      return { get: (id) => tables.classroom_cohorts.find((c) => c.id === Number(id)) || null };
    }
    if (isSelect && s.includes("FROM homework_submissions WHERE cohort_id")) {
      return { all: (id) => tables.homework_submissions.filter((r) => r.cohort_id === Number(id)) };
    }
    // One statement: peer reviews of every homework submission in the cohort
    // (DELETE ... WHERE submission_id IN (SELECT id FROM homework_submissions
    // WHERE cohort_id = ?)), bound with the cohort id.
    if (s.includes("DELETE FROM peer_reviews WHERE submission_id IN (SELECT id FROM homework_submissions WHERE cohort_id")) {
      return run((cohortId) => {
        const subIds = new Set(tables.homework_submissions.filter((h) => h.cohort_id === Number(cohortId)).map((h) => h.id));
        const before = tables.peer_reviews.length;
        tables.peer_reviews = tables.peer_reviews.filter((r) => !subIds.has(r.submission_id));
        return before - tables.peer_reviews.length;
      });
    }
    if (s.includes("DELETE FROM homework_submissions WHERE cohort_id")) {
      return run((id) => {
        const before = tables.homework_submissions.length;
        tables.homework_submissions = tables.homework_submissions.filter((r) => r.cohort_id !== Number(id));
        return before - tables.homework_submissions.length;
      });
    }
    if (s.includes("DELETE FROM classroom_enrolments WHERE cohort_id")) {
      return run((id) => {
        const before = tables.classroom_enrolments.length;
        tables.classroom_enrolments = tables.classroom_enrolments.filter((r) => r.cohort_id !== Number(id));
        return before - tables.classroom_enrolments.length;
      });
    }
    if (s.includes("DELETE FROM classroom_cohorts WHERE id")) {
      return run((id, teacher) => {
        const before = tables.classroom_cohorts.length;
        tables.classroom_cohorts = tables.classroom_cohorts.filter(
          (c) => !(c.id === Number(id) && c.teacher_user_id === teacher),
        );
        return before - tables.classroom_cohorts.length;
      });
    }
    throw new Error(`stub db: unhandled SQL: ${s.slice(0, 80)}`);
  };
  return { tables, prepare };
}

function seedState() {
  const map = (rows) => new Map([["teacher-1", rows]]);
  const lens = {
    assignments: map([
      { id: "asg-7", cohortId: 7, title: "C7 work" },
      { id: "asg-8", cohortId: 8, title: "C8 work" },
    ]),
    submissions: new Map([
      ["teacher-1", [{ id: "sub-7", cohortId: 7, assignmentId: "asg-7" }]],
      ["student-1", [{ id: "sub-7s", cohortId: 7, assignmentId: "asg-7" }]],
    ]),
    grades: map([{ id: "gr-7", cohortId: 7, assignmentId: "asg-7" }]),
    stream: map([
      { id: "ev-7", cohortId: 7, text: "C7 note" },
      { id: "ev-8", cohortId: 8, text: "C8 note" },
    ]),
    materials: map([{ id: "mat-8", cohortId: 8, title: "C8 mat" }]),
    quizzes: map([{ id: "qz-7", cohortId: 7, title: "C7 quiz" }]),
    quizAttempts: map([{ id: "qa-7", cohortId: 7, quizId: "qz-7" }]),
  };
  return lens;
}

describe("NT-classroom-delete_ambiguous-261 — classroom.cohort-delete", () => {
  let handlers;
  let db;
  let ctx;

  beforeEach(() => {
    handlers = new Map();
    registerClassroomActions((domain, name, fn) => {
      handlers.set(`${domain}:${name}`, fn);
    });
    db = makeDb();
    globalThis._concordSTATE = { classroomLens: seedState() };
    ctx = { actor: { userId: "teacher-1" }, db };
  });

  const call = (cohortId, over = {}) =>
    handlers.get("classroom:cohort-delete")({ ...ctx, ...over }, null, { cohortId });

  it("registers the cohort-delete action", () => {
    assert.equal(typeof handlers.get("classroom:cohort-delete"), "function");
  });

  it("teacher deletes own cohort: row, enrolments, homework + reviews, and every workspace record under it are gone; the other cohort survives", () => {
    const r = call(7);
    assert.equal(r.ok, true);
    assert.equal(r.result.deleted, 7);
    assert.deepEqual(r.result.removed, {
      enrolments: 2, homeworkSubmissions: 1, peerReviews: 1,
      assignments: 1, submissions: 2, grades: 1, stream: 1,
      materials: 0, quizzes: 1, quizAttempts: 1,
    });
    assert.equal(db.tables.classroom_cohorts.some((c) => c.id === 7), false);
    assert.equal(db.tables.classroom_cohorts.some((c) => c.id === 8), true);
    assert.equal(db.tables.classroom_enrolments.some((e) => e.cohort_id === 7), false);
    assert.equal(db.tables.classroom_enrolments.some((e) => e.cohort_id === 8), true);
    assert.equal(db.tables.homework_submissions.some((h) => h.cohort_id === 7), false);
    assert.equal(db.tables.homework_submissions.some((h) => h.cohort_id === 8), true);
    assert.equal(db.tables.peer_reviews.some((p) => p.submission_id === 51), false);
    assert.equal(db.tables.peer_reviews.some((p) => p.submission_id === 52), true);
    const lens = globalThis._concordSTATE.classroomLens;
    assert.deepEqual(lens.assignments.get("teacher-1").map((a) => a.id), ["asg-8"]);
    assert.equal(lens.submissions.get("student-1").length, 0);
    assert.equal(lens.grades.get("teacher-1").length, 0);
    assert.deepEqual(lens.stream.get("teacher-1").map((e) => e.id), ["ev-8"]);
    assert.equal(lens.materials.get("teacher-1").length, 1);
    assert.equal(lens.quizzes.get("teacher-1").length, 0);
    assert.equal(lens.quizAttempts.get("teacher-1").length, 0);
  });

  it("a non-teacher is refused before anything is removed", () => {
    const r = call(7, { actor: { userId: "student-1" } });
    assert.equal(r.ok, false);
    assert.equal(r.error, "not_teacher");
    assert.equal(db.tables.classroom_cohorts.some((c) => c.id === 7), true);
    assert.equal(globalThis._concordSTATE.classroomLens.assignments.get("teacher-1").length, 2);
  });

  it("a missing cohort is refused with nothing removed", () => {
    const r = call(404);
    assert.equal(r.ok, false);
    assert.equal(r.error, "cohort_not_found");
    assert.equal(db.tables.classroom_cohorts.length, 3);
  });

  it("an archived cohort deletes for its teacher", () => {
    const r = call(9, { actor: { userId: "teacher-2" } });
    assert.equal(r.ok, true);
    assert.equal(r.result.deleted, 9);
    assert.equal(db.tables.classroom_cohorts.some((c) => c.id === 9), false);
  });

  it("no db is refused", () => {
    const r = call(7, { db: undefined });
    assert.equal(r.ok, false);
    assert.equal(r.error, "no_db");
  });
});
