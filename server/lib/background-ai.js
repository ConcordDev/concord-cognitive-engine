// server/lib/background-ai.js
//
// How much AI Concord may use when nobody asked for it: citizens talking,
// dreaming and observing, NPC goals, quality checks, autogen. Every model call
// passes lib/ai-checkpoint.js; one that no person is waiting for is asked here
// first. A person's own request is never refused here.
//
//   CONCORD_BACKGROUND_AI = off | idle | normal   (default: normal)
//     normal  full pace while somebody real is using Concord, idle when not
//     idle    always the slow trickle
//     off     no background model calls at all
//   CONCORD_BACKGROUND_AI_ACTIVE_MINUTES   how long after someone's last request they count as here (10)
//   CONCORD_BACKGROUND_AI_PER_HOUR         calls per subsystem per hour at full pace (60)
//   CONCORD_BACKGROUND_AI_CAPS             per subsystem, e.g. "communication:20,dream:5" (0 stops one)
//   CONCORD_BACKGROUND_AI_IDLE_PER_HOUR    calls per hour for everything together when idle (6)
//   CONCORD_BACKGROUND_SPAN_SAMPLE         share of background calls that leave a full telemetry row (0.01)
//
// A model that keeps answering 404 or 5xx, or doesn't answer, is left alone:
// 5 minutes after three failures in a row, doubling to 6 hours, with one try
// each time it comes back. Anyone's successful call brings it back at once.
//
// Until configureBackgroundAi() runs (scripts, unit tests) nothing is limited.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

const HOUR = 3_600_000;
const LEVELS = new Set(["off", "idle", "normal"]);
const FAILS_TO_STOP = 3;
const FIRST_WAIT = 5 * 60_000;
const LONGEST_WAIT = 6 * HOUR;

const storage = new AsyncLocalStorage();
let _here = null;
let _fixed = null;
let _since = Date.now();
const _recent = new Map(); // subsystem -> times admitted in the last hour. Names come from code; capped below.
const _counts = new Map(); // subsystem -> { admitted, refused: { reason: n } } since boot
const _dead = new Map(); // target -> { fails, until, wait, status }. One per model and path; capped below.

const num = (name, fallback) => {
  const raw = process.env[name], n = Number(raw);
  return raw === undefined || raw === "" || !Number.isFinite(n) || n < 0 ? fallback : n;
};

/** Start limiting. `peopleHere(ms)`: has a real person used Concord in the last ms? */
export function configureBackgroundAi({ peopleHere = null } = {}) { _here = peopleHere; _since = Date.now(); }

/** A worker thread can't see who is online, so the main thread sends it the level. */
export function setBackgroundAiLevel(level) { _fixed = LEVELS.has(level) ? level : null; }

export function backgroundAiSetting() {
  const v = String(process.env.CONCORD_BACKGROUND_AI || "normal").trim().toLowerCase();
  if (["0", "false", "none"].includes(v)) return "off";
  return LEVELS.has(v) ? v : "idle"; // a typo must not mean full pace
}

/** The pace right now, or null when nothing is limited in this process. */
export function backgroundAiLevel() {
  if (_fixed) return _fixed;
  if (!_here) return null;
  const setting = backgroundAiSetting();
  return setting === "normal" && !_here(num("CONCORD_BACKGROUND_AI_ACTIVE_MINUTES", 10) * 60_000) ? "idle" : setting;
}

export function subsystemCap(name) {
  for (const pair of String(process.env.CONCORD_BACKGROUND_AI_CAPS || "").split(",")) {
    const [k, v] = pair.split(":");
    if (k?.trim() === name && v?.trim() && Number(v) >= 0) return Number(v);
  }
  return num("CONCORD_BACKGROUND_AI_PER_HOUR", 60);
}

/** Name the work this is done for. The outermost name is kept unless `inner` says it knows better. */
export function runAsBackground(subsystem, fn, { inner = false, admitted = false } = {}) {
  const now = storage.getStore();
  return storage.run({ subsystem: (!inner && now?.subsystem) || String(subsystem).slice(0, 60), admitted: admitted || now?.admitted === true }, fn);
}
/** "emergent:em_12:dream" -> "dream"; "world:npc:dialogue" -> "world:npc:dialogue"; ids are dropped. */
export function subsystemOf(callerId) {
  const parts = String(callerId || "").split(":");
  if (parts[0] === "emergent" && parts[2]) return parts[2];
  return parts.filter((p) => /^[a-z][a-z-]*$/i.test(p)).slice(0, 3).join(":") || null;
}
export const currentSubsystem = () => storage.getStore()?.subsystem || null;

