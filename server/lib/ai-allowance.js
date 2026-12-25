// server/lib/ai-allowance.js
//
// The daily allowance for Concord's shared AI models. It covers every model
// call (chat, ConKay, photo reading, summaries, background work), because it is
// applied at the one checkpoint they all pass through
// (lib/ollama-request-guard.js). People using their own key never spend it.
//
//   each person       ai_allowance.person_daily_tokens
//   owner/admins      ai_allowance.staff_daily_tokens
//   signed-out        ai_allowance.signed_out_daily_tokens   (one shared pool)
//   accounts < 1 day  ai_allowance.new_accounts_daily_tokens (one shared pool, on
//                     top of the personal limit, so a pile of fresh accounts
//                     cannot drain the site)
//   all people        ai_allowance.people_daily_tokens
//   background work   ai_allowance.background_daily_tokens   (its own pool: it can
//                     never use up the people's share, or the reverse)
//   burst             ai_allowance.person_calls_per_minute
//
// A person's agents spend that person's share.
//
// Units are model tokens, weighted by how heavy the model is
// (ai_allowance.weight_*_pct). A call reserves an estimate before it starts and
// settles to what it really used, so ten calls at once cannot all slip past.
//
// Only the model limit is spent when it runs out. Everything on Concord that
// does not need a model keeps working, and the message says so.
//
// Counters live in ai_usage_daily (migration 525). Limits are admin settings
// read on every check. If the allowance cannot be checked, the call is refused.

import Database from "better-sqlite3";
import { getSetting, dayKey } from "./ai-cost-settings.js";

const SCOPE = "ai_allowance";
const FEATURE_SCOPE = "ai_allowance_feature";
const MINUTE_SCOPE = "ai_allowance_minute";
const STAFF = new Set(["owner", "admin", "founder", "sovereign"]);
const PEOPLE = "*people";
const BACKGROUND = "*background";
const SIGNED_OUT = "*signed-out";
const NEW_ACCOUNTS = "*new-accounts";
const IMAGE_TOKENS = 1500;
const MAX_RESERVED_ANSWER = 2000;

let _db = null;
let _path = null;

/**
 * Tell this process where to count. `db` is a writable handle; processes that
 * only hold a read-only one (workers, read replicas) pass `dbPath` and a small
 * handle of their own is opened on first use. With neither, nothing is metered
 * (one-off scripts that never boot the server).
 */
export function configureAiAllowance({ db = null, dbPath = null } = {}) {
  _db = db;
  _path = dbPath && dbPath !== ":memory:" ? dbPath : null;
}
export function aiAllowanceConfigured() { return Boolean(_db || _path); }

export function aiAllowanceDb() {
  if (_db) return _db;
  if (!_path) return null;
  const db = new Database(_path, { fileMustExist: true });
  db.pragma("busy_timeout = 2000");
  return (_db = db);
}

function msUntilReset(ts) {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - ts;
}

const STILL_WORKS = "Everything else on Concord still works: every app is yours to use without AI. AI is a bonus here, the creativity is still in your hands.";
const OWN_KEY = "Want AI back now? Add your own AI key in Settings > Brains.";
const MESSAGES = {
  ai_allowance_person: `You've used today's free AI. ${STILL_WORKS} Your AI resets at 00:00 UTC. ${OWN_KEY}`,
  ai_allowance_signed_out: `Today's free AI for visitors is used up. ${STILL_WORKS} It resets at 00:00 UTC, or sign in to get your own daily amount.`,
  ai_allowance_site: `Concord's free AI is used up for everyone today. ${STILL_WORKS} It resets at 00:00 UTC. ${OWN_KEY}`,
  ai_allowance_burst: "That's a lot of AI requests at once. Give it a minute and try again. The rest of Concord isn't affected.",
  ai_allowance_background: "Background AI has used its share for now. More is released every hour.",
  ai_allowance_unavailable: "Concord can't check your AI allowance right now, so AI is paused for a moment. The rest of Concord isn't affected.",
};

function refusal(error, ts) {
  const retryAfterMs = error === "ai_allowance_burst" ? 60_000 - (ts % 60_000)
    : error === "ai_allowance_unavailable" ? 60_000
    : error === "ai_allowance_background" ? 3_600_000 - (ts % 3_600_000) : msUntilReset(ts);
  return { ok: false, error, message: MESSAGES[error], retryAfterMs };
}

