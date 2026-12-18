// Contract tests for server/domains/consulting.js — STATE-backed
// invoicing, proposals, staffing, expenses, timer, retainers,
// profitability, and client-portal macros.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerConsultingActions from "../domains/consulting.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`consulting.${name}`);
  if (!fn) throw new Error(`consulting.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerConsultingActions(register); });

beforeEach(() => {
  // Fresh STATE per test so users don't leak across cases.
  globalThis._concordSTATE = {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

function makeEngagement() {
  const r = call("engagement-create", ctxA, { name: "Strategy Refresh", client: "Acme", rate: 200, budgetHours: 100 });
  assert.equal(r.ok, true);
  return r.result.engagement;
}

describe("consulting.invoice-* (invoicing from logged time)", () => {
  it("generates an invoice rolling up unbilled time entries", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 5, note: "Discovery" });
    call("time-log", ctxA, { engagementId: eng.id, hours: 3, note: "Workshop" });
    const r = call("invoice-create", ctxA, { engagementId: eng.id, taxRate: 0.1, dueInDays: 30 });
    assert.equal(r.ok, true);
    assert.equal(r.result.invoice.subtotal, 1600);
    assert.equal(r.result.invoice.tax, 160);
    assert.equal(r.result.invoice.total, 1760);
    assert.equal(r.result.invoice.status, "draft"); // changed on purpose: invoices start as drafts
    assert.equal(r.result.invoice.lineItems.length, 2);
  });

  it("rejects invoicing when there is no unbilled time", () => {
    const eng = makeEngagement();
    const r = call("invoice-create", ctxA, { engagementId: eng.id });
    assert.equal(r.ok, false);
  });

  it("does not double-bill time across two invoices", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 4 });
    call("invoice-create", ctxA, { engagementId: eng.id });
    const second = call("invoice-create", ctxA, { engagementId: eng.id });
    assert.equal(second.ok, false);
  });

  it("marks an invoice paid and reflects collected totals", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 2 });
    const inv = call("invoice-create", ctxA, { engagementId: eng.id }).result.invoice;
    assert.equal(call("invoice-mark-paid", ctxA, { id: inv.id }).error, "invoice_not_issued");
    assert.equal(call("invoice-issue", ctxA, { id: inv.id }).ok, true);
    const paid = call("invoice-mark-paid", ctxA, { id: inv.id });
    assert.equal(paid.ok, true);
    assert.equal(paid.result.invoice.status, "paid");
    const list = call("invoice-list", ctxA, {});
    assert.equal(list.result.collected, 400);
  });

  it("a draft can be deleted; an issued invoice is voided, never deleted, and its time is freed", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 1 });
    const d = call("invoice-create", ctxA, { engagementId: eng.id }).result.invoice;
    assert.equal(call("invoice-delete", ctxA, { id: d.id }).ok, true);
    const inv = call("invoice-create", ctxA, { engagementId: eng.id }).result.invoice;
    assert.equal(call("invoice-void", ctxA, { id: inv.id }).error, "invoice_not_voidable");
    call("invoice-issue", ctxA, { id: inv.id });
    assert.equal(call("invoice-list", ctxA, {}).result.outstanding, 200);
    assert.equal(call("invoice-delete", ctxA, { id: inv.id }).error, "invoice_not_draft");
    assert.equal(call("invoice-void", ctxA, { id: inv.id }).result.invoice.status, "void");
    assert.equal(call("invoice-list", ctxA, {}).result.outstanding, 0);
    assert.equal(call("invoice-create", ctxA, { engagementId: eng.id }).ok, true, "time is billable again after a void");
  });

  it("money is to the cent: 36 s at $85/h is $0.85 in the log, the list and the dashboard", () => {
    const eng = call("engagement-create", ctxA, { name: "Cents", client: "Acme", rate: 85 }).result.engagement;
    const e = call("time-log", ctxA, { engagementId: eng.id, hours: 0.01 });
    assert.equal(e.result.billed, 0.85);
    const row = call("engagement-list", ctxA, {}).result.engagements.find((x) => x.id === eng.id);
    assert.equal(row.billed, 0.85);
    assert.equal(row.unbilled, 0.85);
    assert.equal(row.invoiced, 0);
    assert.equal(call("consulting-dashboard", ctxA, {}).result.billed, 0.85);
  });

  it("deleting an engagement with time says how many entries go with it", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 1 });
    call("time-log", ctxA, { engagementId: eng.id, hours: 2 });
    const r = call("engagement-delete", ctxA, { id: eng.id });
    assert.equal(r.entries, 2);
    assert.match(r.message, /2 time entries/);
  });

  it("exports a printable invoice document", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 1 });
    const inv = call("invoice-create", ctxA, { engagementId: eng.id }).result.invoice;
    const exp = call("invoice-export", ctxA, { id: inv.id });
    assert.equal(exp.ok, true);
    assert.match(exp.result.document, /INVOICE INV-0001/);
  });

  it("deletes an invoice and releases its time entries", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 3 });
    const inv = call("invoice-create", ctxA, { engagementId: eng.id }).result.invoice;
    const del = call("invoice-delete", ctxA, { id: inv.id });
    assert.equal(del.ok, true);
    const reInv = call("invoice-create", ctxA, { engagementId: eng.id });
    assert.equal(reInv.ok, true);
  });
});

describe("consulting.proposal-* (builder + e-signature)", () => {
  it("returns reusable section templates", () => {
    const r = call("proposal-templates", ctxA, {});
    assert.equal(r.ok, true);
    assert.ok(r.result.sections.length >= 6);
  });

  it("creates a proposal, fills a section, and tracks completeness", () => {
    const created = call("proposal-create", ctxA, { title: "Acme Transformation", client: "Acme", value: 50000 });
    assert.equal(created.ok, true);
    const id = created.result.proposal.id;
    const key = created.result.proposal.sections[0].key;
    const upd = call("proposal-update-section", ctxA, { id, sectionKey: key, content: "Overview text" });
    assert.equal(upd.ok, true);
    const list = call("proposal-list", ctxA, {});
    assert.ok(list.result.proposals[0].completeness > 0);
  });

  it("the owner cannot sign; the client signs from their own link, which creates the engagement", () => {
    const id = call("proposal-create", ctxA, { title: "P", client: "Acme", value: 5000 }).result.proposal.id;
    // Changed on purpose (dossier step 9): proposal-sign by the owner is refused.
    assert.equal(call("proposal-sign", ctxA, { id, signerName: "Jane Client" }).error, "client_must_sign");
    const sent = call("proposal-send", ctxA, { id }).result.proposal;
    assert.equal(sent.status, "sent");
    assert.match(sent.signToken, /^[A-Za-z0-9_-]{32}$/);
    const anon = { actor: null };
    const view = call("proposal-view", anon, { token: sent.signToken });
    assert.equal(view.result.proposal.title, "P");
    assert.equal(view.result.proposal.signToken, undefined);
    assert.equal(call("proposal-client-sign", anon, { token: sent.signToken, signerName: "Jane Client" }).error, "consent_required");
    assert.equal(call("proposal-client-sign", anon, { token: sent.signToken, consent: true }).error, "name_required");
    const signed = call("proposal-client-sign", anon, { token: sent.signToken, signerName: "Jane Client", consent: true, ip: "203.0.113.9" });
    assert.equal(signed.ok, true);
    assert.equal(signed.result.proposal.status, "accepted");
    const mine = call("proposal-list", ctxA, {}).result.proposals[0];
    assert.equal(mine.signature.ip, "203.0.113.9");
    const engs = call("engagement-list", ctxA, {}).result.engagements;
    assert.equal(engs.length, 1);
    assert.equal(engs[0].id, mine.engagementId);
    assert.equal(call("proposal-client-sign", anon, { token: sent.signToken, signerName: "X", consent: true }).error, "already_signed");
  });

  it("an unknown or expired proposal link finds nothing", () => {
    const id = call("proposal-create", ctxA, { title: "P" }).result.proposal.id;
    const sent = call("proposal-send", ctxA, { id, expiresInDays: 1 }).result.proposal;
    assert.equal(call("proposal-view", { actor: null }, { token: "nope" }).error, "link_not_found");
    globalThis._concordSTATE.consultingLens.proposals.get("user_a")[0].signExpiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal(call("proposal-view", { actor: null }, { token: sent.signToken }).error, "link_expired");
  });

  it("deletes a proposal", () => {
    const id = call("proposal-create", ctxA, { title: "Throwaway" }).result.proposal.id;
    assert.equal(call("proposal-delete", ctxA, { id }).ok, true);
    assert.equal(call("proposal-list", ctxA, {}).result.count, 0);
  });
});

describe("consulting.engagement-update", () => {
  it("updates engagement status, rate, and budget hours", () => {
    const eng = makeEngagement();
    const r = call("engagement-update", ctxA, { id: eng.id, status: "on_hold", rate: 250, budgetHours: 120 });
    assert.equal(r.ok, true);
    assert.equal(r.result.engagement.status, "on_hold");
    assert.equal(r.result.engagement.rate, 250);
    assert.equal(r.result.engagement.budgetHours, 120);
  });
});

describe("consulting.staffing (resource planner)", () => {
  it("allocates consultants across engagements and flags overbooking", () => {
    const eng = makeEngagement();
    const con = call("consultant-create", ctxA, { name: "Sam", role: "Senior", weeklyCapacity: 40, costRate: 120 });
    assert.equal(con.ok, true);
    const a1 = call("allocation-create", ctxA, { consultantId: con.result.consultant.id, engagementId: eng.id, week: "2026-W21", hours: 50 });
    assert.equal(a1.ok, true);
    const plan = call("staffing-plan", ctxA, {});
    assert.equal(plan.ok, true);
    assert.equal(plan.result.rows[0].byWeek[0].overbooked, true);
    assert.equal(plan.result.allocations.length, 1);
    assert.equal(plan.result.allocations[0].consultantName, "Sam");
  });

  it("rejects allocation for an unknown consultant", () => {
    const eng = makeEngagement();
    const r = call("allocation-create", ctxA, { consultantId: "nope", engagementId: eng.id, week: "2026-W21", hours: 8 });
    assert.equal(r.ok, false);
  });

  it("deletes an allocation and a consultant (cascading allocations)", () => {
    const eng = makeEngagement();
    const con = call("consultant-create", ctxA, { name: "Lee" }).result.consultant;
    const alloc = call("allocation-create", ctxA, { consultantId: con.id, engagementId: eng.id, week: "2026-W22", hours: 10 }).result.allocation;
    assert.equal(call("allocation-delete", ctxA, { id: alloc.id }).ok, true);
    const con2 = call("consultant-create", ctxA, { name: "Pat" }).result.consultant;
    call("allocation-create", ctxA, { consultantId: con2.id, engagementId: eng.id, week: "2026-W23", hours: 5 });
    assert.equal(call("consultant-delete", ctxA, { id: con2.id }).ok, true);
    const plan = call("staffing-plan", ctxA, {});
    assert.equal(plan.result.allocations.length, 0);
  });
});

describe("consulting.expense-* (expense + reimbursables)", () => {
  it("creates an expense attached to an engagement", () => {
    const eng = makeEngagement();
    const r = call("expense-create", ctxA, { engagementId: eng.id, description: "Flights", amount: 450, reimbursable: true });
    assert.equal(r.ok, true);
    const list = call("expense-list", ctxA, {});
    assert.equal(list.result.total, 450);
    assert.equal(list.result.reimbursable, 450);
  });

  it("updates expense status to approved", () => {
    const eng = makeEngagement();
    const exp = call("expense-create", ctxA, { engagementId: eng.id, description: "Hotel", amount: 200 }).result.expense;
    const upd = call("expense-update", ctxA, { id: exp.id, status: "approved" });
    assert.equal(upd.ok, true);
    assert.equal(upd.result.expense.status, "approved");
  });

  it("deletes an expense", () => {
    const eng = makeEngagement();
    const exp = call("expense-create", ctxA, { engagementId: eng.id, description: "Meal", amount: 30 }).result.expense;
    assert.equal(call("expense-delete", ctxA, { id: exp.id }).ok, true);
    assert.equal(call("expense-list", ctxA, {}).result.count, 0);
  });
});

describe("consulting.timer-* (live start/stop timer)", () => {
  it("starts a timer, reports running status, and stops into a time entry", () => {
    const eng = makeEngagement();
    const start = call("timer-start", ctxA, { engagementId: eng.id, note: "Live work" });
    assert.equal(start.ok, true);
    const status = call("timer-status", ctxA, {});
    assert.equal(status.result.running, true);
    const stop = call("timer-stop", ctxA, {});
    assert.equal(stop.ok, true);
    assert.ok(stop.result.entry.hours > 0);
  });

  it("rejects starting two timers at once", () => {
    const eng = makeEngagement();
    call("timer-start", ctxA, { engagementId: eng.id });
    const r = call("timer-start", ctxA, { engagementId: eng.id });
    assert.equal(r.ok, false);
  });

  it("cancels a running timer without logging time", () => {
    const eng = makeEngagement();
    call("timer-start", ctxA, { engagementId: eng.id });
    const c = call("timer-cancel", ctxA, {});
    assert.equal(c.ok, true);
    assert.equal(call("timer-status", ctxA, {}).result.running, false);
  });
});

describe("consulting.retainer-* (recurring billing)", () => {
  it("creates a retainer and computes MRR", () => {
    const r = call("retainer-create", ctxA, { client: "Acme", monthlyAmount: 5000, cadence: "monthly", includedHours: 20 });
    assert.equal(r.ok, true);
    const list = call("retainer-list", ctxA, {});
    assert.equal(list.result.mrr, 5000);
  });

  it("bills a retainer period and computes overage hours", () => {
    const ret = call("retainer-create", ctxA, { client: "Acme", monthlyAmount: 4000, includedHours: 10 }).result.retainer;
    const billed = call("retainer-bill", ctxA, { id: ret.id, hoursUsed: 14 });
    assert.equal(billed.ok, true);
    assert.equal(billed.result.period.overageHours, 4);
  });

  it("pauses a retainer (excluded from MRR) and deletes it", () => {
    const ret = call("retainer-create", ctxA, { client: "Beta", monthlyAmount: 3000 }).result.retainer;
    const upd = call("retainer-update", ctxA, { id: ret.id, status: "paused" });
    assert.equal(upd.ok, true);
    assert.equal(upd.result.retainer.status, "paused");
    assert.equal(call("retainer-list", ctxA, {}).result.mrr, 0);
    assert.equal(call("retainer-delete", ctxA, { id: ret.id }).ok, true);
    assert.equal(call("retainer-list", ctxA, {}).result.count, 0);
  });
});

describe("consulting.profitability-report", () => {
  it("computes cost vs billed margin per engagement", () => {
    const eng = makeEngagement();
    call("time-log", ctxA, { engagementId: eng.id, hours: 10 });
    call("expense-create", ctxA, { engagementId: eng.id, description: "Travel", amount: 300 });
    const r = call("profitability-report", ctxA, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.rows.length, 1);
    assert.equal(r.result.rows[0].billed, 2000);
    assert.ok(r.result.rows[0].margin < 2000);
    assert.ok(typeof r.result.overallMarginPct === "number");
  });
});

describe("consulting.portal-* (client portal)", () => {
  it("share tokens are 192-bit random, unique, and can be revoked or set to expire", () => {
    const a = call("portal-share", ctxA, { title: "A", client: "Acme", expiresInDays: 7 }).result.share;
    const b = call("portal-share", ctxA, { title: "B", client: "Acme" }).result.share;
    assert.match(a.shareToken, /^[A-Za-z0-9_-]{32}$/);
    assert.notEqual(a.shareToken, b.shareToken);
    assert.ok(Date.parse(a.expiresAt) > Date.now());
    assert.equal(b.expiresAt, null);
    const r = call("portal-revoke", ctxA, { id: a.id });
    assert.equal(r.ok, true);
    assert.ok(r.result.share.revokedAt);
    assert.equal(call("portal-revoke", ctxA, { id: "nope" }).ok, false);
  });
  it("shares a deliverable and collects an external approval", () => {
    const eng = makeEngagement();
    const share = call("portal-share", ctxA, { title: "Phase 1 Report", engagementId: eng.id, client: "Acme", summary: "Findings" });
    assert.equal(share.ok, true);
    assert.equal(share.result.share.approvalStatus, "awaiting");
    // The client answers through their own token; the owner has no way to answer for them.
    const resp = call("portal-client-respond", { actor: null }, { token: share.result.share.shareToken, decision: "approved", name: "Jane" });
    assert.equal(resp.ok, true);
    assert.equal(resp.result.share.approvalStatus, "approved");
    const list = call("portal-list", ctxA, {});
    assert.equal(list.result.approved, 1);
  });

  it("rejects an invalid portal decision", () => {
    const share = call("portal-share", ctxA, { title: "Doc", client: "Acme" }).result.share;
    const r = call("portal-client-respond", { actor: null }, { token: share.shareToken, decision: "maybe", name: "Jane" });
    assert.equal(r.ok, false);
  });

  it("deletes a shared deliverable", () => {
    const share = call("portal-share", ctxA, { title: "Draft", client: "Acme" }).result.share;
    assert.equal(call("portal-delete", ctxA, { id: share.id }).ok, true);
    assert.equal(call("portal-list", ctxA, {}).result.count, 0);
  });
});