const lastHour = (name, ts) => { const kept = (_recent.get(name) || []).filter((t) => ts - t < HOUR); _recent.set(name, kept); return kept; };
function count(name, reason) {
  if (!_counts.has(name) && _counts.size >= 200) name = "other";
  const c = _counts.get(name) || { admitted: 0, refused: {} };
  if (reason) c.refused[reason] = (c.refused[reason] || 0) + 1; else c.admitted++;
  _counts.set(name, c);
}

function verdict(name, ts) {
  const level = backgroundAiLevel();
  if (!level) return null;
  if (level === "off") return "off";
  if (lastHour(name, ts).length >= subsystemCap(name)) return "subsystem_cap";
  if (level === "idle") {
    let all = 0; for (const k of _recent.keys()) all += lastHour(k, ts).length;
    // An hour's worth of full pace just before everyone left must not block the trickle for ever, only until it ages out.
    if (all >= num("CONCORD_BACKGROUND_AI_IDLE_PER_HOUR", 6)) return "nobody_here";
  }
  return null;
}

/** Would a call be allowed? Spends nothing; lets work stop before it writes tasks or prompts. */
export const backgroundAiRefusal = (subsystem, ts = Date.now()) => verdict(subsystem, ts);

/** Whether any background work is worth starting (its own caps still apply). */
export const backgroundAiOpen = (ts = Date.now()) => verdict("", ts) === null;

/** Admit one background call. Later steps of work already under way are counted, not refused. */
export function admitBackgroundAi(subsystem, ts = Date.now()) {
  if (!backgroundAiLevel()) return { ok: true };
  if (!_recent.has(subsystem) && _recent.size >= 200) subsystem = "other";
  const reason = storage.getStore()?.admitted ? null : verdict(subsystem, ts);
  count(subsystem, reason);
  if (reason) return { ok: false, reason };
  lastHour(subsystem, ts).push(ts);
  return { ok: true };
}

/** When a stopped target may be tried again (ms from now), or null when it may be called now. */
export function targetStopped(target, ts = Date.now()) {
  const d = _dead.get(target);
  if (!d || d.fails < FAILS_TO_STOP) return null;
  if (ts < d.until) return d.until - ts;
  d.until = ts + d.wait; // this caller is the one try; the rest keep waiting
  return null;
}

/** Did the checkpoint tell this background call to wait? */
export const isHeldBack = (error) => error === "background_ai_paused" || error === "model_left_alone";

/** What a call to `target` came back with. 0 = no answer. */
export function noteTarget(target, status, ts = Date.now()) {
  const failed = status === 0 || status === 404 || status >= 500;
  if (!failed) { if (status < 400) _dead.delete(target); return; }
  if (!_dead.has(target) && _dead.size >= 200) _dead.delete(_dead.keys().next().value);
  const d = _dead.get(target) || { fails: 0, wait: 0, until: 0 };
  d.fails++; d.status = status || 503;
  if (d.fails >= FAILS_TO_STOP) { d.wait = Math.min(LONGEST_WAIT, d.wait ? d.wait * 2 : FIRST_WAIT); d.until = ts + d.wait; }
  _dead.set(target, d);
}

/** Whether this background call leaves full telemetry rows, and how many calls each stands for. Every row of one call gets the same answer. */
export function sampleBackgroundRow(callId) {
  const share = Math.min(1, num("CONCORD_BACKGROUND_SPAN_SAMPLE", 0.01));
  const spot = createHash("sha1").update(String(callId)).digest().readUInt32BE(0) / 2 ** 32;
  return { keep: spot < share, oneIn: share > 0 ? Math.max(1, Math.round(1 / share)) : 0 };
}

/** For the admin page: the pace, who is spending it, and what is being left alone. */
export function backgroundAiStatus(ts = Date.now()) {
  const subsystems = {};
  for (const [k, c] of _counts) subsystems[k] = { ...c, lastHour: lastHour(k, ts).length, capPerHour: subsystemCap(k) };
  return {
    setting: backgroundAiSetting(), level: backgroundAiLevel(), since: new Date(_since).toISOString(), subsystems,
    leftAlone: [..._dead].filter(([, d]) => d.fails >= FAILS_TO_STOP).map(([target, d]) => ({ target, status: d.status, fails: d.fails, nextTry: new Date(d.until).toISOString() })),
  };
}

export function _resetBackgroundAiForTest() { _here = null; _fixed = null; _recent.clear(); _counts.clear(); _dead.clear(); }