/** Which pools a caller draws on. Ids that are not accounts (citizens, "system") are background work. */
function poolsFor(db, caller, ts) {
  if (!caller) return background(db, ts);
  if (caller.userId === "anon") {
    return { kind: "signed_out", key: SIGNED_OUT, error: "ai_allowance_signed_out", cap: getSetting(db, "ai_allowance.signed_out_daily_tokens"), shared: [people(db)] };
  }
  const byId = db.prepare("SELECT * FROM users WHERE id = ?");
  const self = byId.get(caller.userId);
  // A person's agent spends that person's share (lib/agent-accounts.js).
  const user = self?.agent_owner_id ? byId.get(self.agent_owner_id) : self;
  if (!user) return background(db, ts);
  const staff = STAFF.has(String(user.role || ""));
  const shared = [people(db)];
  const created = Date.parse(user.created_at || "") || (Number(user.created_at) || 0) * 1000;
  if (!staff && created && ts - created < 86_400_000) {
    shared.push({ key: NEW_ACCOUNTS, cap: getSetting(db, "ai_allowance.new_accounts_daily_tokens") });
  }
  return { kind: "person", staff, key: user.id, error: "ai_allowance_person", cap: getSetting(db, staff ? "ai_allowance.staff_daily_tokens" : "ai_allowance.person_daily_tokens"), shared };
}
const SEEN = "person_last_seen_ms";
/** For lib/presence-idle.js: account columns, and the last time a person was here, shared through the database. */
export const peopleFromDb = () => ({
  lookup: (id) => { try { return aiAllowanceDb()?.prepare("SELECT * FROM users WHERE id = ?").get(id); } catch { return null; } },
  store: {
    get: () => { try { return Number(aiAllowanceDb()?.prepare("SELECT value_json FROM ai_cost_settings WHERE key = ?").get(SEEN)?.value_json) || 0; } catch { return 0; } },
    set: (at) => { try { aiAllowanceDb()?.prepare("INSERT INTO ai_cost_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = unixepoch()").run(SEEN, String(at)); } catch { /* this process still knows */ } },
  },
});

/** Is nobody waiting for this call? Same rule as the pools: no caller, or an id that is no account. */
export function isBackgroundAiCall(caller) {
  if (!caller) return true;
  if (caller.userId === "anon") return false;
  try { return !aiAllowanceDb()?.prepare("SELECT 1 FROM users WHERE id = ?").get(caller.userId); } catch { return false; }
}
const people = (db) => ({ key: PEOPLE, cap: getSetting(db, "ai_allowance.people_daily_tokens") });
// Background work never rests, so its share is released evenly through the day,
// an hour's worth at a time; otherwise it is gone soon after midnight and the
// citizens are silent until the next one. Unused hours carry over.
const background = (db, ts) => ({
  kind: "background", key: BACKGROUND, error: "ai_allowance_background", shared: [],
  cap: Math.ceil((getSetting(db, "ai_allowance.background_daily_tokens") * (new Date(ts).getUTCHours() + 1)) / 24),
});

const usedBy = (db, key, day) => db.prepare("SELECT tokens FROM ai_usage_daily WHERE scope = ? AND subject = ? AND day = ?").get(SCOPE, key, day)?.tokens || 0;

function add(db, scope, subject, day, { calls = 0, tokens = 0, refused = 0 }) {
  db.prepare(`INSERT INTO ai_usage_daily (scope, subject, day, calls, tokens, refused) VALUES (?, ?, ?, ?, MAX(0, ?), ?)
    ON CONFLICT(scope, subject, day) DO UPDATE SET calls = calls + excluded.calls, tokens = MAX(0, tokens + ?), refused = refused + excluded.refused`)
    .run(scope, subject, day, calls, tokens, refused, tokens);
}

/** One write transaction shared by every process; joins one already open on this handle. */
function locked(db, fn) {
  return db.inTransaction ? fn() : db.transaction(fn).immediate();
}

