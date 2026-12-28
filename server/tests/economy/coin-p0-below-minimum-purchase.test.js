// server/tests/economy/coin-p0-below-minimum-purchase.test.js
//
// COIN_MONEY_SPEC R2: the minimum purchase is $5 (5 coin), and a 1-4 coin
// request is rejected with the named error `below_minimum_purchase`, on both
// buy routes, before any Stripe call.
//
// Run:
//   cd server && NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/economy/coin-p0-below-minimum-purchase.test.js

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

async function post(path, tokens) {
  const router = app._router || app.router;
  const layer = router.stack.find((x) => x.route && x.route.path === path && x.route.methods.post);
  assert.ok(layer, `route ${path} registered`);
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  const res = { statusCode: 200, body: null };
  await new Promise((resolve, reject) => {
    res.status = (n) => { res.statusCode = n; return res; };
    res.json = (b) => { res.body = b; resolve(); return res; };
    Promise.resolve(handle({ user: { id: "min_buyer" }, body: { tokens }, headers: {}, ip: "127.0.0.1" }, res, (e) => (e ? reject(e) : resolve())))
      .catch(reject);
  });
  return res;
}

describe("P0: a 1-4 coin purchase is below_minimum_purchase on both buy routes", () => {
  for (const path of ["/api/economy/buy", "/api/economy/buy/checkout"]) {
    for (const tokens of [1, 4]) {
      it(`${path} with ${tokens} coin → 400 below_minimum_purchase`, async () => {
        const res = await post(path, tokens);
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "below_minimum_purchase");
        assert.equal(res.body.min, 5);
      });
    }
  }
});
