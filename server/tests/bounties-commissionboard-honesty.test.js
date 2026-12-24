import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerBountiesActions from "../domains/bounties.js";
const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`bounties.${name}`);
  if (!fn) throw new Error(`bounties.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerBountiesActions(register); });
beforeEach(() => { globalThis._concordSTATE = {}; });
const poster = { actor: { userId: "poster_1" }, userId: "poster_1" };
const claimant = { actor: { userId: "claimant_1" }, userId: "claimant_1" };
const other = { actor: { userId: "other_1" }, userId: "other_1" };
function make(extra = {}) {
  const r = call("board-create", poster, { title: "Fix the login race", description: "A real race in the login path needs a fix.", category: "bug", difficulty: "advanced", ...extra });
  assert.equal(r.ok, true, r.error);
  return r.result.commission;
}
describe("commission board money-off honesty", () => {
  it("amount fields are stripped and never stored", () => {
    const c = make({ rewardCc: 500, amount: 10, payout: 5, stake: 2, milestones: [{ title: "M1", rewardCc: 100 }] });
    const raw = JSON.stringify(c);
    assert.doesNotMatch(raw, /rewardCc|"amount"|payout|stake/);
    assert.equal(c.rewardsOpen, false);
  });
  it("duplicate title warns before posting", () => {
    make();
    const r = call("board-create", poster, { title: "Fix the login race", description: "another long enough description" });
    assert.equal(r.ok, false); assert.equal(r.code, "duplicate_warning");
  });
  it("poster cannot claim or submit own; first claim wins, second is honest", () => {
    const c = make();
    assert.equal(call("board-claim", poster, { commissionId: c.id }).ok, false);
    assert.equal(call("board-claim", claimant, { commissionId: c.id }).ok, true);
    const second = call("board-claim", other, { commissionId: c.id });
    assert.equal(second.ok, false); assert.equal(second.code, "already_claimed");
    assert.equal(call("board-submit", poster, { commissionId: c.id, summary: "my own work here" }).ok, false);
    assert.equal(call("board-submit", other, { commissionId: c.id, summary: "not the claimant work" }).ok, false);
  });
  it("submission versions keep original; request-changes needs note; self-review refused; accept is record not payout", () => {
    const c = make();
    call("board-claim", claimant, { commissionId: c.id });
    const s1 = call("board-submit", claimant, { commissionId: c.id, summary: "first version of the fix", link: "https://github.com/x/y/pull/1", hash: "abc1234" });
    assert.equal(s1.ok, true, s1.error);
    assert.equal(call("board-review", claimant, { commissionId: c.id, submissionId: s1.result.submission.id, decision: "accept" }).ok, false);
    assert.equal(call("board-review", poster, { commissionId: c.id, submissionId: s1.result.submission.id, decision: "request_changes" }).ok, false);
    const rc = call("board-review", poster, { commissionId: c.id, submissionId: s1.result.submission.id, decision: "request_changes", reviewNote: "add a regression test" });
    assert.equal(rc.ok, true); assert.equal(rc.result.commission.status, "claimed");
    const s2 = call("board-submit", claimant, { commissionId: c.id, summary: "second version with test", link: "https://github.com/x/y/pull/2" });
    assert.equal(s2.result.submission.version, 2);
    assert.equal(s2.result.submission.supersedesId, s1.result.submission.id);
    const acc = call("board-review", poster, { commissionId: c.id, submissionId: s2.result.submission.id, decision: "accept" });
    assert.equal(acc.ok, true);
    assert.equal(acc.result.commission.status, "accepted");
    assert.doesNotMatch(JSON.stringify(acc.result), /paidCc|payout|earnedCc/);
    assert.equal(acc.result.commission.counts.submissions, 2);
    assert.equal(acc.result.commission.counts.accepted, 1);
    assert.equal(acc.result.commission.counts.waiting, 0);
  });
  it("milestone confirm is poster-only; claimant cannot confirm own", () => {
    const c = make({ milestones: [{ title: "Reproduce" }, { title: "Fix" }] });
    call("board-claim", claimant, { commissionId: c.id });
    const m = c.milestones[0];
    assert.equal(call("board-milestone-confirm", claimant, { commissionId: c.id, milestoneId: m.id }).ok, false);
    assert.equal(call("board-milestone-confirm", other, { commissionId: c.id, milestoneId: m.id }).ok, false);
    const ok = call("board-milestone-confirm", poster, { commissionId: c.id, milestoneId: m.id });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.commission.counts.milestonesConfirmed, 1);
    assert.equal(ok.result.commission.counts.milestonesTotal, 2);
  });
  it("dispute is recorded agreement, parties only, resolution needs words", () => {
    const c = make();
    call("board-claim", claimant, { commissionId: c.id });
    assert.equal(call("board-dispute-open", other, { commissionId: c.id, reason: "I am not involved here at all" }).ok, false);
    const d = call("board-dispute-open", claimant, { commissionId: c.id, reason: "scope changed after the claim was made" });
    assert.equal(d.ok, true); assert.match(d.result.note, /does not adjudicate/);
    assert.equal(call("board-dispute-resolve", other, { commissionId: c.id, disputeId: d.result.dispute.id, resolution: "agreed to narrow the scope back" }).ok, false);
    assert.equal(call("board-dispute-resolve", poster, { commissionId: c.id, disputeId: d.result.dispute.id, resolution: "ok" }).ok, false);
    const res = call("board-dispute-resolve", poster, { commissionId: c.id, disputeId: d.result.dispute.id, resolution: "agreed to narrow the scope back to the original" });
    assert.equal(res.ok, true);
    assert.equal(res.result.dispute.resolutionKind, "recorded agreement, not a ruling");
    assert.equal(res.result.commission.status, "claimed");
  });
  it("private commissions do not leak; aggregates reconcile", () => {
    make(); make({ title: "Private commission here", visibility: "private" });
    const listOther = call("board-list", other, {});
    assert.equal(listOther.result.boardTotal, 1);
    const listPoster = call("board-list", poster, {});
    assert.equal(listPoster.result.boardTotal, 2);
    const catSum = Object.values(listPoster.result.aggregates.byCategory).reduce((a, b) => a + b, 0);
    const diffSum = Object.values(listPoster.result.aggregates.byDifficulty).reduce((a, b) => a + b, 0);
    assert.equal(catSum, 2); assert.equal(diffSum, 2);
    assert.equal(listPoster.result.showing, 2);
  });
  it("expired deadline is not open and cannot be claimed", () => {
    const c = make({ deadline: "2099-01-01" });
    // move deadline into past directly in state to simulate time passing
    globalThis._concordSTATE.bountiesLens.commissions.get(c.id).deadline = "2020-01-01";
    const got = call("board-get", claimant, { commissionId: c.id });
    assert.equal(got.result.commission.displayStatus, "expired");
    assert.equal(call("board-claim", claimant, { commissionId: c.id }).ok, false);
  });
  it("advisory must be real GHSA shape with source date", () => {
    const bad = call("board-create", poster, { title: "Advisory commission", description: "long enough description here", advisory: { ghsaId: "Board Security", url: "https://example.com", publishedAt: "2026-01-01" } });
    assert.equal(bad.ok, false);
    const good = make({ title: "Fix GHSA issue here", advisory: { ghsaId: "GHSA-abcd-1234-efgh", url: "https://github.com/advisories/GHSA-abcd-1234-efgh", publishedAt: "2026-01-01T00:00:00Z" } });
    assert.equal(good.advisory.source, "GitHub Advisory Database");
  });
  it("projects handoff is idempotent and writes a real task", () => {
    const c = make();
    const first = call("board-send-to-projects", poster, { commissionId: c.id });
    assert.equal(first.ok, true, first.error);
    assert.equal(first.result.deduped, false);
    assert.equal(first.result.task.sourceLink.product, "bounties");
    const second = call("board-send-to-projects", poster, { commissionId: c.id });
    assert.equal(second.result.deduped, true);
    assert.equal(second.result.task.id, first.result.task.id);
    const tasks = globalThis._concordSTATE.projectsLens.tasks.get("poster_1");
    assert.equal(tasks.length, 1);
    assert.equal(call("board-send-to-projects", other, { commissionId: c.id }).ok, false);
  });
  it("export carries provenance and no amounts", () => {
    make();
    const ex = call("board-export", poster, { format: "csv" });
    assert.equal(ex.ok, true);
    assert.match(ex.result.content, /rewards not open/);
    assert.doesNotMatch(ex.result.content, /rewardCc|payout/);
  });
  it("invalid transitions refused: review before submission, submit before claim", () => {
    const c = make();
    assert.equal(call("board-submit", claimant, { commissionId: c.id, summary: "work without claiming first" }).ok, false);
    assert.equal(call("board-review", poster, { commissionId: c.id, submissionId: "nope", decision: "accept" }).ok, false);
  });
});
