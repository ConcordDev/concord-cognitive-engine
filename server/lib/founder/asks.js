// Everything the founder's screens can change goes through here, one way only:
//
//   ask     -> the server works out exactly what would happen and writes it down
//   approve -> a Touch ID that answers that one ask; the server looks again, and if anything
//              it said has changed since, nothing runs
//
// What runs is what was written down, never what the browser sends the second time. An ask
// lasts two minutes and works once. The same rows are the record of what was done.
import crypto from "node:crypto";
import { ACTIONS } from "./actions.js";
import { checkNewDevice, checkTouch, hashOf, newChallenge } from "./touch.js";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS founder_devices (
    device_id  TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    public_key TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    added_at   INTEGER NOT NULL,
    used_at    INTEGER
  );
  CREATE TABLE IF NOT EXISTS founder_asks (
    ask_id         TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    action         TEXT NOT NULL,
    input_json     TEXT NOT NULL,
    title          TEXT NOT NULL,
    lines_json     TEXT NOT NULL,
    challenge_hash TEXT NOT NULL,
    status         TEXT NOT NULL CHECK (status IN ('asked', 'running', 'done', 'failed', 'cancelled')),
    said           TEXT,
    undo_json      TEXT,
    device_id      TEXT,
    asked_at       INTEGER NOT NULL,
    expires_at     INTEGER NOT NULL,
    decided_at     INTEGER,
    finished_at    INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_founder_asks_when ON founder_asks(asked_at);
  CREATE TABLE IF NOT EXISTS founder_todos (
    todo_id    TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    text       TEXT NOT NULL,
    made_at    INTEGER NOT NULL,
    done_at    INTEGER,
    removed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_founder_todos_user ON founder_todos(user_id, removed_at, done_at);
`;
const ready = new WeakSet();
export function ensureFounderSchema(db, { force = false } = {}) {
  if (ready.has(db) && !force) return;
  db.exec(SCHEMA);
  ready.add(db);
}
export const forgetFounderSchema = (db) => ready.delete(db);

const ASK_LASTS = 120;
const sec = (ctx) => Math.floor((ctx.now ? ctx.now() : Date.now()) / 1000);
const fail = (error, message) => ({ ok: false, error, message });
const EXPIRED = fail("ask_over", "That took too long or was already used. Start again.");

export const devices = (db, userId) => { ensureFounderSchema(db); return db.prepare("SELECT device_id, name, added_at, used_at FROM founder_devices WHERE user_id = ? ORDER BY added_at").all(userId); };

function write(ctx, { action, input, title, lines, status = "asked" }) {
  const challenge = newChallenge();
  const ask_id = `ask_${crypto.randomBytes(12).toString("hex")}`;
  const now = sec(ctx);
  // An ask nobody answered is not a record of anything.
  ctx.db.prepare("DELETE FROM founder_asks WHERE status IN ('asked', 'cancelled') AND asked_at < ?").run(now - 86400);
  ctx.db.prepare(`INSERT INTO founder_asks (ask_id, user_id, action, input_json, title, lines_json, challenge_hash, status, asked_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ask_id, ctx.userId, action, JSON.stringify(input), title, JSON.stringify(lines), hashOf(challenge), status, now, now + ASK_LASTS);
  return { ask_id, challenge, expires_at: now + ASK_LASTS };
}

/** Work out what an action would do, and write it down for a Touch ID to approve. */
export async function ask(ctx, action, input) {
  ensureFounderSchema(ctx.db);
  const known = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
  if (!known) return fail("unknown_action", "There's no such action.");
  const mine = devices(ctx.db, ctx.userId);
  if (!mine.length) return fail("no_device", "Turn on Touch ID first. It's on the System screen.");
  const plan = await known.plan(ctx, input && typeof input === "object" ? input : {});
  if (!plan.ok) return plan;
  const { title, lines, button } = plan;
  return { ok: true, title, lines, button, devices: mine.map((d) => d.device_id), ...write(ctx, { action, input: plan.input, title, lines }) };
}

export function cancel(ctx, askId) {
  ensureFounderSchema(ctx.db);
  ctx.db.prepare("UPDATE founder_asks SET status = 'cancelled', decided_at = ? WHERE ask_id = ? AND user_id = ? AND status = 'asked'").run(sec(ctx), String(askId || ""), ctx.userId);
  return { ok: true };
}

const open = (ctx, askId) => ctx.db.prepare("SELECT * FROM founder_asks WHERE ask_id = ? AND user_id = ? AND status = 'asked' AND expires_at > ?").get(String(askId || ""), ctx.userId, sec(ctx));
/** Only one request can take an ask, and only once. */
const take = (ctx, askId, deviceId) => ctx.db.prepare("UPDATE founder_asks SET status = 'running', device_id = ?, decided_at = ? WHERE ask_id = ? AND status = 'asked' AND expires_at > ?")
  .run(deviceId, sec(ctx), askId, sec(ctx)).changes === 1;
const close = (ctx, askId, status, said, undo = null) => ctx.db.prepare("UPDATE founder_asks SET status = ?, said = ?, undo_json = ?, finished_at = ? WHERE ask_id = ?")
  .run(status, String(said || "").slice(0, 500), undo ? JSON.stringify(undo) : null, sec(ctx), askId);

/** Check the touch, look again, then do exactly what was written down. */
export async function approve(ctx, askId, credential) {
  ensureFounderSchema(ctx.db);
  const row = open(ctx, askId);
  if (!row || row.action === "device_first") return EXPIRED;
  const device = ctx.db.prepare("SELECT * FROM founder_devices WHERE device_id = ? AND user_id = ?").get(String(credential?.id || ""), ctx.userId);
  if (!device) return fail("unknown_device", "This device isn't set up for approvals.");
  let count;
  try { count = checkTouch(credential, device, { challengeHash: row.challenge_hash, origins: ctx.origins }); } catch (err) {
    ctx.log?.("warn", "founder_touch_refused", { action: row.action, why: err.message });
    return fail("touch_refused", "That Touch ID didn't check out. Nothing was done.");
  }
  if (!take(ctx, row.ask_id, device.device_id)) return EXPIRED;
  ctx.db.prepare("UPDATE founder_devices SET count = ?, used_at = ? WHERE device_id = ?").run(count, sec(ctx), device.device_id);

  const action = ACTIONS[row.action];
  const input = JSON.parse(row.input_json);
  let again;
  try { again = await action.plan(ctx, input); } catch { again = fail("look_again_failed", "I couldn't check it a second time. Nothing was done."); }
  if (!again.ok || JSON.stringify(again.lines) !== row.lines_json) {
    const why = again.ok ? "Something changed since you looked. Nothing was done. Open it again to see what's new." : again.message;
    close(ctx, row.ask_id, "failed", why);
    return fail(again.ok ? "changed" : again.error, why);
  }
  let result;
  try { result = await action.run({ ...ctx, askId: row.ask_id }, input); } catch (err) {
    ctx.log?.("error", "founder_action_failed", { action: row.action, error: err?.message });
    result = { ok: false, error: "action_failed", message: action.unsure || "That didn't work, and nothing was changed. Try again." };
  }
  // `shown` is for the screen this once: a new key, a private link. It is never written down.
  close(ctx, row.ask_id, result.ok ? "done" : "failed", result.message, result.ok ? result.undo : null);
  return { ok: result.ok, ...(result.ok ? {} : { error: result.error }), message: result.message, ...(result.shown ? { shown: result.shown } : {}) };
}

// ── Devices ─────────────────────────────────────────────────────────────────

/**
 * Start adding a device. The first needs the password and two-step code, checked by the route
 * (`proved`). After that only a Touch ID from a device already here can add another: that gives
 * a code (`ticket`), typed on the new one within five minutes. Only its hash is kept.
 */
export function startDevice(ctx, { proved = false, ticket = null } = {}) {
  ensureFounderSchema(ctx.db);
  const mine = devices(ctx.db, ctx.userId);
  const allowed = mine.length
    ? ctx.db.prepare("UPDATE founder_asks SET input_json = '{\"used\":true}' WHERE input_json = ? AND user_id = ? AND action = 'device_add' AND status = 'done' AND finished_at > ?")
      .run(JSON.stringify({ code: hashOf(String(ticket || "").replace(/\D/g, "")) }), ctx.userId, sec(ctx) - 300).changes === 1
    : proved;
  if (!allowed) return fail("not_allowed", mine.length ? "That code isn't right, or it ran out. Get a new one on a device that's already set up." : "Your password or code didn't match.");
  const made = write(ctx, { action: "device_first", input: {}, title: "Set up Touch ID on a device", lines: [] });
  return { ok: true, ...made, user: { id: Buffer.from(ctx.userId).toString("base64url"), name: ctx.username }, known: mine.map((d) => d.device_id) };
}

/** Finish adding a device, from what its browser sent. */
export function finishDevice(ctx, askId, credential, name) {
  ensureFounderSchema(ctx.db);
  const row = open(ctx, askId);
  if (!row || row.action !== "device_first") return EXPIRED;
  let device;
  try { device = checkNewDevice(credential, { challengeHash: row.challenge_hash, origins: ctx.origins }); } catch (err) {
    ctx.log?.("warn", "founder_device_refused", { why: err.message });
    return fail("touch_refused", "That Touch ID didn't check out. This device wasn't added.");
  }
  const label = String(name || "").replace(/[^\p{L}\p{N} .,'’()-]/gu, "").trim().slice(0, 60) || "This device";
  const done = ctx.db.transaction(() => {
    if (!take(ctx, row.ask_id, device.id)) return false;
    if (ctx.db.prepare("SELECT 1 FROM founder_devices WHERE device_id = ?").get(device.id)) return false;
    ctx.db.prepare("INSERT INTO founder_devices (device_id, user_id, name, public_key, count, added_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(device.id, ctx.userId, label, device.public_key, device.count, sec(ctx));
    close(ctx, row.ask_id, "done", `${label} can now approve actions.`);
    return true;
  })();
  return done ? { ok: true, message: `${label} can now approve actions.` } : EXPIRED;
}

/** What was done, newest first. One still running after ten minutes was cut off partway. */
export function history(ctx, limit = 50) {
  ensureFounderSchema(ctx.db);
  return ctx.db.prepare("SELECT * FROM founder_asks WHERE user_id = ? AND status IN ('running', 'done', 'failed') ORDER BY asked_at DESC, rowid DESC LIMIT ?").all(ctx.userId, limit).map((r) => {
    const cutOff = r.status === "running" && sec(ctx) - r.decided_at > 600;
    const undo = r.undo_json && JSON.parse(r.undo_json);
    return {
      id: r.ask_id, title: r.title, lines: JSON.parse(r.lines_json), at: r.decided_at, status: cutOff ? "unclear" : r.status,
      said: cutOff ? "This was cut off partway. Check whether it happened before trying again." : r.said,
      undo: undo && !ctx.db.prepare("SELECT 1 FROM founder_asks WHERE action = ? AND input_json = ? AND status = 'done' AND decided_at >= ? AND rowid > (SELECT rowid FROM founder_asks WHERE ask_id = ?)").get(undo.action, JSON.stringify(undo.input), r.decided_at, r.ask_id) ? undo : null,
    };
  });
}
