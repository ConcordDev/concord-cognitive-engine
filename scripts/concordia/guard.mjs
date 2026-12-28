#!/usr/bin/env node
// guard.mjs — P0-27 "Standing guards" (CONCORDIA_PLAN.md §2.6, row 936).
//
// Every Concordia builder runs this at start and hourly. It enforces the
// §2.6 standing rules that can be checked from outside the editor:
//
//   disk       stop if the host volume's free space is under 10 GB
//              (under 8 GB in --deploy mode: deploys stop there).
//   lock       the editor seat lock at ~/.zuko/concordia-ledger/editor.lock
//              blocks a second seat: acquire refuses while a live lock is
//              held; the holder heartbeats every 60 s and may hold at most
//              2 h. A lock whose heartbeat is 3+ intervals stale, or whose
//              hold has expired, is reclaimable and the reclaim is named.
//   leanplay   The play policy, as re-pointed by the doctrine of record
//              (fleet log 38,880, superseding §2.6's original wording):
//              LeanPlay is an emergency, menu-forced thin mode — default
//              OFF, hard-false in player builds — and melt protection is
//              RuntimeBudget, unconditionally on. The leg asserts the
//              pair (RuntimeBudget on AND LeanPlay default-off) on two
//              observable surfaces: ConcordiaHost.cs itself (the
//              constant and the pref default are the configuration), and
//              the still record the editor writes (AuraGameViewStill.cs
//              dumps last-game-still.txt with "lean=<bool>" at every
//              Play): lean=true is a FAIL (the emergency mode was the
//              last observed Play); either surface unobserved is
//              UNVERIFIED, never a pass.
//   protected  the protected list (brief §0) — NOT ENFORCED by this build.
//              The list exists nowhere in the repo (premise pass,
//              2026-12-02); the leg stands as the row's named remainder and
//              is reported HELD on every run so it never silently passes.
//              When the list lands it slots into PROTECTED_PATHS below.
//
// Exit codes: 0 = every enforced check passes · 1 = a check FAILED
// (refuse to proceed) · 3 = a check is UNVERIFIED (nothing failed, but
// an assertion could not be confirmed — treat as not passed).
//
// Run environment: the Mac (the editor host). Test seams are env vars:
//   CONCORDIA_GUARD_LEDGER  ledger dir (default ~/.zuko/concordia-ledger)
//   CONCORDIA_GUARD_STILLS  stills dir (default the AuraGameViewStill Dir)
//   CONCORDIA_GUARD_HOST_CS ConcordiaHost.cs path (default: the repo
//                           checkout's, resolved from this file)
//   CONCORDIA_GUARD_TARGET  path whose volume the disk leg measures
//                           (default: the ledger's volume)
//   CONCORDIA_GUARD_SEAT    seat identity for the lock (default user@host)
//   CONCORDIA_GUARD_PROTECTED file with one protected path per line (# comments)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DISK_MIN_BYTES = 10 * 1024 ** 3;        // §2.6: stop under 10 GB
export const DISK_DEPLOY_MIN_BYTES = 8 * 1024 ** 3;  // §2.6: deploys stop under 8 GB
export const HEARTBEAT_MS = 60_000;                  // §2.6: 60 s heartbeat
export const STALE_MS = 3 * HEARTBEAT_MS;            // 3 missed beats = stale
export const MAX_HOLD_MS = 2 * 60 * 60 * 1000;       // §2.6: 2 h maximum hold

// Brief §0's protected list — REMAINDER. Empty until the list is supplied;
// checkProtected reports HELD while this is empty, never PASS.
export const PROTECTED_PATHS = [];

export function guardHome(env = process.env) {
  return env.CONCORDIA_GUARD_LEDGER || path.join(os.homedir(), ".zuko", "concordia-ledger");
}
export function stillsDir(env = process.env) {
  // The Dir constant in Assets/Concordia/Editor/AuraGameViewStill.cs.
  return env.CONCORDIA_GUARD_STILLS || `${os.homedir()}/.zuko/remaining-work/aura-stills`;
}
export function seatId(env = process.env) {
  return env.CONCORDIA_GUARD_SEAT || `${os.userInfo().username}@${os.hostname()}`;
}
export function lockPath(env = process.env) {
  return path.join(guardHome(env), "editor.lock");
}

