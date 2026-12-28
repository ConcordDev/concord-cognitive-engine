// server/tests/economy/coin-p0-legacy-market-buy.test.js
//
// COIN_MONEY_SPEC P0 (R7, test 21). The legacy POST
// /api/economic/marketplace/buy debited whichever wallet body.odId named and
// paid the seller through the in-memory wallet as a TRANSFER, so the sale
// never counted as earned. The actor-identity guard refuses a foreign odId in
// hybrid/auth modes, but not in single-user public mode, and the handler
// itself never looked at req.user. It is retired: 410 for every caller,
// pointing at the authenticated /api/economy/marketplace-purchase.
//
// Run:
//   cd server && NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/economy/coin-p0-legacy-market-buy.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerServerCleanExit } from "../lib/server-clean-exit.js";

process.env.EMBEDDINGS_ENABLED = "false";
process.env.CONCORD_NO_LISTEN = process.env.CONCORD_NO_LISTEN || "true";


// Isolated DB fixture: this file boots server.js with fixed user/ref
// ids, so it must never share the default on-disk DB (reruns and
// full-suite neighbours collided on idempotent refIds/balances).
// Always own a throwaway DB+state, even if the caller pinned one.
{
  const os = await import("node:os");
  const path = await import("node:path");
  const fs = await import("node:fs");
  const stamp = `${process.pid}-${Date.now()}`;
  process.env.DB_PATH = path.join(os.tmpdir(), `concord-coin-p0-${stamp}.db`);
  process.env.STATE_PATH = path.join(os.tmpdir(), `concord-coin-p0-state-${stamp}.json`);
  const owned = [process.env.DB_PATH, `${process.env.DB_PATH}-wal`, `${process.env.DB_PATH}-shm`,
    process.env.STATE_PATH, `${process.env.STATE_PATH}.tmp`];
  process.on("exit", () => { for (const f of owned) { try { fs.rmSync(f, { force: true }); } catch { /* best-effort */ } } });
}

const mod = await import("../../server.js");
const { __TEST__ } = mod;
const { app } = __TEST__;
registerServerCleanExit(() => __TEST__);

function routes(path, method) {
  const router = app._router || app.router;
  return router.stack.filter((x) => x.route && x.route.path === path && x.route.methods[method]);
}

async function call(path, method, req) {
  const layer = routes(path, method)[0];
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  const res = { statusCode: 200, body: null };
  res.status = (n) => { res.statusCode = n; return res; };
  res.json = (b) => { res.body = b; return res; };
  await handle({ headers: {}, ip: "127.0.0.1", query: {}, params: {}, ...req }, res, (e) => { if (e) throw e; });
  return res;
}

describe("P0 — legacy /api/economic/marketplace/buy is retired", () => {
  it("is registered once and answers 410 whoever the body names (spec test 21)", async () => {
    assert.equal(routes("/api/economic/marketplace/buy", "post").length, 1);
    for (const req of [
      { user: { id: "alice" }, body: { odId: "victim", listingId: "l1" } },
      { user: { id: "alice" }, body: { odId: "alice", listingId: "l1" } },
      { body: { odId: "victim", listingId: "l1" } },
    ]) {
      const r = await call("/api/economic/marketplace/buy", "post", req);
      assert.equal(r.statusCode, 410, JSON.stringify(req));
      assert.equal(r.body.error, "route_retired");
      assert.equal(r.body.replacement, "/api/economy/marketplace-purchase");
    }
  });

  it("the replacement route exists and requires a signed-in buyer", () => {
    const layers = routes("/api/economy/marketplace-purchase", "post");
    assert.equal(layers.length, 1);
    assert.ok(layers[0].route.stack.length >= 2, "an auth middleware runs before the handler");
  });
});