function minuteCalls(db, key, ts) {
  const minute = new Date(ts).toISOString().slice(0, 16);
  db.prepare("DELETE FROM ai_usage_daily WHERE scope = ? AND day < ?").run(MINUTE_SCOPE, minute);
  add(db, MINUTE_SCOPE, key, minute, { calls: 1 });
  return db.prepare("SELECT calls FROM ai_usage_daily WHERE scope = ? AND subject = ? AND day = ?").get(MINUTE_SCOPE, key, minute).calls;
}

/** Tokens a request will need: its prompt, its pictures, and a fair-sized answer. */
export function estimateTokens(body) {
  let chars = 0;
  let images = Array.isArray(body?.images) ? body.images.length : 0;
  for (const m of Array.isArray(body?.messages) ? body.messages : []) {
    chars += typeof m?.content === "string" ? m.content.length : 0;
    if (Array.isArray(m?.images)) images += m.images.length;
  }
  for (const s of [body?.prompt, body?.system]) if (typeof s === "string") chars += s.length;
  if (body?.tools) chars += JSON.stringify(body.tools).length;
  const answer = Number(body?.options?.num_predict);
  return Math.ceil(chars / 4) + images * IMAGE_TOKENS + (answer > 0 ? Math.min(answer, MAX_RESERVED_ANSWER) : 800);
}

const WEIGHTED = new Set(["subconscious", "utility", "repair"]);
function weigh(db, slot, tokens) {
  const pct = WEIGHTED.has(slot) ? getSetting(db, `ai_allowance.weight_${slot}_pct`) : 100;
  return Math.ceil((Math.max(0, Number(tokens) || 0) * pct) / 100);
}

/**
 * Reserve room for one model call.
 * @returns {{ok:true, settle:(actualTokens:number)=>void} | {ok:false, error, message, retryAfterMs}}
 */
export function reserveAiCall({ caller = null, slot = "conscious", estimate = 0, subsystem = null, ts = Date.now() }) {
  let db;
  try {
    db = aiAllowanceDb();
    if (!db) return { ok: true, settle() {} };
    const day = dayKey(ts);
    const held = weigh(db, slot, estimate);
    const feature = `${caller && !subsystem ? "" : "background:"}${subsystem || caller?.feature || slot}`;
    const out = locked(db, () => {
      const p = poolsFor(db, caller, ts);
      let error = null;
      if (p.kind === "person" && minuteCalls(db, p.key, ts) > getSetting(db, "ai_allowance.person_calls_per_minute")) error = "ai_allowance_burst";
      // A person with anything left gets their answer, even if the estimate is
      // a little over; the shared pools are hard ceilings.
      else if (usedBy(db, p.key, day) + (p.kind === "person" ? 0 : held) >= p.cap) error = p.error;
      else if (p.shared.some((s) => usedBy(db, s.key, day) + held > s.cap)) error = "ai_allowance_site";
      const keys = [p.key, ...p.shared.map((s) => s.key)];
      if (error) { add(db, SCOPE, p.key, day, { refused: 1 }); return { error }; }
      for (const k of keys) add(db, SCOPE, k, day, { calls: 1, tokens: held });
      add(db, FEATURE_SCOPE, feature, day, { calls: 1, tokens: held });
      return { keys };
    });
    if (out.error) return refusal(out.error, ts);
    let done = false;
    return {
      ok: true,
      settle(actual) {
        if (done) return;
        done = true;
        try {
          const delta = weigh(db, slot, actual) - held;
          if (!delta) return;
          locked(db, () => {
            for (const k of out.keys) add(db, SCOPE, k, day, { tokens: delta });
            add(db, FEATURE_SCOPE, feature, day, { tokens: delta });
          });
        } catch { /* the reservation stands */ }
      },
    };
  } catch {
    return refusal("ai_allowance_unavailable", ts);
  }
}

/** A refusal if this caller has nothing left, else null. Spends nothing; lets a screen explain before it calls. */
export function aiAllowanceSpent(db, caller, ts = Date.now()) {
  if (!aiAllowanceConfigured()) return null;
  try {
    const day = dayKey(ts);
    const p = poolsFor(db, caller, ts);
    if (usedBy(db, p.key, day) >= p.cap) return refusal(p.error, ts);
    if (p.shared.some((s) => usedBy(db, s.key, day) >= s.cap)) return refusal("ai_allowance_site", ts);
    return null;
  } catch {
    return refusal("ai_allowance_unavailable", ts);
  }
}

