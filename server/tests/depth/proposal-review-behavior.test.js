// The review queue through the real dispatcher: admins only, and the answer sticks.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, load } from "./_harness.js";
import { postAutoProposal } from "../../lib/governance/auto-proposal.js";

const as = (userId, role) => ({ actor: { userId, role, scopes: ["*"] }, userId });
let id;
before(async () => {
  await load();
  delete process.env.CONCORD_AUTO_GOVERNANCE;
  id = postAutoProposal({ db: globalThis._concordDB, kind: "reflex_warning", title: "Depth: review me" }).proposalId;
});

test("someone who isn't an admin can neither read nor answer", async () => {
  for (const [name, params] of [["recent_proposals", {}], ["decide_proposal", { id, decision: "approved" }]]) {
    const r = await lensRun("reflex", name, { params }, as("p1", "user"));
    assert.match(String(r.result?.error || r.error), /admin role required/);
  }
});

test("an admin sees it, rejects it, and it leaves the queue", async () => {
  const admin = as("boss", "owner");
  const list = async () => (await lensRun("reflex", "recent_proposals", { params: {} }, admin)).result;
  const before = await list();
  assert.equal(before.proposals.find((p) => p.id === id).status, "open");
  const r = await lensRun("reflex", "decide_proposal", { params: { id, decision: "rejected", note: "No" } }, admin);
  assert.equal(r.result.status, "rejected");
  const after = await list();
  assert.equal(after.open, before.open - 1);
  assert.equal(after.proposals.find((p) => p.id === id).decided_by, "boss");
});
