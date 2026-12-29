import { test } from "node:test";
import assert from "node:assert/strict";
import { createTenantBridge } from "../lib/tenant-bridge.js";

async function setup() {
  let clock = 0;
  const b = createTenantBridge({ now: () => clock });
  b.registerTool("doc.read", ({ tenantId, input }) => ({ tenantId, id: input.resourceId }));
  b.registerTool("admin.only", () => ({ secret: true }));
  b.setOwnerResolver(async (id) => ({ "doc-a": "tenant-a", "doc-b": "tenant-b" })[id] ?? null);
  const a = b.createTenant({ id: "tenant-a", ownerId: "u1", allowlist: ["doc.read"], ratePerMinute: 2, budgetUnits: 3 });
  const c = b.createTenant({ id: "tenant-b", ownerId: "u2", allowlist: ["doc.read"] });
  return { b, a, c, advance: (ms) => { clock += ms; } };
}

test("cross-tenant: spoofed tenantId and foreign resource both rejected", async () => {
  const { b, a } = await setup();
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read",
    input: { tenantId: "tenant-b", resourceId: "doc-a" } })).reason, "cross_tenant_rejected");
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read",
    input: { resourceId: "doc-b" } })).reason, "cross_tenant_rejected");
  const ok = await b.invoke({ token: a.token, tool: "doc.read", input: { resourceId: "doc-a" } });
  assert.equal(ok.ok, true); assert.equal(ok.result.tenantId, "tenant-a");
});

test("allowlist, auth, token stored hashed only", async () => {
  const { b, a } = await setup();
  assert.equal((await b.invoke({ token: a.token, tool: "admin.only" })).reason, "tool_not_allowed");
  assert.equal((await b.invoke({ token: a.token, tool: "no.such" })).reason, "tool_not_allowed");
  assert.equal((await b.invoke({ token: "wrong", tool: "doc.read" })).reason, "unauthorized");
  assert.ok(!JSON.stringify([...b._tenants.values()], (k, v) => v instanceof Set ? [...v] : v).includes(a.token));
});

test("rate limit and budget enforced per tenant", async () => {
  const { b, a, advance } = await setup();
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read", input: {} })).ok, true);
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read", input: {} })).ok, true);
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read", input: {} })).reason, "rate_limited");
  advance(60000);
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read", input: {} })).ok, true);
  advance(60000);
  assert.equal((await b.invoke({ token: a.token, tool: "doc.read", input: {} })).reason, "budget_exceeded");
});

test("allowlist shape: non-array/non-string/unknown refused, dupes deduped", async () => {
  const b = createTenantBridge();
  b.registerTool("doc.read", () => ({}));
  const mk = (allowlist, extra = {}) => b.createTenant(
    { id: `t-${Math.random().toString(36).slice(2, 8)}`, ownerId: "u1", allowlist, ...extra });
  assert.equal(mk("doc.read").reason, "bad_allowlist", "a string is not an allowlist");
  assert.equal(mk([42]).reason, "bad_allowlist");
  assert.equal(mk([null]).reason, "bad_allowlist");
  assert.equal(mk(["Bad Tool!"]).reason, "bad_allowlist");
  assert.equal(mk(["doc.write"]).reason, "unknown_tool",
    "typo'd tool names refuse instead of silently granting nothing");
  assert.equal(mk(Array(101).fill("doc.read")).reason, "bad_allowlist", "bounded size");
  assert.equal(mk(["doc.read"], { ratePerMinute: "fast" }).reason, "bad_limits");
  assert.equal(mk(["doc.read"], { budgetUnits: NaN }).reason, "bad_limits");
  const ok = mk(["doc.read", "doc.read"]);
  assert.equal(ok.ok, true);
  assert.deepEqual(b.usage(ok.tenantId, "u1").allowlist, ["doc.read"]);
  assert.equal(mk(undefined).ok, true, "omitted allowlist = no tools, still valid");
  assert.equal(mk([]).ok, true);
});
