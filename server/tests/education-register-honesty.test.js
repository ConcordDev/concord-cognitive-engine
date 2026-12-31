// Education — The Register (approved look 2026-12-22 08:27 ET, v2).
// Teacher register over shared assignments: roster states reconcile
// (returned + handed-in + not-started = roster), no Drafting state is
// invented (no draft record exists), return-with-grade stamps only on
// author confirmation with score inside maxPoints, learner sees the
// returned grade + margin feedback, attendance is teacher-recorded
// (not live presence), gradebook distribution/median from returned
// work only, raw learner ids never leave the server.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEducationActions from "../domains/education.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`education.${name}`);
  assert.ok(fn, `education.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
const teacher = "reg-teacher-1a2b";
const ana = "reg-ana-3c4d";
const ben = "reg-ben-5e6f";
const outsider = "reg-out-7g8h";
const ctxT = { actor: { userId: teacher }, userId: teacher };
const ctxA = { actor: { userId: ana }, userId: ana };
const ctxB = { actor: { userId: ben }, userId: ben };
const ctxO = { actor: { userId: outsider }, userId: outsider };

before(() => { registerEducationActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map(), educationLens: { decks: new Map(), cards: new Map() } };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

function seed() {
  const course = call("courses-create", ctxT, { title: "Register English TEST", status: "published" });
  assert.equal(course.ok, true, course.error);
  const courseId = course.result.course.id;
  const asgn = call("assignments-create", ctxT, {
    courseId, title: "Set text essay", maxPoints: 20, peerReviewCount: 1,
    dueAt: "2026-12-20", rubric: [
      { criterion: "Claim", max: 8 }, { criterion: "Evidence", max: 7 }, { criterion: "Structure", max: 5 },
    ],
  });
  assert.equal(asgn.ok, true, asgn.error);
  const assignmentId = asgn.result.assignment.id;
  assert.equal(call("enrollments-enroll", ctxA, { courseId }).ok, true);
  assert.equal(call("enrollments-enroll", ctxB, { courseId }).ok, true);
  const sub = call("assignments-submit", ctxA, { assignmentId, text: "Ana essay TEST" });
  assert.equal(sub.ok, true, sub.error);
  return { courseId, assignmentId, submissionId: sub.result.submission.id };
}

describe("education register honesty", () => {
  it("board reconciles roster states, no drafting invented, no raw ids, outsider sees no class", () => {
    const { courseId, assignmentId } = seed();
    const board = call("register-board", ctxT, { courseId, today: "2026-12-24" });
    assert.equal(board.ok, true, board.error);
    const cls = board.result.teaching.find((c) => c.courseId === courseId);
    assert.ok(cls, "teacher class present");
    assert.equal(cls.rosterCount, 2);
    const flow = cls.assignments.find((a) => a.id === assignmentId).flow;
    assert.deepEqual(
      { set: flow.set, handedIn: flow.handedIn, marking: flow.marking, returned: flow.returned, notStarted: flow.notStarted },
      { set: 2, handedIn: 1, marking: 1, returned: 0, notStarted: 1 });
    assert.equal(flow.returned + flow.marking + flow.notStarted, flow.set);
    assert.equal(JSON.stringify(board).includes(ana), false, "raw learner id leaked");
    assert.equal(JSON.stringify(board).includes(ben), false, "raw learner id leaked");
    assert.equal(/drafting/i.test(JSON.stringify(board.result.teaching)), false, "drafting state invented");
    // Ben not started + past due (due 2026-12-20, today 2026-12-24) named plainly.
    assert.ok(cls.needsAttention.some((n) => /not started/i.test(n.reason) && /past due|due 2026-12-20/i.test(n.reason)));
    const out = call("register-board", ctxO, { today: "2026-12-24" });
    assert.equal(out.result.teaching.length, 0);
    assert.equal(out.result.learning.length, 0);
  });

  it("return stamps only author-confirmed grade inside maxPoints; learner sees grade + feedback; re-return named", () => {
    const { courseId, assignmentId, submissionId } = seed();
    const denied = call("register-return", ctxA, { submissionId, score: 20, feedback: "mine" });
    assert.equal(denied.ok, false);
    assert.match(denied.error, /only the course author|not authorized/i);
    const over = call("register-return", ctxT, { submissionId, score: 21, feedback: "too much" });
    assert.equal(over.ok, false);
    assert.match(over.error, /between 0 and 20|maxPoints/i);
    const noFeedback = call("register-return", ctxT, { submissionId, score: 17, feedback: "  " });
    assert.equal(noFeedback.ok, false);
    const badRubric = call("register-return", ctxT, {
      submissionId, score: 17, feedback: "Strong thesis",
      rubricScores: [{ criterion: "Claim", score: 9 }],
    });
    assert.equal(badRubric.ok, false);
    const ret = call("register-return", ctxT, {
      submissionId, score: 17, feedback: "Strong thesis — evidence needs page refs",
      rubricScores: [{ criterion: "Claim", score: 7 }, { criterion: "Evidence", score: 6 }, { criterion: "Structure", score: 4 }],
    });
    assert.equal(ret.ok, true, ret.error);
    assert.equal(ret.result.grade.score, 17);
    assert.equal(ret.result.grade.maxPoints, 20);
    assert.equal(ret.result.grade.pct, 85);
    assert.ok(ret.result.grade.returnedAt);
    assert.match(ret.result.note, /Returned.*17\/20|stamp/i);
    // Learner side: own returned grade + margin feedback visible; classmate's work is not.
    const learnA = call("register-board", ctxA, { today: "2026-12-24" });
    const mine = learnA.result.learning.find((c) => c.courseId === courseId)
      .assignments.find((a) => a.id === assignmentId);
    assert.equal(mine.myState, "returned");
    assert.equal(mine.mySubmission.grade.score, 17);
    assert.match(mine.mySubmission.grade.feedback, /Strong thesis/);
    const learnB = call("register-board", ctxB, { today: "2026-12-24" });
    assert.equal(JSON.stringify(learnB.result.learning).includes("Ana essay"), false);
    assert.equal(JSON.stringify(learnB.result.learning).includes("Strong thesis"), false);
    // Teacher flow now returned 1 / marking 0; gradebook from returned only.
    const board = call("register-board", ctxT, { courseId, today: "2026-12-24" });
    const cls = board.result.teaching[0];
    assert.equal(cls.assignments[0].flow.returned, 1);
    assert.equal(cls.assignments[0].flow.marking, 0);
    assert.equal(cls.gradebook.returnedCount, 1);
    assert.equal(cls.gradebook.medianPct, 85);
    assert.equal(cls.gradebook.distribution.reduce((s, b) => s + b.count, 0), 1);
    const again = call("register-return", ctxT, { submissionId, score: 18, feedback: "Re-read: stronger" });
    assert.equal(again.ok, true);
    assert.match(again.result.note, /re-returned|replaced/i);
    assert.equal(again.result.grade.score, 18);
  });

  it("attendance is teacher-recorded for roster rows only, counts reconcile, impossible date refused", () => {
    const { courseId } = seed();
    const board = call("register-board", ctxT, { courseId, today: "2026-12-24" });
    const rows = board.result.teaching[0].roster;
    assert.equal(rows.length, 2);
    const marks = { [rows[0].rowKey]: "present", [rows[1].rowKey]: "late" };
    const denied = call("register-attendance", ctxA, { courseId, date: "2026-12-24", marks });
    assert.equal(denied.ok, false);
    const badDate = call("register-attendance", ctxT, { courseId, date: "2026-02-30", marks });
    assert.equal(badDate.ok, false);
    const stranger = call("register-attendance", ctxT, {
      courseId, date: "2026-12-24", marks: { "enr_not_on_roster": "present" },
    });
    assert.equal(stranger.ok, false);
    assert.match(stranger.error, /roster/i);
    const saved = call("register-attendance", ctxT, { courseId, date: "2026-12-24", marks });
    assert.equal(saved.ok, true, saved.error);
    assert.match(saved.result.note, /teacher-recorded|recorded by you/i);
    const after = call("register-board", ctxT, { courseId, today: "2026-12-24" });
    const att = after.result.teaching[0].attendance;
    assert.deepEqual(
      { present: att.present, late: att.late, absent: att.absent, unmarked: att.unmarked },
      { present: 1, late: 1, absent: 0, unmarked: 0 });
    assert.equal(att.present + att.late + att.absent + att.unmarked, 2);
  });

  it("calendar due reminder confirmed once, deduped, impossible date refused", async () => {
    seed();
    let created = 0; const calEvents = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created++; const e = { id: "e1", ...params }; calEvents.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = calEvents.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const bad = await call("register-calendar", ctxT, { title: "Set text essay due", date: "2026-02-30" });
    assert.equal(bad.ok, false);
    const first = await call("register-calendar", ctxT, { title: "Set text essay due — Register English TEST", date: "2026-12-20" });
    assert.equal(first.ok, true);
    assert.equal(first.result.confirmed, true);
    const second = await call("register-calendar", ctxT, { title: "Set text essay due — Register English TEST", date: "2026-12-20" });
    assert.equal(second.result.deduped, true);
    assert.equal(created, 1);
  });
});

describe("education figma-refine standing guards (13/50)", () => {
  it("strict/atomic: feedback/title/text non-string and over-long refuse", () => {
    const { courseId, assignmentId, submissionId } = seed();
    assert.equal(call("register-return", ctxT, { submissionId, score: 17, feedback: { x: 1 } }).ok, false);
    assert.equal(call("register-return", ctxT, { submissionId, score: 17, feedback: "x".repeat(2001) }).ok, false);
    assert.equal(call("register-return", ctxT, { submissionId, score: 17, feedback: "ok", rubricScores: "Claim" }).ok, false);
    assert.equal(call("register-return", ctxT, { submissionId, score: 17, feedback: "ok",
      rubricScores: [{ criterion: "Claim", score: 7 }, { criterion: "Claim", score: 7 }] }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: ["x"] }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "Quiz", dueAt: "2026-02-30" }).ok, false);
    assert.equal(call("assignments-submit", ctxB, { assignmentId, text: { x: 1 } }).ok, false);
    const board = call("register-board", ctxT, { today: "2026-12-24" }).result;
    assert.equal(board.aggregate.returned, 0);
  });
  it("attendance marks must be a record of known statuses", () => {
    const { courseId } = seed();
    assert.equal(call("register-attendance", ctxT, { courseId, date: "2026-12-24", marks: ["present"] }).ok, false);
    assert.equal(call("register-attendance", ctxT, { courseId, date: "2026-12-24", marks: null }).ok, false);
  });
  it("calendar heal + unverifiable; generic export own courses, no learner ids/text", async () => {
    seed();
    let events = []; let seq = 0; let searchFails = false;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { if (searchFails) throw new Error("down"); const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const c1 = await call("register-calendar", ctxT, { title: "Essay due", date: "2027-01-15" });
    assert.equal(c1.result.confirmed, true); assert.equal(events.length, 1);
    searchFails = true;
    const c2 = await call("register-calendar", ctxT, { title: "Essay due", date: "2027-01-15" });
    assert.equal(c2.result.confirmed, false); assert.equal(events.length, 1);
    searchFails = false; events = [];
    const c3 = await call("register-calendar", ctxT, { title: "Essay due", date: "2027-01-15" });
    assert.equal(c3.result.confirmed, true); assert.equal(c3.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("education"), true);
    const exp = await collectLensExport({ domain: "education", ctx: ctxT, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "education-course").length, 1);
    assert.equal(rows.filter((r) => r.type === "education-assignment").length, 1);
    const blob = JSON.stringify(rows);
    assert.equal(blob.includes(ana), false);
    assert.equal(blob.includes("Ana essay TEST"), false);
  });
});

describe("education audit 11-14 pass2 legacy guards", () => {
  it("return score/rubric strict: bool/hex/string refused, no grade mutation", () => {
    const { assignmentId, submissionId } = seed();
    for (const score of [true, "0x10", "16", { x: 1 }]) {
      assert.equal(call("register-return", ctxT, { submissionId, score, feedback: "Words" }).ok, false, String(score));
    }
    assert.equal(call("register-return", ctxT, { submissionId, score: 16, feedback: "Words",
      rubricScores: [{ criterion: "Claim", score: true }] }).ok, false);
    assert.equal(call("register-return", ctxT, { submissionId, score: 16, feedback: "Words",
      rubricScores: [{ criterion: { x: 1 }, score: 5 }] }).ok, false);
    assert.equal(call("register-return", ctxT, { submissionId, score: 16, feedback: "Words",
      rubricScores: [{ criterion: "Claim", score: 5 }, { criterion: "Claim", score: 6 }] }).ok, false);
    assert.equal(call("register-return", ctxT, { submissionId, score: 16, feedback: { x: 1 } }).ok, false);
    const board = call("register-board", ctxT, { today: "2026-12-24" }).result;
    const flow = board.teaching[0].assignments.find((a) => a.id === assignmentId).flow;
    assert.equal(flow.marking, 1, "still handed in, no grade stamped by refused returns");
    assert.equal(flow.returned, 0);
    const good = call("register-return", ctxT, { submissionId, score: 16, feedback: "Words",
      rubricScores: [{ criterion: "Claim", score: 7 }] });
    assert.equal(good.ok, true, good.error);
  });
  it("courses/assignments strict: object title, bogus enums, bool/hex numbers, rubric rows", () => {
    const { courseId } = seed();
    assert.equal(call("courses-create", ctxT, { title: { x: 1 }, status: "published" }).ok, false);
    assert.equal(call("courses-create", ctxT, { title: "X", level: "bogus" }).ok, false);
    assert.equal(call("courses-create", ctxT, { title: "X", kind: "bogus" }).ok, false);
    assert.equal(call("courses-create", ctxT, { title: "X", status: "bogus" }).ok, false);
    assert.equal(call("courses-create", ctxT, { title: "X", durationHours: true }).ok, false);
    assert.equal(call("courses-create", ctxT, { title: "X", instructor: { x: 1 } }).ok, false);
    assert.equal(call("courses-update", ctxT, { id: courseId, title: { x: 1 } }).ok, false);
    assert.equal(call("courses-update", ctxT, { id: courseId, status: "bogus" }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "A", maxPoints: true }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "A", maxPoints: "0x10" }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "A", peerReviewCount: true }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "A", maxPoints: 10,
      rubric: [{ criterion: { x: 1 }, max: 5 }] }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "A", maxPoints: 10,
      rubric: [{ criterion: "Claim", max: true }] }).ok, false);
    assert.equal(call("assignments-create", ctxT, { courseId, title: "A", maxPoints: 10,
      rubric: [{ criterion: "Claim", max: 5 }, { criterion: "Claim", max: 5 }] }).ok, false);
  });
  it("cohorts strict: object title/instructor, impossible scheduledAt, ghost course, bool numbers", () => {
    const { courseId } = seed();
    assert.equal(call("cohorts-create", ctxT, { title: { x: 1 }, instructor: "T", courseId }).ok, false);
    assert.equal(call("cohorts-create", ctxT, { title: "C", instructor: { x: 1 }, courseId }).ok, false);
    assert.equal(call("cohorts-create", ctxT, { title: "C", instructor: "T", courseId, scheduledAt: "2026-02-30" }).ok, false);
    assert.equal(call("cohorts-create", ctxT, { title: "C", instructor: "T", courseId: "ghost-course" }).ok, false);
    assert.equal(call("cohorts-create", ctxT, { title: "C", instructor: "T", courseId, capacity: true }).ok, false);
    assert.equal(call("cohorts-create", ctxT, { title: "C", instructor: "T", courseId, durationMin: "0x3c" }).ok, false);
    const good = call("cohorts-create", ctxT, { title: "C", instructor: "T", courseId, scheduledAt: "2027-01-10" });
    assert.equal(good.ok, true, good.error);
  });
  it("resubmit semantics named: identical dedupes, changed after return re-hands-in", () => {
    const { assignmentId, submissionId } = seed();
    const same = call("assignments-submit", ctxA, { assignmentId, text: "Ana essay TEST" });
    assert.equal(same.ok, true, same.error);
    assert.equal(same.result.submission.id, submissionId);
    assert.equal(same.result.deduped, true);
    assert.match(same.result.note, /identical/i);
    assert.equal(call("register-return", ctxT, { submissionId, score: 15, feedback: "Words" }).ok, true);
    const sameAfter = call("assignments-submit", ctxA, { assignmentId, text: "Ana essay TEST" });
    assert.equal(sameAfter.result.submission.id, submissionId);
    assert.equal(sameAfter.result.deduped, true);
    const changed = call("assignments-submit", ctxA, { assignmentId, text: "Ana essay TEST v2" });
    assert.equal(changed.ok, true, changed.error);
    assert.notEqual(changed.result.submission.id, submissionId);
    const board = call("register-board", ctxT, { today: "2026-12-24" }).result;
    const asgn = board.teaching[0].assignments.find((a) => a.id === assignmentId);
    assert.equal(asgn.flow.marking, 1);
  });
  it("peer-review score strict; calendar 99:99 refused, valid time used", async () => {
    const { assignmentId, submissionId } = seed();
    assert.equal(call("assignments-peer-review", ctxB, { submissionId, score: true, feedback: "Nice" }).ok, false);
    assert.equal(call("assignments-peer-review", ctxB, { submissionId, score: "0x10", feedback: "Nice" }).ok, false);
    assert.equal(call("assignments-peer-review", ctxB, { submissionId, score: 25, feedback: "Nice" }).ok, false);
    assert.equal(call("assignments-peer-review", ctxB, { submissionId, score: 10, feedback: { x: 1 } }).ok, false);
    const good = call("assignments-peer-review", ctxB, { submissionId, score: 10, feedback: "Nice" });
    assert.equal(good.ok, true, good.error);
    let created = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created.push(params); return { ok: true, result: { event: { id: "e9", ...params } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    assert.equal((await call("register-calendar", ctxT, { title: "Marking", date: "2027-01-15", time: "99:99" })).ok, false);
    assert.equal(created.length, 0);
    const cal = await call("register-calendar", ctxT, { title: "Marking", date: "2027-01-15", time: "18:30" });
    assert.equal(cal.result.confirmed, true);
    assert.match(created[0].start, /T18:30/);
  });
});
