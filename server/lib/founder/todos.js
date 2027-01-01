// The founder's own to-do list. Every device they're signed in on reads the same rows, so a
// line ticked on one is ticked on all. It changes nothing outside itself, so it needs no
// Touch ID.
import crypto from "node:crypto";
import { ensureFounderSchema } from "./asks.js";

const MAX_OPEN = 200, MAX_TEXT = 200, KEEP_DONE = 86400;
const fail = (error, message) => ({ ok: false, error, message });
const shape = (r) => ({ id: r.todo_id, text: r.text, done: r.done_at !== null, at: r.made_at });

/** What's left, oldest first, then what was ticked in the last day. */
export function listTodos(db, { userId, now = Date.now() }) {
  ensureFounderSchema(db);
  return db.prepare(`SELECT * FROM founder_todos WHERE user_id = ? AND removed_at IS NULL AND (done_at IS NULL OR done_at > ?)
    ORDER BY done_at IS NOT NULL, CASE WHEN done_at IS NULL THEN made_at ELSE -done_at END, rowid`).all(userId, Math.floor(now / 1000) - KEEP_DONE).map(shape);
}

export function addTodo(db, { userId, text, now = Date.now() }) {
  ensureFounderSchema(db);
  const words = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!words) return fail("empty", "Write what you need to do first.");
  if (words.length > MAX_TEXT) return fail("too_long", `Keep it under ${MAX_TEXT} characters.`);
  const open = db.prepare("SELECT COUNT(*) AS n FROM founder_todos WHERE user_id = ? AND done_at IS NULL AND removed_at IS NULL").get(userId).n;
  if (open >= MAX_OPEN) return fail("full", `That's ${MAX_OPEN} things to do. Finish or remove some first.`);
  const row = { todo_id: `todo_${crypto.randomBytes(9).toString("hex")}`, user_id: userId, text: words, made_at: Math.floor(now / 1000), done_at: null };
  db.prepare("INSERT INTO founder_todos (todo_id, user_id, text, made_at) VALUES (@todo_id, @user_id, @text, @made_at)").run(row);
  return { ok: true, todo: shape(row) };
}

/** Tick, untick, remove or bring back. `removed: false` is the undo for a removed line. */
export function changeTodo(db, { userId, id, done, removed, now = Date.now() }) {
  ensureFounderSchema(db);
  const at = Math.floor(now / 1000);
  if (typeof done !== "boolean" && typeof removed !== "boolean") return fail("nothing_to_change", "Nothing was changed.");
  const row = db.prepare("SELECT done_at, removed_at FROM founder_todos WHERE todo_id = ? AND user_id = ?").get(String(id || ""), userId);
  if (!row) return fail("not_found", "That's not on your list any more.");
  const time = (on, was) => (typeof on === "boolean" ? (on ? at : null) : was);
  db.prepare("UPDATE founder_todos SET done_at = ?, removed_at = ? WHERE todo_id = ?").run(time(done, row.done_at), time(removed, row.removed_at), String(id));
  return { ok: true, todo: shape(db.prepare("SELECT * FROM founder_todos WHERE todo_id = ?").get(String(id))) };
}
