// GB-1847 (B6, §6-flagged fixer-authored gate): the DTU-store routes come
// OFF the replica allowlist — the replica skips initDTUStore (server.js
// READ_REPLICA guard), so any read of STATE.dtus is wrong on it (live:
// :5050/api/status counts.dtus 1190 vs :5057/:5051 2). /api/status and the
// DTU routes move from admitted to rejected, /api/definitions joins them
// (its handlers read the DTU store via userVisibleDTUs -> dtusArray), and
// the two copies stay in sync (the sync assertion below pins the Go side).
// Kept on the replica by handler audit (no STATE.dtus reads): /api/health/*,
// /api/time, /api/llm/status, /api/auth/me, /api/auth/2fa/status, feeds,
// marketplace, worlds, cities.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isReadSafe, _internal } from "../lib/read-replica-allowlist.js";

const serverRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.join(serverRoot, "..");
const goSrc = fs.readFileSync(path.join(repoRoot, "engines/concord-read-router/main.go"), "utf8");

const NEW_SAFE = [
  "/api/auth/me",
  "/api/auth/2fa/status",
  "/api/health/db",
  "/api/health/ws",
  "/api/health/deep",
  "/api/llm/status",
  "/api/time",
];
// GB-1847: DTU-store routes that must go to the writer, never the replica.
// /api/status and /api/dtus were admitted under CB-1507 item 5; the replica
// skips initDTUStore, so their STATE.dtus reads are wrong on it.
const GB1847_OFF_REPLICA = [
  "/api/status",
  "/api/dtus",
  "/api/dtus/stats",
  "/api/dtus/shadow",
  "/api/dtus/shadow/pending",
  "/api/dtus/promotion/queue",
  "/api/dtus/dtu_abc123",
  "/api/dtu_view/dtu_abc123",
  "/api/dtu/dtu_abc123/export",
  "/api/dtu/dtu_abc123/verify-container",
  "/api/megas",
  "/api/hypers",
  "/api/definitions",
  "/api/definitions/term-x",
];
// Routes kept on the replica by the GB-1847 handler audit (no STATE.dtus
// reads): feeds and marketplace patterns read no DTU-store accessor, and
// worlds/cities stay per the ask.
const GB1847_STAYS = [
  "/api/feeds",
  "/api/feeds/health",
  "/api/feeds/domains",
  "/api/marketplace/stats",
  "/api/marketplace/browse",
  "/api/worlds",
  "/api/worlds/current",
  "/api/cities",
  "/api/cities/home",
];
const STILL_OUT = [
  "/api/metrics",               // ensureOrganRegistry/ensureQueues lazy-init
  "/api/health/capabilities",   // same ensure calls
  "/api/weather",               // cache-mutating read
  "/api/auth/csrf-token",       // issues a cookie
  "/api/worlds/x/nodes",        // DANGER: seedWorldContent INSERT
  "/api/worlds/x/buildings",    // DANGER: seedWorldContent INSERT
];

describe("the widened allowlist (JS gate)", () => {
  it("admits the audited pure-read endpoints for GET/HEAD, and nothing else about them", () => {
    for (const p of NEW_SAFE) {
      assert.equal(isReadSafe("GET", p), true, `GET ${p} is read-safe`);
      assert.equal(isReadSafe("HEAD", p), true, `HEAD ${p} is read-safe`);
      assert.equal(isReadSafe("POST", p), false, `POST ${p} is never read-safe`);
    }
  });
  it("keeps the audited-and-excluded endpoints out", () => {
    for (const p of STILL_OUT) {
      assert.equal(isReadSafe("GET", p), false, `GET ${p} stays off the replica`);
    }
  });
});

describe("GB-1847: DTU-store reads go to the writer, never the replica", () => {
  it("rejects every DTU-store route for GET and HEAD", () => {
    for (const p of GB1847_OFF_REPLICA) {
      assert.equal(isReadSafe("GET", p), false, `GET ${p} must go to the writer`);
      assert.equal(isReadSafe("HEAD", p), false, `HEAD ${p} must go to the writer`);
    }
  });
  it("keeps the audited non-DTU routes on the replica", () => {
    for (const p of GB1847_STAYS) {
      assert.equal(isReadSafe("GET", p), true, `GET ${p} stays on the replica`);
    }
  });
});

describe("the two copies stay in sync", () => {
  const jsPatterns = (list) => list.map((re) => re.source.replace(/\\\//g, "/")).sort();
  const goPatterns = (varName) => {
    const start = goSrc.indexOf(`var ${varName} = mustCompile([]string{`);
    assert.ok(start >= 0, `Go var ${varName} found`);
    const block = goSrc.slice(start, goSrc.indexOf("})", start));
    return [...block.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
  };
  it("infra, danger and safe sets are identical in the JS lib and the Go router", () => {
    assert.deepEqual(goPatterns("infra"), jsPatterns(_internal.INFRA));
    assert.deepEqual(goPatterns("danger"), jsPatterns(_internal.DANGER));
    assert.deepEqual(goPatterns("safe"), jsPatterns(_internal.SAFE));
  });
});

describe("the router's 5xx fallback (source pins — no Go toolchain at the pin's seat)", () => {
  it("replica proxies reject a >= 500 reply into the writer fallback", () => {
    assert.ok(goSrc.includes("p.ModifyResponse = func(resp *http.Response) error {"), "ModifyResponse is set on the replica proxies");
    assert.ok(goSrc.includes("resp.StatusCode >= 500"), "the trigger is a 5xx reply");
    assert.ok(goSrc.includes("falling back to writer"), "the existing ErrorHandler writer fallback is the landing");
    const modifyAt = goSrc.indexOf("p.ModifyResponse");
    const handlerAt = goSrc.indexOf("writer.ServeHTTP(w, req)");
    assert.ok(handlerAt >= 0 && handlerAt < modifyAt, "the ErrorHandler fallback is wired before ModifyResponse joins it");
  });
});
