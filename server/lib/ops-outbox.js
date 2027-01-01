// Sends messages for client agents and keeps trying until they arrive. A message is written
// down before the first try, so a restart or an outage delays it instead of losing it.

const WAIT = [15, 60, 300, 900, 1800, 3600]; // seconds between tries
const GIVE_UP_AFTER = 24 * 3600;
const LEASE = 60; // while one try is running, nobody else picks the message up
const sec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);

/** What a failed try means: try again later, or stop because it can never arrive. */
function retryIn(result, tries) {
  const code = Number(result?.error_code) || 0;
  if (code === 429) return Math.min(3600, Math.max(1, Number(result?.parameters?.retry_after) || 30));
  // Blocked the bot, no such chat, or a message it will never accept.
  if (code >= 400 && code < 500) return null;
  return WAIT[Math.min(tries, WAIT.length) - 1];
}

async function tryOne(db, id, deps) {
  const now = sec(deps);
  const row = db.prepare("UPDATE ops_outbox SET tries = tries + 1, next_at = ? WHERE id = ? AND status = 'waiting' AND next_at <= ? RETURNING *").get(now + LEASE, id, now);
  if (!row) return { state: "waiting" };
  let result;
  try { result = await deps.transmit(row.recipient, JSON.parse(row.payload_json)); } catch (err) { result = { ok: false, error: err?.message }; }
  const done = (status, error = null) => db.prepare("UPDATE ops_outbox SET status = ?, finished_at = ?, error = ?, payload_json = '{}', recipient = '' WHERE id = ?").run(status, sec(deps), error, id);
  if (result?.ok) {
    done("sent");
    if (row.about) db.prepare("UPDATE ops_outbox SET sent_id = ? WHERE id = ?").run(String(result.result?.message_id ?? ""), id);
    return { state: "sent", message_id: result.result?.message_id ?? null };
  }
  const error = String(result?.description || result?.error || "send_failed").slice(0, 200);
  const wait = retryIn(result, row.tries);
  if (wait === null || sec(deps) - row.created_at > GIVE_UP_AFTER) { done("failed", error); return { state: "failed", error }; }
  db.prepare("UPDATE ops_outbox SET next_at = ?, error = ? WHERE id = ?").run(sec(deps) + wait, error, id);
  return { state: "waiting", error };
}

/**
 * Send one message now, or as soon as it can be sent.
 * @param {{ business_id: string, customer_id?: string, to: string, payload: object }} item
 *   `payload` is { text } or { copy: { from, message } }.
 * @returns {Promise<{ state: "sent" | "waiting" | "failed", message_id?: any, error?: string }>}
 */
export const deliver = async (db, item, deps) => tryOne(db, enqueue(db, item, deps), deps);

/** Write a message down for the next flush, a few seconds away. Returns its number. */
export function enqueue(db, { business_id, customer_id = null, to, payload, about = null }, deps) {
  const now = sec(deps);
  return db.prepare("INSERT INTO ops_outbox (business_id, customer_id, recipient, payload_json, about, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(business_id, customer_id, to, JSON.stringify(payload), about, now, now).lastInsertRowid;
}

/** What a message in this shop's chat with `to` was about, from its number there. */
export const aboutMessage = (db, businessId, sentId) => db.prepare("SELECT about FROM ops_outbox WHERE business_id = ? AND sent_id = ? AND about IS NOT NULL ORDER BY id DESC LIMIT 1").get(businessId, String(sentId))?.about || null;

/** Try everything that is due, oldest first. After a failure the same person's later messages wait too. */
export async function flushOutbox(db, deps, { limit = 50 } = {}) {
  const due = db.prepare("SELECT id, recipient FROM ops_outbox WHERE status = 'waiting' AND next_at <= ? ORDER BY id LIMIT ?").all(sec(deps), limit);
  const held = new Set();
  const out = { sent: 0, waiting: 0, failed: 0 };
  for (const { id, recipient } of due) {
    if (held.has(recipient)) continue;
    const { state } = await tryOne(db, id, deps);
    out[state] += 1;
    if (state === "waiting") held.add(recipient);
  }
  return out;
}
