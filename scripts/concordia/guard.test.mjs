// P0-27 pin — guard.mjs against CONCORDIA_PLAN.md §2.6's standing rules.
//
// MODEL STATED ON ITS FACE (per the fleet's pin practice): the guard's
// legs are pure decisions over injected state. This pin fakes the three
// host surfaces at their seams — statfs (free bytes), the ledger dir
// (lock file), the stills dir (last-game-still.txt) — in temp dirs, and
// verifies the RULES: the 10 GB / 8 GB floors, the lock's block/stale/
// expiry semantics, the lean= parse, and the protected leg's honesty
// (HELD while brief §0's list is unsupplied — never a silent pass).
// It does NOT verify the Mac host integration itself (real volume, the
// real still path); those are the named env seams in guard.mjs.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DISK_MIN_BYTES, DISK_DEPLOY_MIN_BYTES, MAX_HOLD_MS, STALE_MS,
  checkDisk, acquireLock, heartbeatLock, releaseLock, checkLock, lockState,
  checkLeanPlay, checkProtected, runChecks,
} from "./guard.mjs";

const GB = 1024 ** 3;
let dir, envA, envB;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-pin-"));
  const base = { CONCORDIA_GUARD_LEDGER: path.join(dir, "ledger"), CONCORDIA_GUARD_STILLS: path.join(dir, "stills") };
  envA = { ...base, CONCORDIA_GUARD_SEAT: "seat-a@mac" };
  envB = { ...base, CONCORDIA_GUARD_SEAT: "seat-b@mac" };
});
const still = (text) => { fs.mkdirSync(envA.CONCORDIA_GUARD_STILLS, { recursive: true }); fs.writeFileSync(path.join(envA.CONCORDIA_GUARD_STILLS, "last-game-still.txt"), text); };

describe("disk leg (§2.6: stop under 10 GB; deploys under 8 GB)", () => {
  it("passes above the floor and fails below it", () => {
    assert.equal(checkDisk({ free: 12 * GB }).status, "pass");
    assert.equal(checkDisk({ free: DISK_MIN_BYTES }).status, "pass");
    assert.equal(checkDisk({ free: 9 * GB }).status, "fail");
  });
  it("deploy mode applies the 8 GB floor", () => {
    assert.equal(checkDisk({ free: 9 * GB, deploy: true }).status, "pass");
    assert.equal(checkDisk({ free: DISK_DEPLOY_MIN_BYTES, deploy: true }).status, "pass");
    assert.equal(checkDisk({ free: 7 * GB, deploy: true }).status, "fail");
  });
});

describe("editor lock (§2.6: blocks a second seat; 60 s heartbeat; 2 h max hold)", () => {
  const t0 = 1_700_000_000_000;
  it("a second seat is blocked while the lock is live", () => {
    assert.equal(acquireLock(envA, t0).ok, true);
    const blocked = acquireLock(envB, t0 + 30_000);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, "blocked");
    assert.equal(checkLock(envB, t0 + 30_000).status, "fail");
    assert.equal(checkLock(envA, t0 + 30_000).status, "pass");
  });
  it("the holder heartbeats and releases; a non-holder can do neither", () => {
    acquireLock(envA, t0);
    assert.equal(heartbeatLock(envB, t0 + 60_000).ok, false);
    assert.equal(heartbeatLock(envA, t0 + 60_000).ok, true);
    assert.equal(releaseLock(envB).ok, false);
    assert.equal(releaseLock(envA).ok, true);
    assert.equal(checkLock(envB, t0 + 61_000).detail, "editor seat free");
  });
  it("a stale lock (heartbeats stopped) is reclaimable, and the reclaim is named", () => {
    acquireLock(envA, t0);
    const got = acquireLock(envB, t0 + STALE_MS + 1);
    assert.equal(got.ok, true);
    assert.equal(got.status, "reclaimed");
  });
  it("a hold past 2 h is expired: heartbeats stop working, another seat may take over", () => {
    acquireLock(envA, t0);
    assert.equal(lockState({ seat: "seat-a@mac", acquiredAt: t0, heartbeatAt: t0 + MAX_HOLD_MS }, t0 + MAX_HOLD_MS), "expired");
    assert.equal(heartbeatLock(envA, t0 + MAX_HOLD_MS + 1).status, "expired");
    assert.equal(acquireLock(envB, t0 + MAX_HOLD_MS + 1).status, "reclaimed");
  });
});

describe("LeanPlay leg (§2.6: ConcordiaHost.LeanPlay must stay on)", () => {
  it("lean=true passes, lean=false fails", () => {
    still("/x/aura-court-game-1.png\nlean=true");
    assert.equal(checkLeanPlay(envA).status, "pass");
    still("/x/aura-court-game-2.png\nlean=false");
    assert.equal(checkLeanPlay(envA).status, "fail");
  });
  it("no still record is UNVERIFIED, never a pass", () => {
    assert.equal(checkLeanPlay(envA).status, "unverified");
    still("a still record with no marker");
    assert.equal(checkLeanPlay(envA).status, "unverified");
  });
});

describe("protected leg (brief §0 — the row's remainder)", () => {
  it("reports HELD while the list is unsupplied, never PASS", () => {
    assert.equal(checkProtected().status, "held");
  });
});

describe("runChecks (the standing check a builder runs)", () => {
  const statfs = (free) => async () => ({ bavail: free / 4096, bsize: 4096 });
  it("exit 0 when every enforced leg passes (protected reported held, not failing)", async () => {
    still("p\nlean=true");
    const { results, exit } = await runChecks({ env: envA, statfsFn: statfs(20 * GB) });
    assert.equal(exit, 0);
    assert.equal(results.find((r) => r.leg === "protected").status, "held");
  });
  it("exit 1 when the disk leg fails; exit 3 when LeanPlay is unverified", async () => {
    still("p\nlean=true");
    assert.equal((await runChecks({ env: envA, statfsFn: statfs(5 * GB) })).exit, 1);
    fs.rmSync(path.join(envA.CONCORDIA_GUARD_STILLS, "last-game-still.txt"));
    assert.equal((await runChecks({ env: envA, statfsFn: statfs(20 * GB) })).exit, 3);
  });
});
