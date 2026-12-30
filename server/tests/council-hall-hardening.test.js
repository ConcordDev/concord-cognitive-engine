// Council Meeting Hall standing-hardening pins (lens 21).
// Server-set outcomes, signed-out privacy, no typed tallies,
// append-only audit, strict/atomic writes, legacy reconcile.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCouncilActions from "../domains/council.js";
const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`council.${name} not registered`);
  return await fn(ctx, { id: null, domain: "council", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerCouncilActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "hard-a", username: "Ana TEST" }, userId: "hard-a" };
const B = { actor: { userId: "hard-b", username: "Ben TEST" }, userId: "hard-b" };
const ANON = { actor: {}, userId: "" };
async function voting() {
  await call("member-join", A, {}); await call("member-join", B, {});
  const p = (await call("proposal-create", A, { title: "Roof TEST", description: "Shingles TEST" })).result.proposal;
  await call("proposal-update", A, { id: p.id, status: "discussion" });
  await call("proposal-update", A, { id: p.id, status: "voting" });
  return p;
}
describe("council hall hardening", () => {
  it("outcome is server-set: author cannot type decided/rejected/implemented, refusals atomic", async () => {
    const p = await voting();
    for (const status of ["decided", "rejected", "implemented", "bogus"]) {
      const r = await call("proposal-update", A, { id: p.id, status, title: "Hijacked TEST" });
      assert.equal(r.ok, false, status);
    }
    const board = (await call("hall-board", A, {})).result;
    const seen = board.proposals.find((x) => x.id === p.id);
    assert.equal(seen.status, "voting"); assert.equal(seen.title, "Roof TEST");
    const wholesale = await call("proposal-update", A, { id: p.id, discussion: [{ text: "forged" }] });
    assert.equal(wholesale.ok, false, "discussion cannot be wholesale-replaced");
    const numeric = await call("proposal-update", A, { id: p.id, title: 42 });
    assert.equal(numeric.ok, false, "no coercion");
  });
  it("voting method cannot change after ballots are cast", async () => {
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    const r = await call("proposal-update", A, { id: p.id, votingMethod: "consent" });
    assert.equal(r.ok, false);
  });
  it("signed-out board and export carry no meetings, members, actions or decisions", async () => {
    const p = await voting();
    await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 });
    const board = (await call("hall-board", ANON, {})).result;
    assert.deepEqual(board.meetings, []); assert.deepEqual(board.members, []);
    assert.deepEqual(board.actions, []); assert.deepEqual(board.decisions, []);
    assert.equal(board.counts.members, 0); assert.equal(board.counts.meetings, 0);
    const exp = await call("hall-export", ANON, {});
    assert.equal(exp.ok, false);
    assert.ok(p.id);
  });
  it("budget simulate: non-author cannot mutate, no approval leak while open", async () => {
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    const items = [{ name: "Shingles", amount: 1000, variance: 0.1 }];
    const byB = await call("budget-simulate", B, { id: p.id, budget: { total: 1000, items } });
    assert.equal(byB.ok, false, "non-author refused");
    const byA = await call("budget-simulate", A, { id: p.id, budget: { total: 1000, items } });
    assert.equal(byA.ok, true, JSON.stringify(byA));
    assert.equal(byA.result.simulation.approvalRate, null, "no running-tally leak");
  });
  it("audit is server-written: client append refused", async () => {
    await call("member-join", A, {});
    const r = await call("audit-append", A, { action: "Forged TEST", details: "typed row" });
    assert.equal(r.ok, false);
    const list = (await call("audit-list", A, {})).result;
    assert.doesNotMatch(JSON.stringify(list), /Forged TEST/);
  });
  it("decision archive refuses typed counts; closed poll counts are server-derived", async () => {
    const typed = await call("decision-archive", A, { title: "Typed TEST", outcome: "passed", votesFor: 99, votesAgainst: 0 });
    assert.equal(typed.ok, false);
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    await call("hall-vote", B, { id: p.id, choice: "oppose" });
    await call("hall-close", A, { id: p.id });
    const again = await call("decision-archive", A, { title: "Roof TEST", proposalId: p.id, votesFor: 99, votesAgainst: 0, outcome: "passed" });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.result.decision.votesFor, 1);
    assert.equal(again.result.decision.votesAgainst, 1);
  });
  it("meeting create strict, signed-in member only, identical dedupes", async () => {
    await call("member-join", A, {});
    assert.equal((await call("meeting-create", ANON, { title: "X TEST", scheduledAt: "2027-01-10T19:00:00.000Z" })).ok, false);
    assert.equal((await call("meeting-create", B, { title: "X TEST", scheduledAt: "2027-01-10T19:00:00.000Z" })).ok, false, "non-member");
    assert.equal((await call("meeting-create", A, { title: "X TEST", scheduledAt: "not-a-date" })).ok, false);
    assert.equal((await call("meeting-create", A, { title: "X TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 0 })).ok, false);
    assert.equal((await call("meeting-create", A, { title: 7, scheduledAt: "2027-01-10T19:00:00.000Z" })).ok, false);
    const one = await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 });
    const two = await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 });
    assert.equal(one.ok, true); assert.equal(two.result.deduped, true);
    assert.equal(two.result.meeting.id, one.result.meeting.id);
  });
  it("rsvp only for yourself or by the meeting organiser; member-list hides account ids", async () => {
    await call("member-join", A, {}); await call("member-join", B, {});
    const m = (await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 })).result.meeting;
    const at = (await call("attendee-add", A, { meetingId: m.id, name: "Ben TEST" })).result.attendee;
    assert.equal((await call("attendee-rsvp", B, { meetingId: m.id, attendeeId: at.id, rsvp: "yes" })).ok, true, "self by name");
    const at2 = (await call("attendee-add", A, { meetingId: m.id, name: "Ana TEST" })).result.attendee;
    assert.equal((await call("attendee-rsvp", B, { meetingId: m.id, attendeeId: at2.id, rsvp: "no" })).ok, false, "not for others");
    assert.equal((await call("attendee-rsvp", ANON, { meetingId: m.id, attendeeId: at.id, rsvp: "no" })).ok, false);
    const members = (await call("member-list", A, {})).result;
    assert.doesNotMatch(JSON.stringify(members), /hard-a|hard-b/, "no account ids");
  });
  it("proposal create strict: no coercion, unknown method refused, identical draft dedupes", async () => {
    await call("member-join", A, {});
    assert.equal((await call("proposal-create", A, { title: 42 })).ok, false);
    assert.equal((await call("proposal-create", A, { title: "X TEST", votingMethod: "coin_flip" })).ok, false);
    assert.equal((await call("proposal-create", A, { title: "X TEST", votingDeadline: "whenever" })).ok, false);
    const one = await call("proposal-create", A, { title: "Same TEST", description: "D TEST" });
    const two = await call("proposal-create", A, { title: "Same TEST", description: "D TEST" });
    assert.equal(two.result.deduped, true);
    assert.equal(two.result.proposal.id, one.result.proposal.id);
  });

  it("AUDIT-21: closed statuses are terminal — no reopen, no content edits, no second decision", async () => {
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    await call("hall-vote", B, { id: p.id, choice: "support" });
    const closed = await call("hall-close", A, { id: p.id });
    assert.equal(closed.ok, true, JSON.stringify(closed));
    for (const patch of [
      { status: "voting" }, { status: "discussion" }, { status: "draft" },
      { title: "Rewritten TEST" }, { description: "Rewritten TEST" },
      { type: "motion" }, { impactAssessment: "Rewritten TEST" },
      { votingMethod: "consent" }, { votingDeadline: "2027-02-01T00:00:00.000Z" },
      { votingDeadline: null }, { tags: ["rewritten"] },
    ]) {
      const r = await call("proposal-update", A, { id: p.id, ...patch });
      assert.equal(r.ok, false, JSON.stringify(patch));
    }
    const again = await call("hall-close", A, { id: p.id });
    assert.equal(again.ok, false, "second close refused");
    const board = (await call("hall-board", A, {})).result;
    const seen = board.proposals.find((x) => x.id === p.id);
    assert.equal(seen.status, "decided"); assert.equal(seen.title, "Roof TEST");
    assert.equal(board.decisions.filter((d) => d.proposalId === p.id).length, 1, "exactly one decision");
    // Seeded rejected/implemented records are terminal too.
    const s = globalThis._concordSTATE.councilLens;
    for (const status of ["rejected", "implemented"]) {
      const id = `seeded-${status}`;
      s.proposals.get("_shared").push({ id, title: "Seeded TEST", status, authorId: "hard-a", voters: {}, votingMethod: "simple_majority" });
      assert.equal((await call("proposal-update", A, { id, status: "voting" })).ok, false, status);
      assert.equal((await call("proposal-update", A, { id, title: "Rewritten TEST" })).ok, false, status);
    }
  });
  it("AUDIT-21: content locks once ballots are cast", async () => {
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    for (const patch of [
      { title: "Moved goalposts TEST" }, { description: "Moved TEST" },
      { type: "motion" }, { impactAssessment: "Moved TEST" },
      { votingMethod: "consent" }, { votingDeadline: "2027-02-01T00:00:00.000Z" },
      { votingDeadline: null }, { tags: ["moved"] }, { status: "discussion" },
    ]) {
      const r = await call("proposal-update", A, { id: p.id, ...patch });
      assert.equal(r.ok, false, JSON.stringify(patch));
    }
    const board = (await call("hall-board", A, {})).result;
    const seen = board.proposals.find((x) => x.id === p.id);
    assert.equal(seen.status, "voting"); assert.equal(seen.title, "Roof TEST");
  });
  it("AUDIT-21: signed-out legacy lists are empty; signed-in lists strip account ids", async () => {
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    await call("hall-vote", B, { id: p.id, choice: "support" });
    await call("hall-close", A, { id: p.id });
    await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 });
    await call("action-create", A, { description: "Book the hall TEST" });
    const anonMeetings = (await call("meeting-list", ANON, {})).result;
    assert.deepEqual(anonMeetings.meetings, []); assert.equal(anonMeetings.total, 0);
    const anonActions = (await call("action-list", ANON, {})).result;
    assert.deepEqual(anonActions.actions, []); assert.equal(anonActions.total, 0);
    const anonDecisions = (await call("decision-search", ANON, { query: "Roof" })).result;
    assert.deepEqual(anonDecisions.decisions, []); assert.equal(anonDecisions.total, 0);
    for (const [name, input] of [["meeting-list", {}], ["action-list", {}], ["decision-search", {}]]) {
      const r = (await call(name, B, input)).result;
      assert.ok(r.total >= 1, name);
      assert.doesNotMatch(JSON.stringify(r), /authorId|userId|hard-a|hard-b/, `${name} strips account ids`);
    }
  });
  it("AUDIT-21: RSVP binds to userId — a same-name account cannot impersonate", async () => {
    const D = { actor: { userId: "hard-d", username: "Ben TEST" }, userId: "hard-d" };
    await call("member-join", A, {}); await call("member-join", B, {});
    const m = (await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 })).result.meeting;
    const at = (await call("attendee-add", A, { meetingId: m.id, name: "Ben TEST" })).result.attendee;
    assert.equal((await call("attendee-rsvp", D, { meetingId: m.id, attendeeId: at.id, rsvp: "yes" })).ok, false, "same display name, different account");
    assert.equal((await call("attendee-rsvp", B, { meetingId: m.id, attendeeId: at.id, rsvp: "yes" })).ok, true, "bound member self");
    assert.equal((await call("attendee-rsvp", A, { meetingId: m.id, attendeeId: at.id, rsvp: "maybe" })).ok, true, "organiser");
    const guest = (await call("attendee-add", A, { meetingId: m.id, name: "Guest TEST" })).result.attendee;
    const G = { actor: { userId: "hard-g", username: "Guest TEST" }, userId: "hard-g" };
    assert.equal((await call("attendee-rsvp", G, { meetingId: m.id, attendeeId: guest.id, rsvp: "yes" })).ok, false, "unbound guest is organiser-only");
    assert.equal((await call("attendee-rsvp", A, { meetingId: m.id, attendeeId: guest.id, rsvp: "yes" })).ok, true, "organiser records guest");
  });
  it("AUDIT-21: legacy attendee added before the member joined still binds by member userId", async () => {
    const D = { actor: { userId: "hard-d", username: "Ben TEST" }, userId: "hard-d" };
    await call("member-join", A, {});
    const m = (await call("meeting-create", A, { title: "AGM TEST", scheduledAt: "2027-01-10T19:00:00.000Z", quorumThreshold: 1 })).result.meeting;
    const at = (await call("attendee-add", A, { meetingId: m.id, name: "Ben TEST" })).result.attendee;
    await call("member-join", B, {});
    assert.equal((await call("attendee-rsvp", D, { meetingId: m.id, attendeeId: at.id, rsvp: "yes" })).ok, false, "impostor refused");
    assert.equal((await call("attendee-rsvp", B, { meetingId: m.id, attendeeId: at.id, rsvp: "yes" })).ok, true, "real member self");
  });
  it("AUDIT-21: budget-simulate is strict numeric, no coercion, no negatives", async () => {
    const p = await voting();
    for (const budget of [
      { total: 1000, items: [{ name: "Shingles", amount: "1000", variance: 0.1 }] },
      { total: 1000, items: [{ name: "Shingles", amount: -5, variance: 0.1 }] },
      { total: "1000", items: [{ name: "Shingles", amount: 1000, variance: 0.1 }] },
      { total: -1000, items: [{ name: "Shingles", amount: 1000, variance: 0.1 }] },
      { total: 1000, items: [{ name: "Shingles", amount: 1000, variance: "0.1" }] },
      { total: 1000, items: [{ name: "Shingles", amount: 1000, variance: -0.1 }] },
      { total: 1000, items: [{ name: "Shingles", amount: 1000, variance: 1.5 }] },
      { total: 1000, items: [{ name: "Shingles", variance: 0.1 }] },
      { total: 1000, items: [{ name: "Shingles", amount: Number.NaN, variance: 0.1 }] },
      { total: 1000, items: [{ name: "Shingles", amount: Infinity, variance: 0.1 }] },
    ]) {
      const r = await call("budget-simulate", A, { id: p.id, budget });
      assert.equal(r.ok, false, JSON.stringify(budget));
    }
    const listed = (await call("proposal-list", A, {})).result.proposals.find((x) => x.id === p.id);
    assert.equal(listed.budgetSimulation, undefined, "refused simulations store nothing");
    const good = await call("budget-simulate", A, { id: p.id, budget: { total: 1000, items: [{ name: "Shingles", amount: 1000, variance: 0.1 }] } });
    assert.equal(good.ok, true, JSON.stringify(good));
  });
  it("AUDIT-21: decided or balloted proposals cannot be deleted; drafts still can", async () => {
    const p = await voting();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    assert.equal((await call("proposal-delete", A, { id: p.id })).ok, false, "ballots cast");
    await call("hall-vote", B, { id: p.id, choice: "support" });
    await call("hall-close", A, { id: p.id });
    assert.equal((await call("proposal-delete", A, { id: p.id })).ok, false, "decided");
    const board = (await call("hall-board", A, {})).result;
    assert.ok(board.proposals.some((x) => x.id === p.id), "proposal remains");
    assert.equal(board.decisions.filter((d) => d.proposalId === p.id).length, 1, "decision remains");
    const draft = (await call("proposal-create", A, { title: "Disposable TEST" })).result.proposal;
    assert.equal((await call("proposal-delete", A, { id: draft.id })).ok, true, "draft delete still works");
  });
  it("legacy junk reconciles in projections, stored byte-preserved, board never crashes", async () => {
    await call("member-join", A, {});
    const s = globalThis._concordSTATE.councilLens;
    const junkP = { id: "legacy-1", title: "Legacy TEST", status: "voting", authorId: "hard-a", voters: "junk", discussion: "junk", tags: 7, votingMethod: "simple_majority" };
    const junkM = { id: "legacy-m", title: "Old meeting TEST", scheduledAt: "2026-01-01T00:00:00.000Z", agenda: "junk", attendees: null, packet: 3, authorId: "hard-a" };
    s.proposals.get("_shared").push(junkP); s.meetings.get("_shared").push(junkM);
    const before = JSON.stringify([junkP, junkM]);
    const board = (await call("hall-board", A, {})).result;
    const seen = board.proposals.find((x) => x.id === "legacy-1");
    assert.equal(seen.votesCast, 0); assert.deepEqual(seen.discussion, []);
    const seenM = board.meetings.find((x) => x.id === "legacy-m");
    assert.deepEqual(seenM.agenda, []); assert.deepEqual(seenM.attendees, []);
    assert.equal(JSON.stringify([junkP, junkM]), before, "stored untouched");
  });
});
