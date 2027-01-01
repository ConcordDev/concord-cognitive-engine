// server/lib/conkay/sculpt/index.js
//
// Shapes from scratch, for one person: start one, change it, undo, open, list,
// remove. Designing takes longer than one web request may, so `start` answers
// at once and the work goes on; `openSculpt` says how it is getting along.
// Someone else's shape reads as not found.

import crypto from "node:crypto";
import logger from "../../../logger.js";
import { defaultChat } from "../build/index.js";
import { designFromWords, CHAT_MS } from "./design.js";
import { readDesign } from "./make.js";
import { makeInWorker } from "./queue.js";
import { EXAMPLES } from "./examples.js";

const WORDS_MOST = 2000, KEEP_VERSIONS = 10, KEEP_MADE = 12, KEEP_SHAPES = 200;
/** Longer than any one step can take, and every step writes the time. Past this the server was restarted partway. */
export const STALE_S = CHAT_MS / 1000 + 300;
const no = (error, message) => ({ ok: false, error, message });
const parse = (s, or) => { try { return s ? JSON.parse(s) : or; } catch { return or; } };

// The newest few, already made, so opening one again is instant.
const ready = new Map();
function keep(key, made) { ready.delete(key); ready.set(key, made); while (ready.size > KEEP_MADE) ready.delete(ready.keys().next().value); return made; }
function madeFrom(design) {
  const key = crypto.createHash("sha256").update(JSON.stringify(design)).digest("hex"), had = ready.get(key); if (had) return Promise.resolve(keep(key, had));
  const job = makeInWorker(design).then((m) => { if (m.ok) keep(key, m); else ready.delete(key); return m; }); keep(key, job); return job;
}

const shown = (row) => {
  const late = row.status === "working" && Math.floor(Date.now() / 1000) - row.updated_at > STALE_S;
  return { id: row.id, title: row.title || null, asked: row.asked, status: late ? "stopped" : row.status, step: late ? "" : row.step, message: late ? "This stopped partway. Ask again." : row.message, updatedAt: row.updated_at };
};
const mine = (db, id, userId) => db.prepare("SELECT * FROM conkay_sculpts WHERE id = ? AND user_id = ?").get(String(id || ""), String(userId));

export const sculptExamples = () => EXAMPLES.map(({ id, title, about }) => ({ id, title, about }));

// Anyone may open these, so each is made once and kept: looking never costs a place in the queue twice.
const examplesMade = new Map();
export async function sculptExample(id) {
  const e = EXAMPLES.find((x) => x.id === id); if (!e) return no("not_found", "There's no example by that name.");
  const { design } = readDesign(e), job = examplesMade.get(e.id) ?? makeInWorker(design); examplesMade.set(e.id, job);
  const made = await job; if (!made.ok) { examplesMade.delete(e.id); }
  return made.ok ? { ok: true, sculpt: { id: null, example: e.id, title: design.title, status: "ready", asked: "", step: "", message: "", versions: 0, design, ...bits(made) } } : made;
}
const bits = ({ facts, faults, notes, checked, notChecked, joints, pieces }) => ({ facts, faults, notes, checked, notChecked, joints, pieces });

