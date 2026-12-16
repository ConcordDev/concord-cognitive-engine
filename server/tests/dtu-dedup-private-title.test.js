// The DTU dedup gate (pipelineCommitDTU) refuses a sourced create whose
// title another DTU already holds. Weighing ANOTHER user's private DTU
// there leaked it: user B could try titles and read "duplicate_blocked"
// as "someone has a private DTU called this". The gate now weighs only
// DTUs the caller may read; internal callers still see every DTU.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { load } from "./depth/_harness.js";

let runMacro, makeCtx, makeInternalCtx, STATE;
before(async () => { ({ runMacro, makeCtx, makeInternalCtx, STATE } = await load()); });
after(() => { setTimeout(() => process.exit(0), 200).unref(); });

const userCtx = (id) => makeCtx({ headers: {}, get: () => undefined, header: () => undefined, actor: { id, userId: id, role: "member", scopes: [] } });
const sourced = (title, extra = {}) => ({
  title,
  source: "dedup-privacy-suite",
  core: { definitions: ["A dedup privacy fixture."], claims: ["one"] },
  ...extra,
});
const dtuOf = (r) => r?.dtu || r?.result?.dtu || null;

test("another user's private title is not refused (no existence leak)", async () => {
  const title = `private-title-${Date.now()}`;
  const a = await runMacro("dtu", "create", sourced(title, { meta: { visibility: "private" } }), userCtx("dedup_user_a"));
  const aDtu = dtuOf(a);
  assert.ok(aDtu, `A's create failed: ${JSON.stringify(a).slice(0, 300)}`);
  assert.equal(STATE.dtus.get(aDtu.id)?.title, title);
  const b = await runMacro("dtu", "create", sourced(title), userCtx("dedup_user_b"));
  assert.notEqual(b?.error, "duplicate_blocked", "B must not learn that A holds a private DTU with this title");
  assert.ok(dtuOf(b), `B's create failed: ${JSON.stringify(b).slice(0, 300)}`);
});

test("a title the caller can read is still refused as a duplicate", async () => {
  const title = `public-title-${Date.now()}`;
  const a = await runMacro("dtu", "create", sourced(title, { visibility: "public" }), userCtx("dedup_user_c"));
  assert.ok(dtuOf(a), `C's create failed: ${JSON.stringify(a).slice(0, 300)}`);
  const b = await runMacro("dtu", "create", sourced(title), userCtx("dedup_user_d"));
  assert.equal(b?.error, "duplicate_blocked");
  const own = await runMacro("dtu", "create", sourced(title), userCtx("dedup_user_c"));
  assert.equal(own?.error, "duplicate_blocked");
});

test("the owner's own private title is still refused", async () => {
  const title = `own-private-${Date.now()}`;
  const ctx = userCtx("dedup_user_e");
  assert.ok(dtuOf(await runMacro("dtu", "create", sourced(title, { meta: { visibility: "private" } }), ctx)));
  const again = await runMacro("dtu", "create", sourced(title, { meta: { visibility: "private" } }), ctx);
  assert.equal(again?.error, "duplicate_blocked");
});

test("internal callers still weigh every DTU, private ones included", async () => {
  const title = `internal-sees-${Date.now()}`;
  assert.ok(dtuOf(await runMacro("dtu", "create", sourced(title, { meta: { visibility: "private" } }), userCtx("dedup_user_f"))));
  const sys = await runMacro("dtu", "create", sourced(title), makeInternalCtx("system"));
  assert.equal(sys?.error, "duplicate_blocked");
});
