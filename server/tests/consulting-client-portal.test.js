/**
 * The consulting client portal: token-only view and answer, no owner shortcut.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerConsulting from "../domains/consulting.js";

const map = new Map();
const owner = { actor: { userId: "owner_1" }, userId: "owner_1" };
const stranger = { actor: { userId: "owner_2" }, userId: "owner_2" };
const anon = { actor: null };
const call = (n, ctx, p = {}) => map.get(`consulting.${n}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("consulting client portal", () => {
  before(() => registerConsulting((d, n, fn) => map.set(`${d}.${n}`, fn)));
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("a client sees only their own item by token", () => {
    const a = call("portal-share", owner, { title: "Report A", client: "Acme", summary: "s" }).result.share;
    call("portal-share", stranger, { title: "Report B", client: "Other" });
    const v = call("portal-view", anon, { token: a.shareToken });
    assert.equal(v.ok, true);
    assert.equal(v.result.share.title, "Report A");
    assert.equal(v.result.share.shareToken, undefined, "token is never echoed back");
    assert.equal("id" in v.result.share, false, "no internal ids leak");
  });

  it("unknown, short and guessed tokens find nothing", () => {
    call("portal-share", owner, { title: "A", client: "Acme" });
    for (const t of ["", "x", "tok_abc", "A".repeat(32)]) {
      assert.equal(call("portal-view", anon, { token: t }).error, "link_not_found");
    }
  });

  it("revoked and expired links refuse view and answer", () => {
    const a = call("portal-share", owner, { title: "A", client: "Acme" }).result.share;
    call("portal-revoke", owner, { id: a.id });
    assert.equal(call("portal-view", anon, { token: a.shareToken }).error, "link_revoked");
    assert.equal(call("portal-client-respond", anon, { token: a.shareToken, decision: "approved", name: "Jo" }).error, "link_revoked");
    const b = call("portal-share", owner, { title: "B", client: "Acme", expiresInDays: 1 }).result.share;
    globalThis._concordSTATE.consultingLens.shares.get("owner_1").find((x) => x.id === b.id).expiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal(call("portal-view", anon, { token: b.shareToken }).error, "link_expired");
  });

  it("only the client can answer, the owner sees it, and approved is final", () => {
    const a = call("portal-share", owner, { title: "A", client: "Acme" }).result.share;
    assert.equal(map.has("consulting.portal-respond"), false, "owner decision path is gone");
    const r = call("portal-client-respond", anon, { token: a.shareToken, decision: "changes-requested", name: "Pat", note: "Add costs" });
    assert.equal(r.ok, true);
    const seen = call("portal-list", owner, {}).result.shares[0];
    assert.equal(seen.approvalStatus, "changes-requested");
    assert.equal(seen.approvedBy, "Pat");
    assert.equal(call("portal-client-respond", anon, { token: a.shareToken, decision: "approved", name: "Pat" }).ok, true);
    assert.equal(call("portal-client-respond", anon, { token: a.shareToken, decision: "rejected", name: "Pat" }).error, "already_approved");
  });
});
