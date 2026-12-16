// @sync-fs-ok: the owner claim is an O_EXCL lock file (openSync "wx"); claim/heartbeat must be atomic and complete before saves proceed.
// Owner-only save guard for state persistence (CB-1507 item 3).
//
// The read-your-write floor and the snapshot ordering both assume ONE
// writer process owns state persistence (lib/read-your-write.js says
// so in its header). CONCORD_READ_REPLICA enforces that by
// configuration: a replica promises not to write. Nothing enforces it
// between two WRITING processes — a second writer's whole-snapshot
// save overwrites the owner's, and its critical stamp moves the
// read-your-write floor backward (the two-writer conflict target,
// server/tests/two-writer-conflict.test.js).
//
// This guard turns the promise into a claim, behind a flag that is
// OFF by default:
//
//   CONCORD_SAVE_OWNER_GUARD=1|true   enable the guard (default off)
//   CONCORD_SAVE_OWNER_ID=<id>        this process's owner identity
//                                     (default: <pid>@<hostname>)
//
// Disabled, the guard is inert: every process is treated as the owner
// and saves exactly as it always has — no claim file is created, no
// behaviour changes. Enabled, a process may save only while it holds
// the claim file <dataDir>/save-owner.json for its own id:
//
//   - The first claim is an exclusive create: two processes claiming
//     simultaneously cannot both win.
//   - A claim held by a DIFFERENT id refuses the claimant. The
//     claimant's savers skip, loudly, and never stamp.
//   - The SAME id re-claims freely (a restarted owner retakes its own
//     claim) and heartbeats while it holds it.
//   - There is deliberately NO takeover of a foreign claim, live or
//     dead: releasing a claim is an operations act (remove the file),
//     never something a second writer does for itself. A failover
//     that cannot tell a dead owner from a slow one would recreate
//     the two-writer fault this guard exists to prevent.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomicSync } from "./state-file-write.js";

/** True when the owner guard is enabled in this environment. */
export function saveOwnerGuardEnabled(env = process.env) {
  const v = String(env.CONCORD_SAVE_OWNER_GUARD || "").toLowerCase();
  return v === "1" || v === "true";
}

/** The claim file path for a DATA_DIR. */
export function saveOwnerFileFor(dataDir) {
  return path.join(dataDir, "save-owner.json");
}

/** Read a claim file, or null when absent/corrupt/foreign-shaped. */
export function readSaveOwnerClaim(file) {
  try {
    const obj = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (obj && typeof obj.ownerId === "string" && obj.ownerId !== "") {
      return {
        ownerId: obj.ownerId,
        pid: Number.isFinite(obj.pid) ? obj.pid : null,
        claimedAt: typeof obj.claimedAt === "string" ? obj.claimedAt : "",
        heartbeatAt: typeof obj.heartbeatAt === "string" ? obj.heartbeatAt : "",
      };
    }
  } catch (_e) { /* absent or corrupt claim = no claim */ }
  return null;
}

/**
 * One process's guard. `isOwner()` is the only question the savers
 * ask; it claims lazily on first use so module wiring stays a single
 * construction. All I/O is fail-closed for saving (a claim that
 * cannot be established is not ownership) and fail-soft for the
 * process (nothing here throws into a save path).
 */
export function createSaveOwnerGuard({ dataDir, env = process.env, now = () => new Date().toISOString() } = {}) {
  const enabled = saveOwnerGuardEnabled(env);
  const ownerId = String(env.CONCORD_SAVE_OWNER_ID || `${process.pid}@${os.hostname()}`);
  const file = dataDir ? saveOwnerFileFor(dataDir) : null;
  let claimed = false;
  let claimAttempted = false;

  function claim() {
    if (!enabled) { claimed = true; return true; }
    if (claimed) return true;
    claimAttempted = true;
    if (!file) { claimed = false; return false; }
    const existing = readSaveOwnerClaim(file);
    if (existing && existing.ownerId !== ownerId) { claimed = false; return false; }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const stamp = now();
      if (!existing) {
        const fd = fs.openSync(file, "wx");
        try {
          fs.writeFileSync(fd, JSON.stringify({ ownerId, pid: process.pid, claimedAt: stamp, heartbeatAt: stamp }));
        } finally {
          fs.closeSync(fd);
        }
      } else {
        writeFileAtomicSync(file, JSON.stringify({ ownerId, pid: process.pid, claimedAt: existing.claimedAt || stamp, heartbeatAt: stamp }));
      }
      claimed = true;
      return true;
    } catch (e) {
      if (e && e.code === "EEXIST") {
        // Lost a simultaneous first-claim race: the winner's claim decides.
        const winner = readSaveOwnerClaim(file);
        claimed = !!winner && winner.ownerId === ownerId;
        return claimed;
      }
      claimed = false;
      return false;
    }
  }

  function isOwner() {
    if (!enabled) return true;
    if (!claimAttempted) claim();
    return claimed;
  }

  function heartbeat() {
    if (!enabled || !claimed || !file) return false;
    try {
      const existing = readSaveOwnerClaim(file);
      if (!existing || existing.ownerId !== ownerId) { claimed = false; return false; }
      writeFileAtomicSync(file, JSON.stringify({ ownerId, pid: process.pid, claimedAt: existing.claimedAt || now(), heartbeatAt: now() }));
      return true;
    } catch (_e) {
      return false;
    }
  }

  return { enabled, ownerId, file, claim, isOwner, heartbeat };
}
