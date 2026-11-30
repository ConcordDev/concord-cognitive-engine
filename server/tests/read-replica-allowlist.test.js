// CB-1507 item 5 — the replica read-only allowlist, widened and kept
// in sync across its two copies (server/lib/read-replica-allowlist.js
// and engines/concord-read-router/main.go), plus the router's new
// fall-back-to-writer on a replica 5xx reply.
//
// The widening set is exactly the handlers read whole and confirmed
// pure-read for this item; the audited-and-excluded endpoints are
// pinned OUT below so a later "helpful" widening has to argue with
// this file. The sync assertion extracts both pattern sets from
// source and compares them — the lists drifting apart fails here.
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
  "/api/status",
  "/api/llm/status",
  "/api/time",
];
const STILL_OUT = [
  "/api/metrics",               // ensureOrganRegistry/ensureQueues lazy-init
  "/api/health/capabilities",   // same ensure calls
  "/api/weather",               // cache-mutating read
  "/api/auth/csrf-token",       // issues a cookie
  "/api/worlds/x/nodes",        // DANGER: seedWorldContent INSERT
  "/api/worlds/x/buildings",    // DANGER: seedWorldContent INSERT
  "/api/dtus",                  // (control: this one is IN — asserted separately)
];

describe("the widened allowlist (JS gate)", () => {
  it("admits the audited pure-read endpoints for GET/HEAD, and nothing else about them", () => {
    for (const p of NEW_SAFE) {
      assert.equal(isReadSafe("GET", p), true, `GET ${p} is read-safe`);
      assert.equal(isReadSafe("HEAD", p), true, `HEAD ${p} is read-safe`);
      assert.equal(isReadSafe("POST", p), false, `POST ${p} is never read-safe`);
    }
    assert.equal(isReadSafe("GET", "/api/dtus"), true, "control: a pre-existing safe path still passes");
  });
  it("keeps the audited-and-excluded endpoints out", () => {
    for (const p of STILL_OUT.slice(0, -1)) {
      assert.equal(isReadSafe("GET", p), false, `GET ${p} stays off the replica`);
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
