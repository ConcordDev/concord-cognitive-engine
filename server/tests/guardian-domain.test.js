// Guardian macro surface: operator-only registration + owner scoping.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerGuardianMacros from "../domains/guardian.js";

function registry() {
  const macros = new Map();
  registerGuardianMacros((domain, name, fn) => macros.set(`${domain}.${name}`, fn));
  return macros;
}
const ctxFor = (db, userId, role) => ({ db, actor: { userId, role } });

describe("guardian macros", () => {
  it("non-operators are denied every macro; operator flow works end to end", async () => {
    const db = new Database(":memory:");
    const macros = registry();
    assert.ok(macros.size >= 18);
    for (const [name, fn] of macros) {
      const res = await fn(ctxFor(db, "member-1", "member"), {});
      assert.equal(res.ok, false, name);
      assert.equal(res.reason, "operator_only", name);
    }
    const op = ctxFor(db, "op-1", "owner");
    const client = await macros.get("guardian.client_create")(op, { name: "Client A" });
    assert.equal(client.ok, true);
    const now = Date.now();
    const eng = await macros.get("guardian.engagement_create")(op, {
      clientId: client.client.id, title: "Audit",
      scope: { kind: "local", hosts: [] },
      windowStart: now - 1000, windowEnd: now + 3600_000,
    });
    assert.equal(eng.ok, true, JSON.stringify(eng));
    const status = await macros.get("guardian.status")(op, {});
    assert.equal(status.ok, true);
    assert.equal(status.money, "off");
    // A second operator cannot see the first operator's engagement.
    const other = ctxFor(db, "op-2", "admin");
    const peek = await macros.get("guardian.engagement_get")(other, { engagementId: eng.engagement.id });
    assert.equal(peek.ok, false);
    const list = await macros.get("guardian.engagement_list")(other, {});
    assert.equal(list.engagements.length, 0);
  });
});
