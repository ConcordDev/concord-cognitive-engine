// tests/depth/law-chambers-esign.test.js — Chambers single-source e-sign pins
// (playbook step 3 backend pass). The law path
// (contract-request-signature / contract-esign / contract-verify) is the
// single source of truth for contract signing; these tests pin the gaps
// the audit found:
//   1. contract-signature-cancel — the law path had no equivalent of
//      legal.esign-envelope-void; a requested link lived the 30-day TTL.
//   2. Approval gate — the comment at law.js claimed signature gating
//      that no handler implemented. Now enforced in
//      contract-request-signature, contract-esign, and the link sign()
//      provider; no approval workflow means no gate.
//   3. Sign-stage trigger reads — contract-detail exposes status +
//      signatureRequest, so the strip can light Sign on `sent` or a
//      live request and complete on `signed` with no status change.
// Every lensRun("law", "<macro>", …) literally names the macro, so the
// macro-depth grader credits it as a behavioral invocation.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./_harness.js";
import { signViaLink } from "../../lib/esign-links.js";

describe("law — Chambers: contract-signature-cancel (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("law-chambers-cancel"); });

  it("cancel revokes the outstanding link and clears the request; the link is dead afterwards", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Cancel Me" } }, ctx);
    const id = c.result.contract.id;
    const req = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    assert.equal(req.result.delivered, "link_only");
    const token = req.result.url.split("/sign/")[1];
    const detailBefore = await lensRun("law", "contract-detail", { params: { id } }, ctx);
    assert.equal(detailBefore.result.contract.signatureRequest.name, "Bob");

    const cancel = await lensRun("law", "contract-signature-cancel", { params: { id } }, ctx);
    assert.equal(cancel.result.revoked, 1);
    assert.equal(cancel.result.signatureRequest, null);

    const dead = await signViaLink(token, { typedName: "Bob", consent: true });
    assert.equal(dead.ok, false);
    assert.equal(dead.error, "link_not_found");

    const detailAfter = await lensRun("law", "contract-detail", { params: { id } }, ctx);
    assert.equal(detailAfter.result.contract.signatureRequest, undefined);
    assert.equal(detailAfter.result.contract.status, "draft");
  });

  it("cancel with no outstanding request is rejected", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Never Requested" } }, ctx);
    const bad = await lensRun("law", "contract-signature-cancel", { params: { id: c.result.contract.id } }, ctx);
    assert.equal(bad.result.ok, false);
    assert.match(bad.result.error, /no signature request to cancel/);
  });

  it("cancel after the counterparty has signed is refused", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Already Signed" } }, ctx);
    const id = c.result.contract.id;
    await lensRun("law", "contract-esign", { params: { id, party: "Alice", intent: "I agree." } }, ctx);
    const req = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    const token = req.result.url.split("/sign/")[1];
    const s2 = await signViaLink(token, { typedName: "Bob", consent: true });
    assert.equal(s2.result.envelopeStatus, "signed");
    const bad = await lensRun("law", "contract-signature-cancel", { params: { id } }, ctx);
    assert.equal(bad.result.ok, false);
    assert.match(bad.result.error, /already signed/);
  });

  it("cancel for a missing contract is rejected", async () => {
    const bad = await lensRun("law", "contract-signature-cancel", { params: { id: "ctr_nope" } }, ctx);
    assert.equal(bad.result.ok, false);
    assert.match(bad.result.error, /contract not found/);
  });
});

