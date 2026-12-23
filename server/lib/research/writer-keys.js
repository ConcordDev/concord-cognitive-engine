// server/lib/research/writer-keys.js
//
// The key someone pastes into the Word or Google Docs tool. It can list their
// library and write citations, and nothing else: it can't change the library,
// spend, message or sign in. Stored as a hash; shown once.
import crypto from "node:crypto";
import { actionsFor } from "./act.js";

export const WRITER_PREFIX = "crw_";
const MAY = new Set(["reference-list", "collection-list", "cite-styles", "cite-document"]);
const MOST = 10;
const hash = (key) => crypto.createHash("sha256").update(key).digest("hex"); // 256 random bits: nothing to guess slowly

/**
 * Who a key belongs to, if this request is one the key may make.
 * @returns {{ userId: string } | { status: number, error: string }}
 */
export function writerKeyUser(db, key, req) {
  const row = db?.prepare("SELECT id, user_id FROM research_writer_keys WHERE key_hash = ?").get(hash(key));
  if (!row) return { status: 401, error: "This key doesn’t work any more. Make a new one in Research." };
  const b = req.body && typeof req.body === "object" ? req.body : {};
  // Both names a lens call can go by must agree, so one can't be checked and the other run.
  const names = [b.action, b.name].filter((x) => x !== undefined && x !== null);
  const fine = req.method === "POST" && (req.originalUrl || req.url || "").split("?")[0] === "/api/lens/run" && b.domain === "research" && names.length > 0 && names.every((n) => typeof n === "string" && MAY.has(n));
  if (!fine) return { status: 403, error: "This key can only read your Research library and write citations." };
  db.prepare("UPDATE research_writer_keys SET last_used_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  return { userId: row.user_id };
}

export function registerWriterKeys(register, h) {
  const act = actionsFor(register, h);
  const list = (ctx, me) => ctx.db.prepare("SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM research_writer_keys WHERE user_id = ? ORDER BY created_at DESC").all(me);
  act("writer-keys", (_s, me, _p, ctx) => ({ keys: list(ctx, me) }));
  act("writer-key-create", (_s, me, p, ctx) => {
    if (list(ctx, me).length >= MOST) return `You have ${MOST} keys. Remove one you don’t use first.`;
    const key = WRITER_PREFIX + crypto.randomBytes(32).toString("base64url");
    const name = String(p.name || "").trim().slice(0, 60) || "Word or Google Docs";
    ctx.db.prepare("INSERT INTO research_writer_keys (id, user_id, name, key_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(`rwk_${crypto.randomUUID()}`, me, name, hash(key), new Date().toISOString());
    return { key, keys: list(ctx, me) };
  });
  act("writer-key-remove", (_s, me, p, ctx) => {
    const { changes } = ctx.db.prepare("DELETE FROM research_writer_keys WHERE id = ? AND user_id = ?").run(String(p.id || ""), me);
    return changes ? { keys: list(ctx, me) } : "That key is already gone.";
  });
}
