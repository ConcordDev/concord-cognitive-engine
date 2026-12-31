// Council The Meeting Hall honesty pins (v2 approved look 2026-12-22 09:03 ET).
// Secret ballot: no running tally while open, choice never leaves
// server, one ballot per member, draft privacy, close reveals
// stacks + decision record, aggregates reconcile.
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
const A = { actor: { userId: "hall-a", username: "Ana TEST" }, userId: "hall-a" };
const B = { actor: { userId: "hall-b", username: "Ben TEST" }, userId: "hall-b" };
const C = { actor: { userId: "hall-c", username: "Cid TEST" }, userId: "hall-c" };

async function votingProposal() {
  await call("member-join", A, {});
  await call("member-join", B, {});
  const p = (await call("proposal-create", A, { title: "Fund the hall roof TEST", description: "Replace shingles TEST", type: "budget" })).result.proposal;
  await call("proposal-update", A, { id: p.id, status: "discussion" });
  await call("proposal-update", A, { id: p.id, status: "voting" });
  return p;
}

describe("council meeting hall honesty", () => {
  it("draft privacy + explicit membership: non-member cannot author or vote", async () => {
    const denied = await call("proposal-create", C, { title: "Sneaky TEST" });
    assert.equal(denied.ok, false);
    await call("member-join", A, {});
    const draft = (await call("proposal-create", A, { title: "Private draft TEST" })).result.proposal;
    const boardB = (await call("hall-board", B, {})).result;
    assert.equal(boardB.proposals.some((p) => p.id === draft.id), false, "draft hidden from others");
    assert.doesNotMatch(JSON.stringify(boardB.audit), /Private draft TEST/, "audit does not leak draft title");
    const boardA = (await call("hall-board", A, {})).result;
    assert.equal(boardA.viewer.isMember, true);
    assert.equal(boardA.proposals.find((p) => p.id === draft.id).status, "draft");
    assert.equal(boardB.viewer.isMember, false);
  });

  it("secret ballot: no running tally, choice never shown, one ballot", async () => {
    const p = await votingProposal();
    const cast = await call("hall-vote", A, { id: p.id, choice: "support" });
    assert.equal(cast.ok, true, JSON.stringify(cast));
    assert.equal(cast.result.receipt.ballotsCast, 1);
    assert.doesNotMatch(JSON.stringify(cast.result.receipt), /support/, "receipt carries no choice");
    const boardB = (await call("hall-board", B, {})).result;
    const seen = boardB.proposals.find((x) => x.id === p.id);
    assert.equal(seen.tally, null, "no running tally while open");
    assert.equal("voters" in seen, false, "voter map never leaves server");
    assert.equal("votes" in seen, false);
    assert.equal(seen.hasVoted, false);
    assert.equal(seen.votesCast, 1);
    assert.equal(seen.eligible, 2);
    assert.equal(seen.quorumRequired, 2);
    assert.equal(seen.quorumMet, false);
    const boardA = (await call("hall-board", A, {})).result;
    const mine = boardA.proposals.find((x) => x.id === p.id);
    assert.equal(mine.hasVoted, true);
    assert.equal("myVote" in mine, false, "own choice not echoed by hall board");
    const recast = await call("hall-vote", A, { id: p.id, choice: "oppose" });
    assert.equal(recast.ok, false);
    assert.match(recast.message || recast.error, /already|one ballot/i);
    const nonMember = await call("hall-vote", C, { id: p.id, choice: "support" });
    assert.equal(nonMember.ok, false);
  });

  it("close reveals stacks, writes decision, outcome from tally+quorum", async () => {
    const p = await votingProposal();
    await call("hall-vote", A, { id: p.id, choice: "support" });
    await call("hall-vote", B, { id: p.id, choice: "support" });
    const closed = await call("hall-close", A, { id: p.id });
    assert.equal(closed.ok, true, JSON.stringify(closed));
    assert.equal(closed.result.decision.outcome, "passed");
    assert.equal(closed.result.decision.votesFor, 2);
    assert.equal(closed.result.decision.votesAgainst, 0);
    const board = (await call("hall-board", B, {})).result;
    const seen = board.proposals.find((x) => x.id === p.id);
    assert.equal(seen.status, "decided");
    assert.deepEqual(seen.tally, { for: 2, against: 0, abstain: 0 });
    assert.equal(board.decisions.some((d) => d.proposalId === p.id), true);
    const late = await call("hall-vote", B, { id: p.id, choice: "oppose" });
    assert.equal(late.ok, false, "no ballot after close");
  });

  it("discussion by member, export carries no ballot choices, calendar dedupe", async () => {
    const p = await votingProposal();
    const said = await call("hall-discuss", B, { id: p.id, text: "Quotes needed TEST" });
    assert.equal(said.ok, true, JSON.stringify(said));
    await call("hall-vote", A, { id: p.id, choice: "strongly_oppose" });
    const ex = await call("hall-export", B, {});
    assert.equal(ex.ok, true);
    const payload = JSON.parse(ex.result.content);
    assert.equal(payload.kind, "concord-meetinghall-export");
    assert.doesNotMatch(ex.result.content, /strongly_oppose/, "ballot choice never exported");
    assert.match(payload.provenance, /choice|ballot/i);
    assert.doesNotMatch(ex.result.content, /hall-[abc]/, "account ids never exported");
    const boardJson = JSON.stringify((await call("hall-board", B, {})).result);
    assert.doesNotMatch(boardJson, /hall-[abc]/, "account ids never leave through hall board");
    assert.doesNotMatch(boardJson, /"actor":"Ana TEST"[^}]*Ballot cast|Ballot cast[^}]*"actor":"Ana TEST"/, "ballot audit row names no voter");
    const meeting = (await call("meeting-create", A, { title: "Weeknight session TEST", scheduledAt: "2026-12-28T19:00:00.000Z", location: "Hall TEST" })).result.meeting;
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { created++; return { ok: true, result: { id: "ev1" } }; }]]);
    const c1 = await call("hall-calendar", A, { meetingId: meeting.id });
    assert.equal(c1.result.confirmed, true, JSON.stringify(c1)); assert.equal(created, 1);
    const c2 = await call("hall-calendar", A, { meetingId: meeting.id });
    assert.equal(c2.result.deduped, true); assert.equal(created, 1);
  });

  it("ranked/approval polls are refused in the hall, never closed as simple majority; legacy vote path has no bypass", async () => {
    await call("member-join", A, {});
    await call("member-join", B, {});
    const p = (await call("proposal-create", A, { title: "Ranked TEST", votingMethod: "ranked_choice" })).result.proposal;
    await call("proposal-update", A, { id: p.id, status: "discussion" });
    await call("proposal-update", A, { id: p.id, status: "voting" });
    const vote = await call("hall-vote", B, { id: p.id, choice: "support" });
    assert.equal(vote.ok, false);
    assert.match(vote.message || vote.error, /ranked choice|tabulator/i);
    const close = await call("hall-close", A, { id: p.id });
    assert.equal(close.ok, false);
    assert.match(close.message || close.error, /cannot be closed|tabulator/i);
    const board = (await call("hall-board", A, {})).result;
    assert.equal(board.proposals.find((x) => x.id === p.id).status, "voting", "poll stays open, no decision written");
    assert.equal(board.decisions.some((d) => d.proposalId === p.id), false);
    const q = (await call("proposal-create", A, { title: "Legacy TEST" })).result.proposal;
    await call("proposal-update", A, { id: q.id, status: "voting" });
    const cast = await call("proposal-vote", B, { id: q.id, choice: "support" });
    assert.equal(cast.ok, true, JSON.stringify(cast));
    assert.equal(cast.result.quorum.tally, null, "legacy vote returns no running tally");
    assert.equal(cast.result.proposal.tally, null);
    const recast = await call("proposal-vote", B, { id: q.id, choice: "oppose" });
    assert.equal(recast.ok, false, "legacy recast refused");
    const listed = (await call("proposal-list", A, {})).result.proposals.find((x) => x.id === q.id);
    assert.equal(listed.tally, null, "legacy list carries no running tally while open");
    assert.equal(listed.votesCast, 1);
  });
});