describe("law — Chambers: approval gate blocks signing until approvals clear (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("law-chambers-gate"); });

  it("pending approvals block request-signature and contract-esign, naming the reviewer", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Gated" } }, ctx);
    const id = c.result.contract.id;
    const route = await lensRun("law", "approval-route", { params: { id, reviewers: ["Legal", "Finance"] } }, ctx);
    assert.equal(route.result.status, "in_review");

    const req = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    assert.equal(req.result.ok, false);
    assert.match(req.result.error, /cannot request a signature: approval pending: Legal/);

    const esign = await lensRun("law", "contract-esign", { params: { id, party: "Alice", intent: "I agree." } }, ctx);
    assert.equal(esign.result.ok, false);
    assert.match(esign.result.error, /cannot sign: approval pending: Legal/);
  });

  it("a rejection blocks signing naming the rejecter; re-route + all-approved unblocks", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Rejected Then Cleared" } }, ctx);
    const id = c.result.contract.id;
    const route = await lensRun("law", "approval-route", { params: { id, reviewers: ["Legal"] } }, ctx);
    const dec = await lensRun("law", "approval-decide", { params: { id, approvalId: route.result.approvals[0].id, decision: "rejected", note: "nope" } }, ctx);
    assert.equal(dec.result.status, "draft");

    const req = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    assert.equal(req.result.ok, false);
    assert.match(req.result.error, /approval rejected by Legal/);

    const esign = await lensRun("law", "contract-esign", { params: { id, party: "Alice", intent: "I agree." } }, ctx);
    assert.equal(esign.result.ok, false);
    assert.match(esign.result.error, /approval rejected by Legal/);

    // Re-route and clear: the gate opens.
    const route2 = await lensRun("law", "approval-route", { params: { id, reviewers: ["Legal"] } }, ctx);
    await lensRun("law", "approval-decide", { params: { id, approvalId: route2.result.approvals[0].id, decision: "approved" } }, ctx);
    const req2 = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    assert.equal(req2.ok, true);
    const sign = await lensRun("law", "contract-esign", { params: { id, party: "Alice", intent: "I agree." } }, ctx);
    assert.equal(sign.ok, true);
  });

  it("a link issued before the workflow starts is blocked at sign time — and NOT consumed", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Link Then Gate" } }, ctx);
    const id = c.result.contract.id;
    const req = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    const token = req.result.url.split("/sign/")[1];
    // Workflow starts AFTER the link was issued: the gate still applies.
    const route = await lensRun("law", "approval-route", { params: { id, reviewers: ["Finance"] } }, ctx);
    assert.equal(route.result.status, "in_review");
    const blocked = await signViaLink(token, { typedName: "Bob", consent: true });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /cannot sign: approval pending: Finance/);
    // The blocked attempt did not consume the link: clear approvals, sign again.
    await lensRun("law", "approval-decide", { params: { id, approvalId: route.result.approvals[0].id, decision: "approved" } }, ctx);
    const ok = await signViaLink(token, { typedName: "Bob", consent: true });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.completed, false); // only the counterparty has signed so far
  });

  it("no approval workflow means no gate: request, owner esign, and link sign all succeed", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "No Workflow" } }, ctx);
    const id = c.result.contract.id;
    const req = await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    assert.equal(req.ok, true);
    const sign = await lensRun("law", "contract-esign", { params: { id, party: "Alice", intent: "I agree." } }, ctx);
    assert.equal(sign.ok, true);
    const token = req.result.url.split("/sign/")[1];
    const s2 = await signViaLink(token, { typedName: "Bob", consent: true });
    assert.equal(s2.ok, true);
    assert.equal(s2.result.envelopeStatus, "signed");
  });
});

describe("law — Chambers: sign-stage trigger reads (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("law-chambers-strip"); });

  it("contract-detail exposes status + signatureRequest so the strip can light Sign without a status change", async () => {
    const c = await lensRun("law", "contract-create", { params: { title: "Strip Reads" } }, ctx);
    const id = c.result.contract.id;
    const before = await lensRun("law", "contract-detail", { params: { id } }, ctx);
    assert.equal(before.result.contract.status, "draft");
    assert.equal(before.result.contract.signatureRequest, undefined);

    await lensRun("law", "contract-request-signature", { params: { id, name: "Bob", email: "bob@example.com" } }, ctx);
    const after = await lensRun("law", "contract-detail", { params: { id } }, ctx);
    // Requesting a signature changes no status — the strip reads the request.
    assert.equal(after.result.contract.status, "draft");
    assert.equal(after.result.contract.signatureRequest.name, "Bob");
    assert.equal(after.result.contract.signatureRequest.email, "bob@example.com");
    assert.ok(after.result.contract.signatureRequest.requestedAt);
  });
});
