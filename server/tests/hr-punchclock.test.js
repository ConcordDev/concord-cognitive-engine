// HR (The Punch Clock) — pins for dossier steps 2, 3, 4, 7, 8, 9, 10:
//   pay from approved clock hours (hourly, weekly overtime, prorated salary), preview-then-confirm,
//   void, I-9 keeps the last 4 only, honest time clock refusals, breaks, missed punch,
//   time-off proration, no invented wage figure.

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerHRActions from "../domains/hr.js";
import { addBusinessDays, shiftHours, hourlyPay, salaryFraction, proratedAccrual, last4, weekStart } from "../lib/hr-pay.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`hr.${name}`);
  if (!fn) throw new Error(`hr.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
const A = { actor: { userId: "user_a" }, userId: "user_a" };
const B = { actor: { userId: "user_b" }, userId: "user_b" };

before(() => { registerHRActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
afterEach(() => { delete globalThis._concordSTATE; });

const hourly = (name, rate, over = {}) => call("employee-add", A, { name, payType: "hourly", hourlyRate: rate, hireDate: "2026-01-05", ...over }).result.employee;
const shift = (emp, day, from, to, over = {}) => call("timeclock-correct", A, { employeeId: emp.id, clockIn: `${day}T${from}:00Z`, clockOut: `${day}T${to}:00Z`, reason: "test shift", ...over });
const approveAll = (emp) => call("timeclock-approve", A, { employeeId: emp.id, from: "2000-01-01", to: "2999-12-31" });
const PAY = { payDate: "2026-12-19", frequency: "biweekly" }; // period 2026-12-05 .. 2026-12-18

describe("hr-pay helpers", () => {
  it("business days skip weekends", () => {
    assert.equal(addBusinessDays("2026-12-17", 3), "2026-12-22"); // Thu + 3 business days = next Tue
    assert.equal(addBusinessDays("2026-12-18", 3), "2026-12-23"); // Fri
  });
  it("a one-minute shift is 0.02 h, and breaks come off", () => {
    assert.equal(shiftHours({ clockIn: "2026-12-07T09:00:00Z", clockOut: "2026-12-07T09:01:00Z" }), 0.02);
    assert.equal(shiftHours({ clockIn: "2026-12-07T09:00:00Z", clockOut: "2026-12-07T17:00:00Z", breakMinutes: 30 }), 7.5);
    assert.equal(shiftHours({ clockIn: "2026-12-07T09:00:00Z", clockOut: null }), 0);
  });
  it("weekStart is Monday", () => {
    assert.equal(weekStart("2026-12-13"), "2026-12-07"); // Sunday
    assert.equal(weekStart("2026-12-07"), "2026-12-07");
  });
  it("salary fraction prorates a mid-period start", () => {
    assert.equal(salaryFraction({ hireDate: "2026-12-12", start: "2026-12-05", end: "2026-12-18" }), 7 / 14);
    assert.equal(salaryFraction({ hireDate: "2025-01-01", start: "2026-12-05", end: "2026-12-18" }), 1);
  });
  it("proratedAccrual: hired Dec 17 gets half a day of a 15-day year; last year's hire gets all", () => {
    assert.equal(proratedAccrual(15, "2026-12-17", 2026), 0.5);
    assert.equal(proratedAccrual(15, "2025-03-01", 2026), 15);
  });
  it("last4 keeps only the end", () => {
    assert.equal(last4("TEST000000"), "0000");
    assert.equal(last4("ab"), "ab");
  });
  it("hourlyPay: overtime is per Monday-Sunday week", () => {
    const e = (day, h) => ({ clockIn: `${day}T08:00:00Z`, clockOut: `${day}T${String(8 + h).padStart(2, "0")}:00:00Z`, approved: true });
    // week 1: 5 x 9 = 45 (5 OT); week 2: 4 x 9 = 36 (no OT)
    const entries = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"].map((d) => e(d, 9));
    const r = hourlyPay({ entries, rate: 20, start: "2026-12-05", end: "2026-12-18" });
    assert.equal(r.overtimeHours, 5);
    assert.equal(r.regularHours, 76);
    assert.equal(r.gross, 76 * 20 + 5 * 30);
  });
});

describe("hr pay from the clock", () => {
  it("45 approved hours at $20 in one week pays $950.00 gross", () => {
    const e = hourly("Dev", 20);
    for (const d of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) assert.equal(shift(e, d, "08:00", "17:00").ok, true);
    approveAll(e);
    const r = call("payroll-preview", A, PAY);
    assert.equal(r.ok, true);
    const stub = r.result.run.stubs.find((x) => x.employeeId === e.id);
    assert.equal(stub.grossPay, 950);
    assert.equal(stub.regularHours, 40);
    assert.equal(stub.overtimeHours, 5);
  });

  it("an hourly worker with 0 hours gets $0 and is flagged 'no hours'", () => {
    const e = hourly("Idle", 20);
    const stub = call("payroll-preview", A, PAY).result.run.stubs.find((x) => x.employeeId === e.id);
    assert.equal(stub.grossPay, 0);
    assert.equal(stub.netPay, 0);
    assert.equal(stub.noHours, true);
  });

  it("unapproved shifts are not paid and are reported", () => {
    const e = hourly("Pending", 20);
    shift(e, "2026-12-07", "08:00", "16:00");
    const stub = call("payroll-preview", A, PAY).result.run.stubs.find((x) => x.employeeId === e.id);
    assert.equal(stub.grossPay, 0);
    assert.equal(stub.pendingShifts, 1);
    assert.equal(stub.pendingHours, 8);
  });

  it("a salaried hire who started mid-period is prorated", () => {
    call("employee-add", A, { name: "Sal", salary: 52000, hireDate: "2026-12-12" });
    const stub = call("payroll-preview", A, PAY).result.run.stubs[0];
    assert.equal(stub.grossPay, 1000); // 52000/26 = 2000 x 7/14
    assert.equal(stub.proratedFraction, 0.5);
  });

  it("federal withholding regression: $1,600 biweekly single = $108.15", () => {
    call("employee-add", A, { name: "Fed", salary: 41600, hireDate: "2020-01-01" });
    const stub = call("payroll-preview", A, PAY).result.run.stubs[0];
    assert.equal(stub.grossPay, 1600);
    assert.equal(stub.federalTax, 108.15);
    assert.equal(stub.socialSecurity, 99.2);
    assert.equal(stub.medicare, 23.2);
    assert.equal(stub.netPay, 1369.45);
  });

  it("preview saves nothing; run needs confirm; void drops it from the year-to-date", () => {
    call("employee-add", A, { name: "Sal", salary: 52000, hireDate: "2020-01-01" });
    assert.equal(call("payroll-preview", A, PAY).result.saved, false);
    assert.equal(call("payroll-list", A).result.count, 0);
    const refused = call("payroll-run", A, PAY);
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "confirm_required");
    assert.ok(refused.preview);
    assert.equal(call("payroll-list", A).result.count, 0);
    const saved = call("payroll-run", A, { ...PAY, confirm: true });
    assert.equal(saved.ok, true);
    assert.equal(saved.result.run.status, "calculated");
    assert.equal(saved.result.run.periodStart, "2026-12-05");
    assert.ok(call("payroll-list", A).result.ytdNet > 0);
    assert.equal(call("payroll-void", A, { runId: saved.result.run.id, reason: "wrong dates" }).ok, true);
    assert.equal(call("payroll-list", A).result.ytdNet, 0);
    assert.equal(call("payroll-void", A, { runId: saved.result.run.id }).error, "already_voided");
  });

  it("pay run CSV has one row per person and the period", () => {
    call("employee-add", A, { name: "Sal", salary: 52000, hireDate: "2020-01-01" });
    const run = call("payroll-run", A, { ...PAY, confirm: true }).result.run;
    const csv = call("payroll-export", A, { runId: run.id }).result.csv;
    assert.equal(csv.split("\n").length, 2);
    assert.ok(csv.includes("2026-12-05"));
    assert.ok(csv.includes("Net (calculated)"));
  });

  it("another workspace sees none of it", () => {
    call("employee-add", A, { name: "Sal", salary: 52000, hireDate: "2020-01-01" });
    call("payroll-run", A, { ...PAY, confirm: true });
    assert.equal(call("payroll-list", B).result.count, 0);
    assert.equal(call("timeclock-list", B).result.entries.length, 0);
  });
});

describe("hr clock", () => {
  it("a second punch is refused once, in words, with the time", () => {
    const e = hourly("Dev", 20);
    assert.equal(call("clock-in", A, { employeeId: e.id }).ok, true);
    const r = call("clock-in", A, { employeeId: e.id });
    assert.equal(r.ok, false);
    assert.equal(r.code, "already_clocked_in");
    assert.match(r.message, /Dev has been clocked in since .*Clock out first/);
  });

  it("breaks come off the hours; ending the shift ends an open break", () => {
    const e = hourly("Dev", 20);
    const inn = call("clock-in", A, { employeeId: e.id }).result.entry;
    assert.equal(call("break-start", A, { employeeId: e.id }).ok, true);
    assert.equal(call("break-start", A, { employeeId: e.id }).error, "already_on_break");
    assert.equal(call("break-end", A, { employeeId: e.id }).ok, true);
    assert.equal(call("break-end", A, { employeeId: e.id }).error, "not_on_break");
    const out = call("clock-out", A, { employeeId: e.id });
    assert.equal(out.ok, true);
    assert.equal(out.result.entry.id, inn.id);
  });

  it("a missed punch needs a reason and a sane shift, and stays unpaid until approved", () => {
    const e = hourly("Dev", 20);
    assert.equal(call("timeclock-correct", A, { employeeId: e.id, clockIn: "2026-12-07T09:00:00Z", clockOut: "2026-12-07T17:00:00Z" }).error, "reason_required");
    assert.equal(shift(e, "2026-12-07", "17:00", "09:00").ok, false);
    const ok = shift(e, "2026-12-07", "09:00", "17:00", { breakMinutes: 30 });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.entry.hours, 7.5);
    assert.equal(ok.result.entry.approved, false);
    assert.equal(call("timeclock-list", A).result.pendingApproval, 1);
  });

  it("weekly timesheet totals per day and overtime; CSV export has a row per shift", () => {
    const e = hourly("Dev", 20);
    for (const d of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) shift(e, d, "08:00", "17:00");
    const t = call("timesheet-week", A, { date: "2026-12-09" }).result;
    assert.equal(t.weekStart, "2026-12-07");
    assert.deepEqual(t.rows[0].perDay.slice(0, 5), [9, 9, 9, 9, 9]);
    assert.equal(t.rows[0].overtime, 5);
    assert.equal(call("timeclock-export", A).result.csv.split("\n").length, 6);
  });

  it("time zone must be a real zone and moves a late-night shift to the right local day", () => {
    assert.equal(call("hr-settings-set", A, { timeZone: "Not/AZone" }).ok, false);
    assert.equal(call("hr-settings-set", A, { timeZone: "America/New_York" }).ok, true);
    const e = hourly("Dev", 20);
    shift(e, "2026-12-08", "02:00", "04:00"); // 21:00-23:00 on Dec 7 in New York
    assert.equal(call("timesheet-week", A, { date: "2026-12-07" }).result.rows[0].perDay[0], 2);
  });
});

describe("hr people, I-9, time off, wage honesty", () => {
  it("hire form: hourly needs a rate, bad start date and phone are refused", () => {
    assert.equal(call("employee-add", A, { name: "X", payType: "hourly" }).field, "hourlyRate");
    assert.equal(call("employee-add", A, { name: "X", hireDate: "2026-02-31" }).field, "hireDate");
    assert.equal(call("employee-add", A, { name: "X", phone: "12" }).field, "phone");
    const ok = call("employee-add", A, { name: "X", payType: "hourly", hourlyRate: 18.5, phone: "614-555-0101", email: "x@example.com" });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.employee.hourlyRate, 18.5);
  });

  it("I-9 stores the last 4 only, refuses a full number, and shows a due date", () => {
    const e = call("employee-add", A, { name: "Dev", hireDate: "2026-12-17", salary: 1 }).result.employee;
    const tooLong = call("i9-add", A, { employeeId: e.id, documentType: "us_passport", documentLast4: "TEST000000" });
    assert.equal(tooLong.ok, false);
    assert.equal(tooLong.field, "documentLast4");
    const r = call("i9-add", A, { employeeId: e.id, documentType: "us_passport", documentLast4: "0000" });
    assert.equal(r.ok, true);
    assert.equal(r.result.record.documentLast4, "0000");
    assert.equal(r.result.record.section2DueDate, "2026-12-22");
    assert.equal("documentIdentifier" in r.result.record, false);
  });

  it("legacy full document numbers are cut to the last 4 on read, and again is a no-op", () => {
    const e = call("employee-add", A, { name: "Dev", hireDate: "2026-12-14", salary: 1 }).result.employee;
    const state = globalThis._concordSTATE.hrLens;
    state.i9Records.set("user_a", [{ id: "i9_old", employeeId: e.id, documentType: "us_passport", documentIdentifier: "TEST000000", status: "pending", createdAt: "2026-12-01T00:00:00Z" }]);
    const first = call("i9-list", A).result.records[0];
    assert.equal(first.documentLast4, "0000");
    assert.equal("documentIdentifier" in first, false);
    assert.equal(JSON.stringify(state.i9Records.get("user_a")).includes("TEST000000"), false);
    const again = call("i9-list", A).result.records[0];
    assert.equal(again.documentLast4, "0000");
    assert.equal(again.section2DueDate, "2026-12-17");
  });

  it("a hire on Dec 17 gets a prorated balance, and approval shows in the next read", () => {
    const e = call("employee-add", A, { name: "New", hireDate: "2026-12-17", salary: 1 }).result.employee;
    const year = new Date().getFullYear();
    const bal = call("timeoff-balance", A, { employeeId: e.id }).result.balances.find((b) => b.kind === "vacation");
    // the current year decides the proration; a hire in a past year gets the full 15
    assert.equal(bal.accrued, year === 2026 ? 0.5 : 15);
    const old = call("employee-add", A, { name: "Old", hireDate: "2020-01-01", salary: 1 }).result.employee;
    const req = call("timeoff-request", A, { employeeId: old.id, kind: "vacation", days: 2, startDate: `${year}-03-02`, endDate: `${year}-03-03` }).result.request;
    call("timeoff-approve", A, { id: req.id });
    assert.equal(call("timeoff-balance", A, { employeeId: old.id }).result.balances.find((b) => b.kind === "vacation").remaining, 13);
  });

  it("no wage figure is ever invented", () => {
    const r = call("compensationBenchmark", A, {}, undefined);
    assert.equal(r.ok, false);
    const fn = ACTIONS.get("hr.compensationBenchmark");
    const x = fn(A, { data: { role: "Line cook", location: "Columbus, OH" } }, {});
    assert.equal(x.result.available, false);
    assert.equal(JSON.stringify(x.result).includes("110"), false);
  });
});

describe("hr onboarding template, documents, hiring board", () => {
  it("template adds the standard list with due dates from the start date, twice is a no-op", () => {
    const e = call("employee-add", A, { name: "New", hireDate: "2026-12-14", salary: 1 }).result.employee;
    const r = call("onboarding-template-apply", A, { employeeId: e.id });
    assert.equal(r.result.added, 10);
    const i9 = r.result.tasks.find((t) => /Section 2/.test(t.task));
    assert.equal(i9.dueDate, "2026-12-17"); // Mon + 3 business days
    assert.equal(call("onboarding-template-apply", A, { employeeId: e.id }).result.added, 0);
  });

  it("offboarding closes open tasks", () => {
    const e = call("employee-add", A, { name: "Gone", hireDate: "2026-12-14", salary: 1 }).result.employee;
    call("onboarding-template-apply", A, { employeeId: e.id });
    call("employee-offboard", A, { id: e.id });
    assert.equal(call("onboarding-list", A, { employeeId: e.id }).result.done, 10);
  });

  it("a PDF attaches, lists without its bytes, and comes back; a wrong type or huge file is refused", () => {
    const e = call("employee-add", A, { name: "Doc", hireDate: "2026-12-14", salary: 1 }).result.employee;
    const b64 = Buffer.from("%PDF-1.4 test").toString("base64");
    const add = call("hr-document-add", A, { employeeId: e.id, title: "Offer letter", contentBase64: b64, mime: "application/pdf", fileName: "offer.pdf" });
    assert.equal(add.ok, true);
    assert.equal(add.result.document.file.name, "offer.pdf");
    assert.equal("contentBase64" in add.result.document.file, false);
    assert.equal(call("hr-document-get", A, { id: add.result.document.id }).result.contentBase64, b64);
    assert.equal(call("hr-document-add", A, { employeeId: e.id, title: "x", contentBase64: b64, mime: "text/html" }).field, "mime");
    assert.equal(call("hr-document-add", A, { employeeId: e.id, title: "x", contentBase64: "A".repeat(1_500_000), mime: "application/pdf" }).error, "too_large");
  });

  it("Hired hands back a pre-filled form; hiring creates one employee, once, and fills the job", () => {
    const job = call("job-post", A, { title: "Line cook", department: "Kitchen", openings: 1 }).result.job;
    const ap = call("applicant-add", A, { jobId: job.id, name: "Rosa Diaz", email: "rosa@example.com" }).result.applicant;
    assert.equal(call("applicant-hire", A, { id: ap.id }).error, "not_hired");
    const adv = call("applicant-advance", A, { id: ap.id, stage: "hired" });
    assert.equal(adv.result.prefill.title, "Line cook");
    assert.equal(call("employee-list", A).result.employees?.length ?? 0, 0);
    const hire = call("applicant-hire", A, { id: ap.id, payType: "hourly", hourlyRate: 19, hireDate: "2026-12-21" });
    assert.equal(hire.ok, true);
    assert.equal(hire.result.employee.name, "Rosa Diaz");
    assert.equal(hire.result.job.status, "filled");
    assert.equal(call("applicant-hire", A, { id: ap.id }).error, "already_hired");
    assert.equal(call("job-list", A).result.jobs[0].filled, 1);
  });

  it("applicant notes and interview date save, and a fake date is refused", () => {
    const job = call("job-post", A, { title: "Dish" }).result.job;
    const ap = call("applicant-add", A, { jobId: job.id, name: "Sam" }).result.applicant;
    assert.equal(call("applicant-update", A, { id: ap.id, notes: "good phone screen", interviewDate: "2026-12-22" }).result.applicant.interviewDate, "2026-12-22");
    assert.equal(call("applicant-update", A, { id: ap.id, interviewDate: "2026-13-40" }).field, "interviewDate");
  });
});

describe("hr worker accounts (dossier step 12)", () => {
  const W1 = { actor: { userId: "worker_1" }, userId: "worker_1" };
  const W2 = { actor: { userId: "worker_2" }, userId: "worker_2" };
  const link = (emp, ctx) => {
    const inv = call("worker-invite-create", A, { employeeId: emp.id });
    assert.equal(inv.ok, true);
    return call("worker-claim-invite", ctx, { token: inv.result.token });
  };

  it("a worker claims an invite as themselves, punches in and out, and the owner sees it", () => {
    const dev = hourly("Dev", 18);
    assert.equal(link(dev, W1).ok, true);
    assert.equal(call("me-summary", W1).result.profile.name, "Dev");
    assert.equal(call("me-clock-in", W1).ok, true);
    const again = call("me-clock-in", W1);
    assert.equal(again.ok, false);
    assert.match(again.message, /Dev has been clocked in since/);
    assert.equal(call("me-summary", W1).result.clock.open.onBreak, false);
    assert.equal(call("me-break-start", W1).ok, true);
    assert.equal(call("me-summary", W1).result.clock.open.onBreak, true);
    assert.equal(call("me-break-end", W1).ok, true);
    assert.equal(call("me-clock-out", W1).ok, true);
    assert.equal(call("timeclock-list", A).result.entries.length, 1);
  });

  it("worker A cannot read or touch worker B's or the owner's data", () => {
    const dev = hourly("Dev", 18);
    const sam = hourly("Sam", 18);
    link(dev, W1); link(sam, W2);
    call("me-clock-in", W2);
    call("me-timeoff-request", W2, { kind: "vacation", days: 1, startDate: "2027-01-04" });
    const mine = call("me-summary", W1).result;
    assert.equal(mine.profile.name, "Dev");
    assert.equal(mine.clock.open, null);
    assert.equal(mine.requests.length, 0);
    // an employeeId in the request is ignored: the worker is always their own employee
    assert.equal(call("me-clock-out", W1, { employeeId: sam.id }).ok, false);
    assert.equal(call("me-timeoff-request", W1, { employeeId: sam.id, kind: "sick", days: 1 }).result.request.employeeId, dev.id);
    // owner-only actions are not reachable as a worker
    assert.equal(call("payroll-list", W1).result.count, 0);
    assert.equal(call("employee-list", W1).result.employees?.length ?? 0, 0);
  });

  it("an unlinked account, the owner, and an anonymous caller get nothing", () => {
    const dev = hourly("Dev", 18);
    assert.equal(call("me-summary", W1).error, "not_linked");
    assert.equal(call("me-summary", A).error, "not_linked");
    const inv = call("worker-invite-create", A, { employeeId: dev.id });
    assert.equal(call("worker-claim-invite", A, { token: inv.result.token }).error, "owner_cannot_claim");
    assert.equal(call("worker-claim-invite", { actor: { userId: "anon" }, userId: "anon" }, { token: inv.result.token }).ok, false);
  });

  it("an invite works once, expires, and can be revoked; a stranger's guess fails", () => {
    const dev = hourly("Dev", 18);
    const inv = call("worker-invite-create", A, { employeeId: dev.id });
    assert.equal(call("worker-claim-invite", W1, { token: "nope" }).error, "invite_invalid");
    assert.equal(call("worker-claim-invite", W1, { token: inv.result.token }).ok, true);
    assert.equal(call("worker-claim-invite", W2, { token: inv.result.token }).error, "invite_used");
    const dev2 = hourly("Dev2", 18);
    const inv2 = call("worker-invite-create", A, { employeeId: dev2.id });
    globalThis._concordSTATE.hrLens.workerInvites.get(inv2.result.token).expiresAt = "2000-01-01T00:00:00.000Z";
    assert.equal(call("worker-claim-invite", W2, { token: inv2.result.token }).error, "invite_expired");
    call("worker-access-revoke", A, { employeeId: dev.id });
    assert.equal(call("me-summary", W1).error, "not_linked");
    assert.equal(call("worker-access-list", A).result.people.find((p) => p.employeeId === dev.id).hasAccess, false);
  });

  it("a worker sees their own pay stub for a saved run and not a voided one", () => {
    const dev = hourly("Dev", 20);
    link(dev, W1);
    for (const d of ["2026-12-07", "2026-12-08"]) shift(dev, d, "08:00", "16:00");
    approveAll(dev);
    const run = call("payroll-run", A, { ...PAY, confirm: true }).result.run;
    const sum = call("me-summary", W1).result;
    assert.equal(sum.stubs.length, 1);
    assert.equal(sum.stubs[0].net, run.stubs[0].netPay);
    assert.equal(call("me-stub", W1, { runId: run.id }).result.stub.grossPay, 320);
    call("payroll-void", A, { runId: run.id });
    assert.equal(call("me-summary", W1).result.stubs.length, 0);
  });
});

describe("hr pay stub PDF", () => {
  it("builds a real PDF for the owner and for that worker only", async () => {
    const dev = hourly("Dev", 20);
    shift(dev, "2026-12-07", "08:00", "16:00"); approveAll(dev);
    const run = call("payroll-run", A, { ...PAY, confirm: true }).result.run;
    const pdf = await call("payroll-stub-pdf", A, { runId: run.id, employeeId: dev.id });
    assert.equal(pdf.ok, true);
    assert.equal(Buffer.from(pdf.result.base64, "base64").subarray(0, 5).toString(), "%PDF-");
    const W = { actor: { userId: "w_pdf" }, userId: "w_pdf" };
    const inv = call("worker-invite-create", A, { employeeId: dev.id });
    call("worker-claim-invite", W, { token: inv.result.token });
    const mine = await call("me-stub-pdf", W, { runId: run.id, employeeId: "someone_else" });
    assert.equal(mine.ok, true);
    assert.equal(mine.result.fileName.includes("Dev"), true);
  });
});

describe("hr CSV export and import (dossier step 15)", () => {
  const CSV = [
    "Name,Title,Department,Pay type,Hourly rate,Salary,Start date,Email,Phone",
    "Rosa Diaz,Line cook,Kitchen,hourly,19.5,,2026-01-05,rosa@example.com,614-555-0101",
    '"Lee, Anna",Manager,Front,salary,,52000,2025-03-01,anna@example.com,',
    "Bad Row,Cook,Kitchen,hourly,,,2026-01-05,,",
  ].join("\n");

  it("preview shows what will happen and saves nothing; commit adds the good rows", () => {
    const prev = call("employee-import", A, { csv: CSV, commit: false }).result;
    assert.deepEqual(prev.rows.map((r) => r.ok), [true, true, false]);
    assert.match(prev.rows[2].error, /hourly rate/);
    assert.equal(call("employee-list", A).result.employees?.length ?? 0, 0);
    const done = call("employee-import", A, { csv: CSV, commit: true }).result;
    assert.equal(done.added, 2);
    assert.equal(call("employee-list", A).result.employees.length, 2);
  });

  it("export then import into a fresh workspace gives the same people; importing twice adds nobody", () => {
    call("employee-import", A, { csv: CSV, commit: true });
    const out = call("employee-export", A).result;
    assert.equal(out.count, 2);
    const again = call("employee-import", A, { csv: out.csv, commit: true }).result;
    assert.equal(again.added, 0);
    call("employee-import", B, { csv: out.csv, commit: true });
    const a = call("employee-list", A).result.employees.map((e) => [e.name, e.payType, e.hourlyRate, e.salary, e.hireDate].join("|")).sort();
    const b = call("employee-list", B).result.employees.map((e) => [e.name, e.payType, e.hourlyRate, e.salary, e.hireDate].join("|")).sort();
    assert.deepEqual(a, b);
    // accounts stay separate: B's import did not touch A's team
    assert.equal(call("employee-list", A).result.employees.length, 2);
  });

  it("a header with no Name column and an empty file are refused in words", () => {
    assert.equal(call("employee-import", A, { csv: "Title\nCook" }).error, "missing_column");
    assert.equal(call("employee-import", A, { csv: "" }).error, "empty_csv");
  });

  it("time off exports as CSV", () => {
    const e = call("employee-add", A, { name: "Dev", hireDate: "2020-01-01", salary: 1 }).result.employee;
    call("timeoff-request", A, { employeeId: e.id, kind: "vacation", days: 2, startDate: "2027-02-01" });
    assert.equal(call("timeoff-export", A).result.csv.split("\n").length, 2);
  });
});