/** What one person sees: how much of today's AI is left. */
export function aiAllowanceFor(db, userId, ts = Date.now()) {
  const day = dayKey(ts);
  const p = poolsFor(db, { userId: userId || "anon" }, ts);
  const spent = aiAllowanceSpent(db, { userId: userId || "anon" }, ts);
  const used = usedBy(db, p.key, day);
  const left = p.cap > 0 ? Math.max(0, 1 - used / p.cap) : 0;
  return {
    percentLeft: spent ? 0 : Math.max(1, Math.round(left * 100)),
    out: Boolean(spent),
    message: spent?.message || null,
    resetsAt: new Date(ts + msUntilReset(ts)).toISOString(),
  };
}

/** The admin view: pools, biggest users and features today. */
export function aiAllowanceUsage(db, ts = Date.now()) {
  const day = dayKey(ts);
  const pool = (key, setting) => {
    const r = db.prepare("SELECT calls, tokens, refused FROM ai_usage_daily WHERE scope = ? AND subject = ? AND day = ?").get(SCOPE, key, day) || { calls: 0, tokens: 0, refused: 0 };
    return { ...r, limit: getSetting(db, setting) };
  };
  return {
    day,
    resetsAt: new Date(ts + msUntilReset(ts)).toISOString(),
    pools: {
      people: pool(PEOPLE, "ai_allowance.people_daily_tokens"),
      background: pool(BACKGROUND, "ai_allowance.background_daily_tokens"),
      signedOut: pool(SIGNED_OUT, "ai_allowance.signed_out_daily_tokens"),
      newAccounts: pool(NEW_ACCOUNTS, "ai_allowance.new_accounts_daily_tokens"),
    },
    people: db.prepare(`SELECT u.username, a.calls, a.tokens, a.refused FROM ai_usage_daily a JOIN users u ON u.id = a.subject
      WHERE a.scope = ? AND a.day = ? ORDER BY a.tokens DESC LIMIT 25`).all(SCOPE, day),
    features: db.prepare("SELECT subject AS feature, calls, tokens FROM ai_usage_daily WHERE scope = ? AND day = ? ORDER BY tokens DESC LIMIT 25").all(FEATURE_SCOPE, day),
  };
}

const PROMPT_COUNT = /"prompt_eval_count"\s*:\s*(\d+)/g;
const ANSWER_COUNT = /"eval_count"\s*:\s*(\d+)/g;
const last = (re, s) => { let v = null; for (const m of s.matchAll(re)) v = Number(m[1]); return v; };

/** Tokens the model reported, or null when it reported none. */
export function reportedTokens(text) {
  const a = last(PROMPT_COUNT, text);
  const b = last(ANSWER_COUNT, text);
  return a === null && b === null ? null : (a || 0) + (b || 0);
}

/**
 * Hand the model's response on unchanged and settle when it has been read. An
 * answer cut off part-way settles to its prompt plus what was received; a
 * response nobody reads keeps its reservation.
 */
export function meterResponse(res, reservation, promptTokens = 0) {
  if (!res?.ok) { reservation.settle(0); return res; }
  if (!(res instanceof Response) || !res.body) {
    if (typeof res.json === "function") {
      const json = res.json.bind(res);
      res.json = async () => {
        const j = await json();
        const n = (Number(j?.prompt_eval_count) || 0) + (Number(j?.eval_count) || 0);
        if (n) reservation.settle(n);
        return j;
      };
    }
    return res;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let tail = "";
  let bytes = 0;
  const finish = () => reservation.settle(reportedTokens(tail) ?? promptTokens + Math.ceil(bytes / 4));
  const body = new ReadableStream({
    async pull(c) {
      try {
        const { done, value } = await reader.read();
        if (done) { finish(); c.close(); return; }
        bytes += value.byteLength;
        tail = (tail + decoder.decode(value, { stream: true })).slice(-4096);
        c.enqueue(value);
      } catch (err) { finish(); c.error(err); }
    },
    cancel(reason) { finish(); return reader.cancel(reason); },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