/** Start a new shape, or a change to one. Answers as soon as the work has begun; `done` settles when it ends. */
export function startSculpt(db, { userId, words, id = null, chat = null, make = madeFrom }) {
  const text = String(words ?? "").trim().slice(0, WORDS_MOST); if (!text) return no("words_required", id ? "Say what to change." : "Say what to make.");
  const now = Math.floor(Date.now() / 1000), busy = db.prepare("SELECT id FROM conkay_sculpts WHERE user_id = ? AND status = 'working' AND updated_at > ?").get(String(userId), now - STALE_S);
  if (busy) return no("already_working", "ConKay is still on your last one. It can do one at a time.");
  const before = id ? mine(db, id, userId) : null; if (id && !before) return no("not_found", "That shape isn't here any more.");
  const previous = parse(before?.design_json, null); if (id && !previous) return no("nothing_to_change", "There's nothing made here to change yet.");
  if (!id && db.prepare("SELECT COUNT(*) AS n FROM conkay_sculpts WHERE user_id = ?").get(String(userId)).n >= KEEP_SHAPES) return no("too_many", `You have ${KEEP_SHAPES} saved shapes. Remove one first.`);
  const sid = id || `shp_${crypto.randomBytes(8).toString("hex")}`;
  if (id) db.prepare("UPDATE conkay_sculpts SET status = 'working', step = ?, message = '', updated_at = unixepoch() WHERE id = ?").run("Starting", sid);
  else db.prepare("INSERT INTO conkay_sculpts (id, user_id, asked, status, step) VALUES (?, ?, ?, 'working', 'Starting')").run(sid, String(userId), text);
  const step = (s) => { db.prepare("UPDATE conkay_sculpts SET step = ?, updated_at = unixepoch() WHERE id = ? AND status = 'working'").run(s, sid); };
  const done = (async () => {
    let r;
    try { r = await designFromWords({ words: text, previous, chat: chat || (await defaultChat({ db, userId, temperature: 0.6, timeoutMs: CHAT_MS })), make, onStep: step }); } catch (e) { logger.warn?.("conkay-sculpt", "make_failed", { error: e?.message }); r = no("make_failed", "Something went wrong while making it. Try again."); }
    try {
      if (!r.ok) { db.prepare("UPDATE conkay_sculpts SET status = ?, step = '', message = ?, updated_at = unixepoch() WHERE id = ?").run(previous ? "ready" : "failed", r.message, sid); return r; }
      const row = mine(db, sid, userId); if (!row) return r; // removed while it was being made
      const versions = previous ? [...parse(row.versions_json, []), { design: previous, report: parse(row.report_json, null), before: text }].slice(-KEEP_VERSIONS) : [];
      db.prepare("UPDATE conkay_sculpts SET status = 'ready', step = '', message = '', title = ?, design_json = ?, report_json = ?, versions_json = ?, updated_at = unixepoch() WHERE id = ?")
        .run(r.design.title, JSON.stringify(r.design), JSON.stringify({ facts: r.made.facts, faults: r.made.faults }), JSON.stringify(versions), sid);
    } catch (e) { logger.warn?.("conkay-sculpt", "save_failed", { error: e?.message }); }
    return r;
  })();
  return { ok: true, id: sid, done };
}

/** A saved shape. While it's being worked on this is only how far along it is. */
export async function openSculpt(db, { userId, id }) {
  const row = mine(db, id, userId); if (!row) return no("not_found", "That shape isn't here any more.");
  const base = { ...shown(row), versions: parse(row.versions_json, []).length }, design = parse(row.design_json, null);
  if (base.status === "working" || !design) return { ok: true, sculpt: { ...base, design: null, pieces: [] } };
  const made = await madeFrom(design); return made.ok ? { ok: true, sculpt: { ...base, design, ...bits(made) } } : made;
}

export function listSculpts(db, { userId, limit = 50 }) {
  return { ok: true, sculpts: db.prepare("SELECT * FROM conkay_sculpts WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?").all(String(userId), Math.min(200, Math.max(1, Number(limit) || 50))).map((r) => ({ ...shown(r), faults: parse(r.report_json, {})?.faults?.length ?? 0, made: Boolean(r.design_json) })) };
}

/** Back to how it was before the last change. */
export function undoSculpt(db, { userId, id }) {
  const row = mine(db, id, userId); if (!row) return no("not_found", "That shape isn't here any more."); if (shown(row).status === "working") return no("already_working", "ConKay is still changing it.");
  const versions = parse(row.versions_json, []), last = versions.pop(); if (!last) return no("nothing_to_undo", "There's no change to undo.");
  db.prepare("UPDATE conkay_sculpts SET design_json = ?, title = ?, status = 'ready', message = '', report_json = ?, versions_json = ?, updated_at = unixepoch() WHERE id = ?").run(JSON.stringify(last.design), last.design.title, JSON.stringify(last.report ?? null), JSON.stringify(versions), row.id);
  return { ok: true, id: row.id };
}

export function removeSculpt(db, { userId, id }) {
  return db.prepare("DELETE FROM conkay_sculpts WHERE id = ? AND user_id = ?").run(String(id || ""), String(userId)).changes ? { ok: true, removed: String(id) } : no("not_found", "That shape isn't here any more.");
}
