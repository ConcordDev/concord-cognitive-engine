// CB-1507 item 3 — the owner-only save guard. Behind
// CONCORD_SAVE_OWNER_GUARD (OFF by default), only the process holding
// the DATA_DIR claim may land snapshot saves or stamp the
// read-your-write floor. This cures scenario 2 of the two-writer
// conflict target (a non-owner never stamps, so the floor never moves
// backward) at the composition level; scenario 1 (whole-snapshot
// overwrite) remains item 6's, and the unguarded two-writer file is
// unchanged.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  saveOwnerGuardEnabled,
  saveOwnerFileFor,
  readSaveOwnerClaim,
  createSaveOwnerGuard,
} from "../lib/save-owner.js";
import {
  criticalStampPathFor,
  writeCriticalStamp,
  readCriticalStamp,
} from "../lib/read-your-write.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (p) => fs.readFileSync(path.join(root, p), "utf8");
const ON = { CONCORD_SAVE_OWNER_GUARD: "1" };

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "saveowner-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const guard = (id, env = ON) => createSaveOwnerGuard({ dataDir: dir, env: { ...env, CONCORD_SAVE_OWNER_ID: id } });

describe("the flag", () => {
  it("is off by default and on only for 1/true", () => {
    assert.equal(saveOwnerGuardEnabled({}), false);
    assert.equal(saveOwnerGuardEnabled({ CONCORD_SAVE_OWNER_GUARD: "0" }), false);
    assert.equal(saveOwnerGuardEnabled({ CONCORD_SAVE_OWNER_GUARD: "1" }), true);
    assert.equal(saveOwnerGuardEnabled({ CONCORD_SAVE_OWNER_GUARD: "true" }), true);
  });
  it("disabled: every process is the owner and no claim file is created", () => {
    const g = createSaveOwnerGuard({ dataDir: dir, env: {} });
    assert.equal(g.enabled, false);
    assert.equal(g.isOwner(), true);
    assert.equal(fs.existsSync(saveOwnerFileFor(dir)), false);
  });
});

describe("the claim", () => {
  it("the first claimant owns; a different id is refused; the same id re-claims", () => {
    const a = guard("writer-a");
    assert.equal(a.claim(), true);
    assert.equal(a.isOwner(), true);
    assert.equal(readSaveOwnerClaim(saveOwnerFileFor(dir)).ownerId, "writer-a");
    const b = guard("writer-b");
    assert.equal(b.isOwner(), false);
    assert.equal(b.claim(), false);
    const aRestarted = guard("writer-a");
    assert.equal(aRestarted.isOwner(), true, "a restarted owner retakes its own claim");
    assert.equal(readSaveOwnerClaim(saveOwnerFileFor(dir)).ownerId, "writer-a");
  });
  it("heartbeat refreshes the owner's stamp and a foreign claim is never taken over", () => {
    const a = guard("writer-a");
    a.claim();
    const before = readSaveOwnerClaim(saveOwnerFileFor(dir));
    assert.equal(a.heartbeat(), true);
    const after = readSaveOwnerClaim(saveOwnerFileFor(dir));
    assert.equal(after.ownerId, "writer-a");
    assert.ok(after.heartbeatAt >= before.heartbeatAt);
    const b = guard("writer-b");
    assert.equal(b.heartbeat(), false);
    assert.equal(readSaveOwnerClaim(saveOwnerFileFor(dir)).ownerId, "writer-a",
      "no takeover: the claim still belongs to writer-a");
  });
});

describe("scenario 2 of the two-writer target, with stamping gated on ownership", () => {
  it("the floor never moves backward: the non-owner never stamps", () => {
    const statePath = path.join(dir, "concord_state.json");
    const stampPath = criticalStampPathFor(statePath);
    const a = guard("writer-a");
    const b = guard("writer-b");
    // A's critical save: it is the owner, so its stamp lands at seq 5000.
    assert.equal(a.isOwner(), true);
    if (a.isOwner()) writeCriticalStamp(stampPath, { seq: 5000, at: "2026-11-29T12:00:00.000Z" });
    // B's critical save: not the owner — the guarded composition never stamps.
    if (b.isOwner()) writeCriticalStamp(stampPath, { seq: 4, at: "2026-11-29T12:00:01.000Z" });
    assert.equal(readCriticalStamp(stampPath).seq, 5000, "the floor stayed at the owner's stamp");
  });
});

describe("wiring (source pins)", () => {
  it("server.js builds one guard and gates every saver + the stamp + the sweep", () => {
    const src = readSrc("server.js");
    assert.ok(src.includes('createSaveOwnerGuard({ dataDir: DATA_DIR })'), "one guard instance");
    assert.ok(src.includes('state_save_skipped_not_owner'), "the landings skip loudly");
    const sync = src.slice(src.indexOf("function saveStateSync()"), src.indexOf("function saveStateSync()") + 400);
    assert.ok(sync.includes("SAVE_OWNER.isOwner()"), "saveStateSync is gated");
    const crit = src.slice(src.indexOf("function saveStateCritical()"), src.indexOf("function saveStateCritical()") + 1600);
    assert.ok(crit.includes("SAVE_OWNER.isOwner()"), "the stamp is gated");
    assert.ok(crit.indexOf("SAVE_OWNER.isOwner()") < crit.indexOf("writeCriticalStamp"), "ownership is asked before stamping");
    assert.ok(src.includes("shutdown_save_skipped_not_owner"), "the shutdown flush is gated");
    assert.ok(src.includes("!READ_REPLICA && SAVE_OWNER.isOwner()"), "the boot tmp sweep is gated");
  });
  it("emergent persistence skips as a non-owner in both persist paths", () => {
    const src = readSrc("emergent/persistence.js");
    assert.ok(src.includes("not_save_owner"), "the skip shape exists");
    assert.ok(src.includes("_saveOwnerAllows"), "both paths consult the guard");
    const sync = src.slice(src.indexOf("export function persistEmergentState("), src.indexOf("export function persistEmergentState(") + 900);
    assert.ok(sync.includes("_saveOwnerAllows(dir)"), "the sync persist is gated");
    const asyncP = src.slice(src.indexOf("export async function persistEmergentStateAsync("), src.indexOf("export async function persistEmergentStateAsync(") + 700);
    assert.ok(asyncP.includes("_saveOwnerAllows"), "the async persist is gated");
  });
});
