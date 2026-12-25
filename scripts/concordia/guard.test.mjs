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
  checkLeanPlay, checkProtected, runChecks, readPlayPolicy, freeBytes,
} from "./guard.mjs";

const GB = 1024 ** 3;
let dir, envA, envB;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-pin-"));
  const base = { CONCORDIA_GUARD_LEDGER: path.join(dir, "ledger"), CONCORDIA_GUARD_STILLS: path.join(dir, "stills"), CONCORDIA_GUARD_HOST_CS: path.join(dir, "ConcordiaHost.cs") };
  hostCs(GOOD_HOST);
  envA = { ...base, CONCORDIA_GUARD_SEAT: "seat-a@mac" };
  envB = { ...base, CONCORDIA_GUARD_SEAT: "seat-b@mac" };
});
const still = (text) => { fs.mkdirSync(envA.CONCORDIA_GUARD_STILLS, { recursive: true }); fs.writeFileSync(path.join(envA.CONCORDIA_GUARD_STILLS, "last-game-still.txt"), text); };
// The play-policy fixture in ConcordiaHost.cs's own forms: RuntimeBudget
// constant-on, LeanPlay's editor pref defaulting false.
const GOOD_HOST = `
  public static bool LeanPlay
  {
      get
      {
          return EditorPrefs.GetBool(PrefForceLean, false);
      }
  }
  public static bool RuntimeBudget => true;
`;
function hostCs(text) { fs.writeFileSync(path.join(dir, "ConcordiaHost.cs"), text); }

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

describe("play-policy leg (doctrine 38,880: RuntimeBudget on AND LeanPlay default-off)", () => {
  it("lean=false passes and lean=true fails (the re-point: the emergency mode is not the standing configuration)", () => {
    still("/x/aura-court-game-1.png\nlean=false");
    assert.equal(checkLeanPlay(envA).status, "pass");
    still("/x/aura-court-game-2.png\nlean=true");
    assert.equal(checkLeanPlay(envA).status, "fail");
  });
  it("a missing still or a missing lean= marker is unverified, never a pass", () => {
    assert.equal(checkLeanPlay(envA).status, "unverified");
    still("/x/aura-court-game-3.png");
    assert.equal(checkLeanPlay(envA).status, "unverified");
  });
  it("RuntimeBudget not constant-on fails even with a full-content still", () => {
    hostCs(GOOD_HOST.replace("RuntimeBudget => true", "RuntimeBudget => false"));
    still("p\nlean=false");
    assert.equal(checkLeanPlay(envA).status, "fail");
    assert.equal(readPlayPolicy(envA).state, "drift");
  });
  it("a LeanPlay default of true fails — the emergency mode must default off", () => {
    hostCs(GOOD_HOST.replace("GetBool(PrefForceLean, false)", "GetBool(PrefForceLean, true)"));
    still("p\nlean=false");
    assert.equal(checkLeanPlay(envA).status, "fail");
  });
  it("an unobserved policy source is unverified, never a pass", () => {
    fs.rmSync(path.join(dir, "ConcordiaHost.cs"));
    still("p\nlean=false");
    assert.equal(checkLeanPlay(envA).status, "unverified");
  });
});

describe("runChecks (the standing check a builder runs)", () => {
  const statfs = (free) => async () => ({ bavail: free / 4096, bsize: 4096 });
  it("exit 0 when every enforced leg passes (protected reported held, not failing)", async () => {
    still("p\nlean=false");
    const { results, exit } = await runChecks({ env: envA, statfsFn: statfs(20 * GB) });
    assert.equal(exit, 0);
    assert.equal(results.find((r) => r.leg === "protected").status, "held");
  });
  it("exit 1 when the disk leg fails; exit 3 when LeanPlay is unverified", async () => {
    still("p\nlean=false");
    assert.equal((await runChecks({ env: envA, statfsFn: statfs(5 * GB) })).exit, 1);
    fs.rmSync(path.join(envA.CONCORDIA_GUARD_STILLS, "last-game-still.txt"));
    assert.equal((await runChecks({ env: envA, statfsFn: statfs(20 * GB) })).exit, 3);
  });
});

describe("P0-27 batch-1 remainder: disk target + protected list seam", () => {
  it("freeBytes walks up to an existing ancestor when the ledger dir does not exist yet", async () => {
    const seen=[];
    const statfsFn=async(t)=>{seen.push(t); if(t.endsWith('ledger')) {const e=new Error('no'); e.code='ENOENT'; throw e;} return {bavail: 20*1024**3/4096, bsize:4096};};
    assert.equal(await freeBytes(path.join(dir,'ledger'), statfsFn), 20*GB);
    assert.equal(seen.length,2);
  });
  it("protected list loads from CONCORDIA_GUARD_PROTECTED (one path per line, # comments)", () => {
    const f=path.join(dir,'protected.txt'); fs.writeFileSync(f,'# brief\nserver/data\n\nconcord.db\n');
    const r=checkProtected({...envA, CONCORDIA_GUARD_PROTECTED:f});
    assert.equal(r.status,'pass'); assert.match(r.detail,/2 protected paths/);
  });
  it("a malformed/unreadable protected list fails, never silently passes", () => {
    const r=checkProtected({...envA, CONCORDIA_GUARD_PROTECTED:path.join(dir,'missing.txt')});
    assert.equal(r.status,'fail');
    const f=path.join(dir,'empty.txt'); fs.writeFileSync(f,'# only comments\n');
    assert.equal(checkProtected({...envA, CONCORDIA_GUARD_PROTECTED:f}).status,'fail');
  });
});