// ── Disk leg ──────────────────────────────────────────────────────────────
export async function freeBytes(target, statfsFn = fs.promises.statfs) {
  // The ledger dir may not exist on a fresh seat; measure its volume via
  // the nearest existing ancestor instead of reporting unverified.
  let cur = path.resolve(String(target));
  for (;;) {
    try {
      const s = await statfsFn(cur);
      return Number(s.bavail) * Number(s.bsize);
    } catch (e) {
      const parent = path.dirname(cur);
      if (e?.code !== "ENOENT" || parent === cur) throw e;
      cur = parent;
    }
  }
}
export function checkDisk({ free, deploy = false }) {
  const min = deploy ? DISK_DEPLOY_MIN_BYTES : DISK_MIN_BYTES;
  const gb = (free / 1024 ** 3).toFixed(2);
  return free >= min
    ? { leg: "disk", status: "pass", detail: `${gb} GB free (floor ${deploy ? 8 : 10} GB${deploy ? ", deploy mode" : ""})` }
    : { leg: "disk", status: "fail", detail: `${gb} GB free — under the ${deploy ? 8 : 10} GB floor; stop (§2.6)` };
}

// ── Editor-lock leg ───────────────────────────────────────────────────────
export function readLock(env = process.env) {
  try {
    const raw = fs.readFileSync(lockPath(env), "utf8");
    const rec = JSON.parse(raw);
    if (!rec || typeof rec.seat !== "string" || typeof rec.acquiredAt !== "number" || typeof rec.heartbeatAt !== "number") return null;
    return rec;
  } catch { return null; }
}
function writeLock(env, rec) {
  fs.mkdirSync(guardHome(env), { recursive: true });
  const tmp = `${lockPath(env)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 2) + "\n");
  fs.renameSync(tmp, lockPath(env)); // atomic replace: no half-read locks
}
export function lockState(rec, now) {
  if (!rec) return "free";
  if (now - rec.acquiredAt >= MAX_HOLD_MS) return "expired";   // 2 h maximum hold
  if (now - rec.heartbeatAt >= STALE_MS) return "stale";       // heartbeats stopped
  return "held";
}
export function acquireLock(env = process.env, now = Date.now()) {
  const me = seatId(env);
  const rec = readLock(env);
  const state = lockState(rec, now);
  if (state === "held" && rec.seat !== me) {
    return { ok: false, status: "blocked", detail: `editor seat held by ${rec.seat} since ${new Date(rec.acquiredAt).toISOString()} (heartbeat ${Math.round((now - rec.heartbeatAt) / 1000)}s ago)` };
  }
  const reclaimed = state === "stale" || state === "expired" ? rec : null;
  const next = state === "held" && rec.seat === me
    ? { ...rec, heartbeatAt: now }
    : { seat: me, host: os.hostname(), pid: process.pid, acquiredAt: now, heartbeatAt: now };
  writeLock(env, next);
  return { ok: true, status: reclaimed ? "reclaimed" : (state === "held" ? "renewed" : "acquired"), detail: reclaimed ? `reclaimed a ${state} lock from ${reclaimed.seat}` : `editor seat held by ${me}` };
}
export function heartbeatLock(env = process.env, now = Date.now()) {
  const me = seatId(env);
  const rec = readLock(env);
  if (!rec || rec.seat !== me) return { ok: false, status: "not-holder", detail: "this seat does not hold the editor lock" };
  if (lockState(rec, now) === "expired") return { ok: false, status: "expired", detail: "the 2 h maximum hold has elapsed; release and re-acquire" };
  writeLock(env, { ...rec, heartbeatAt: now });
  return { ok: true, status: "beat", detail: `heartbeat recorded (held ${Math.round((now - rec.acquiredAt) / 60000)} min)` };
}
export function releaseLock(env = process.env) {
  const me = seatId(env);
  const rec = readLock(env);
  if (!rec) return { ok: true, status: "free", detail: "no lock held" };
  if (rec.seat !== me) return { ok: false, status: "not-holder", detail: `the lock is held by ${rec.seat}` };
  fs.unlinkSync(lockPath(env));
  return { ok: true, status: "released", detail: "editor seat released" };
}
export function checkLock(env = process.env, now = Date.now()) {
  const me = seatId(env);
  const rec = readLock(env);
  const state = lockState(rec, now);
  if (state === "free") return { leg: "lock", status: "pass", detail: "editor seat free" };
  if (state === "held" && rec.seat === me) return { leg: "lock", status: "pass", detail: `editor seat held by this seat (${Math.round((now - rec.acquiredAt) / 60000)} min)` };
  if (state === "held") return { leg: "lock", status: "fail", detail: `editor seat held by ${rec.seat} — a second seat is blocked (§2.6)` };
  return { leg: "lock", status: "pass", detail: `previous lock ${state} (from ${rec.seat}); reclaimable on acquire` };
}

// ── Play-policy leg (the LeanPlay assertion, re-pointed) ─────────────────
// Doctrine of record (fleet log 38,880): LeanPlay is an emergency,
// menu-forced thin mode (default off; hard-false in player builds) and
// melt protection is RuntimeBudget, unconditionally on. §2.6's "must
// stay on" protected a 16 GB editor and has lost its object — a guard
// asserting LeanPlay-on would fail the correct configuration and pass
// only the emergency one. This leg asserts the pair (RuntimeBudget on
// AND LeanPlay default-off) on the two observable surfaces.
export function hostCsPath(env = process.env) {
  return env.CONCORDIA_GUARD_HOST_CS
    || new URL("../../apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/ConcordiaHost.cs", import.meta.url);
}
export function readPlayPolicy(env = process.env) {
  let src;
  try { src = fs.readFileSync(hostCsPath(env), "utf8"); }
  catch { return { state: "unverified", detail: "ConcordiaHost.cs unobserved — play policy unread" }; }
  const budgetOn = /RuntimeBudget\s*=>\s*true/.test(src)
    || /bool\s+RuntimeBudget\s*\{[^}]*?return\s+true/.test(src);
  const budgetOff = /RuntimeBudget\s*=>\s*false/.test(src)
    || /bool\s+RuntimeBudget\s*\{[^}]*?return\s+false/.test(src);
  if (budgetOff || !budgetOn) {
    return { state: "drift", detail: "RuntimeBudget is not unconditionally on in ConcordiaHost.cs — melt protection must be constant-on (doctrine 38,880)" };
  }
  if (/GetBool\(PrefForceLean,\s*true\)/.test(src)) {
    return { state: "drift", detail: "LeanPlay's editor default is true in ConcordiaHost.cs — the emergency thin mode must default off (doctrine 38,880)" };
  }
  if (!/GetBool\(PrefForceLean,\s*false\)/.test(src)) {
    return { state: "unverified", detail: "LeanPlay's editor default unobserved in ConcordiaHost.cs (no PrefForceLean default found)" };
  }
  return { state: "ok", detail: "ConcordiaHost.cs: RuntimeBudget on, LeanPlay default-off" };
}
export function readLeanState(env = process.env) {
  let raw;
  try { raw = fs.readFileSync(path.join(stillsDir(env), "last-game-still.txt"), "utf8"); }
  catch { return { state: "unverified", detail: "no still record (last-game-still.txt) — LeanPlay state unobserved" }; }
  const m = raw.match(/lean=(true|false)/i);
  if (!m) return { state: "unverified", detail: "still record carries no lean= marker" };
  return m[1].toLowerCase() === "true"
    ? { state: "on", detail: "last Play still records lean=true — the emergency thin mode was the last observed Play; the standing configuration is full content (doctrine 38,880)" }
    : { state: "off", detail: "last Play still records lean=false (full content — the standing configuration)" };
}
export function checkLeanPlay(env = process.env) {
  const policy = readPlayPolicy(env);
  if (policy.state === "drift") return { leg: "leanplay", status: "fail", detail: policy.detail };
  if (policy.state === "unverified") return { leg: "leanplay", status: "unverified", detail: policy.detail };
  const r = readLeanState(env);
  if (r.state === "off") return { leg: "leanplay", status: "pass", detail: `${policy.detail}; ${r.detail}` };
  if (r.state === "on") return { leg: "leanplay", status: "fail", detail: r.detail };
  return { leg: "leanplay", status: "unverified", detail: r.detail };
}

// ── Protected-list leg (REMAINDER — brief §0) ─────────────────────────────
export function loadProtectedPaths(env = process.env) {
  const file = env.CONCORDIA_GUARD_PROTECTED;
  if (!file) return { paths: PROTECTED_PATHS, source: "built-in" };
  const raw = fs.readFileSync(file, "utf8");
  const paths = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  return { paths, source: file };
}
export function checkProtected(env = process.env) {
  let loaded;
  try { loaded = loadProtectedPaths(env); }
  catch (e) { return { leg: "protected", status: "fail", detail: `protected list unreadable (${env.CONCORDIA_GUARD_PROTECTED}): ${e.message}` }; }
  if (!loaded.paths.length) {
    return env.CONCORDIA_GUARD_PROTECTED
      ? { leg: "protected", status: "fail", detail: `protected list ${loaded.source} names no paths — refusing to call that enforced` }
      : { leg: "protected", status: "held", detail: "protected list (brief §0) not yet supplied — leg NOT ENFORCED (P0-27 remainder); supply CONCORDIA_GUARD_PROTECTED" };
  }
  return { leg: "protected", status: "pass", detail: `${loaded.paths.length} protected paths enforced (source: ${loaded.source})` };
}

// ── The standing check ────────────────────────────────────────────────────
export async function runChecks({ env = process.env, deploy = false, now = Date.now(), statfsFn } = {}) {
  const target = env.CONCORDIA_GUARD_TARGET || guardHome(env);
  let disk;
  try { disk = checkDisk({ free: await freeBytes(target, statfsFn), deploy }); }
  catch (e) { disk = { leg: "disk", status: "unverified", detail: `free space unreadable at ${target}: ${e.message}` }; }
  const results = [disk, checkLock(env, now), checkLeanPlay(env), checkProtected(env)];
  const exit = results.some((r) => r.status === "fail") ? 1
    : results.some((r) => r.status === "unverified") ? 3 : 0;
  return { results, exit };
}

function print(results, json) {
  if (json) { console.log(JSON.stringify({ results }, null, 2)); return; }
  for (const r of results) console.log(`[${r.status.toUpperCase().padEnd(10)}] ${r.leg}: ${r.detail}`);
}

async function main(argv) {
  const cmd = argv.find((a) => !a.startsWith("--")) || "check";
  const deploy = argv.includes("--deploy");
  const json = argv.includes("--json");
  if (cmd === "check") {
    const { results, exit } = await runChecks({ deploy });
    print(results, json);
    return exit;
  }
  if (cmd === "acquire" || cmd === "heartbeat" || cmd === "release" || cmd === "status") {
    const out = cmd === "acquire" ? acquireLock() : cmd === "heartbeat" ? heartbeatLock() : cmd === "release" ? releaseLock() : null;
    if (cmd === "status") {
      const rec = readLock();
      const state = lockState(rec, Date.now());
      console.log(JSON.stringify({ state, lock: rec }, null, 2));
      return 0;
    }
    console.log(`[${out.ok ? "OK" : "REFUSED"}] ${cmd}: ${out.detail}`);
    return out.ok ? 0 : 1;
  }
  console.error("usage: guard.mjs [check [--deploy] [--json] | acquire | heartbeat | release | status]");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e); process.exit(2); });
}
