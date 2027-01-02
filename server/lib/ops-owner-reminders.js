// Things an owner gets at a set time: their reminders and the morning brief. Each is claimed in
// the database in the same step that writes the message down, so a restart sends it once.
import { addDays, localNow, sayNear, sayTime, secondsAt } from "./ops-days.js";
import { ownerOf } from "./ops-escalations.js";
import { enqueue } from "./ops-outbox.js";
import { morningBrief } from "./ops-owner-records.js";
import { validTimezone } from "./ops-shop-clock.js";

const nowMs = (deps) => (deps?.now ? deps.now() : Date.now());
const MOST_REMINDERS = 50;
const BRIEF_UNTIL = 4 * 60; // a brief held up by an outage still goes out for this many minutes

export const reminderTime = (tz, at, now) => { const l = localNow(tz, at * 1000); return `${sayNear(l.day, localNow(tz, now).day)} at ${sayTime(l.minute)}`; };
const how = (repeat) => (repeat ? `, every ${repeat === "daily" ? "day" : "week"}` : "");

/** Save a reminder. Returns it, or null when this shop already has as many as it may. */
export function addReminder(db, business, identity, { at, repeat, body }, deps) {
  const now = Math.floor(nowMs(deps) / 1000);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM ops_reminders WHERE business_id = ? AND status = 'waiting'").get(business.business_id);
  if (n >= MOST_REMINDERS) return null;
  return db.prepare("INSERT INTO ops_reminders (business_id, identity, body, due_at, repeat, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *")
    .get(business.business_id, identity, body, at, repeat, now);
}

export const openReminders = (db, businessId) => db.prepare("SELECT * FROM ops_reminders WHERE business_id = ? AND status = 'waiting' ORDER BY due_at, id").all(businessId);
export const cancelReminder = (db, id, deps) => db.prepare("UPDATE ops_reminders SET status = 'cancelled', done_at = ? WHERE id = ? AND status = 'waiting'").run(Math.floor(nowMs(deps) / 1000), id).changes === 1;

export function reminderList(db, business, deps) {
  const rows = openReminders(db, business.business_id);
  if (!rows.length) return "You have no reminders. Send me one like \"remind me to order towels Friday at 9\".";
  return [...rows.map((r, i) => `${i + 1}. ${r.body}, ${reminderTime(business.config.timezone, r.due_at, nowMs(deps))}${how(r.repeat)}`), "To drop one, send \"cancel reminder 1\"."].join("\n");
}

/** The same wall-clock time a day or a week on, even when the clocks change in between. */
function following(r, tz, now) {
  const { day, minute } = localNow(tz, r.due_at * 1000);
  for (let n = 1; n < 400; n++) { const at = secondsAt(tz, addDays(day, n * (r.repeat === "daily" ? 1 : 7)), minute); if (at > now) return at; }
  return null;
}

export const briefSettings = (db, businessId) => db.prepare("SELECT * FROM ops_owner_settings WHERE business_id = ?").get(businessId) || { brief_on: 1, brief_minute: 420, brief_day: null, briefs: 0 };
export function setBrief(db, businessId, { on, minute = null }) {
  const was = briefSettings(db, businessId);
  db.prepare(`INSERT INTO ops_owner_settings (business_id, brief_on, brief_minute) VALUES (?, ?, ?)
    ON CONFLICT(business_id) DO UPDATE SET brief_on = excluded.brief_on, brief_minute = excluded.brief_minute`).run(businessId, on ? 1 : 0, minute ?? was.brief_minute);
  return briefSettings(db, businessId);
}

/**
 * Write down every reminder that is due, and with `briefs` every morning brief too. The desk
 * sends them right after.
 * @param {{ toBusiness: (row: object) => object, active: (row: object) => boolean, briefs?: boolean }} shop
 */
export function queueDue(db, { toBusiness, active, briefs = true }, deps) {
  const now = Math.floor(nowMs(deps) / 1000);
  const shopOf = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?");
  const paired = db.prepare("SELECT 1 FROM ops_pairings WHERE business_id = ? AND redeemed_by = ?");
  const out = { reminders: 0, briefs: 0 };

  for (const r of db.prepare("SELECT * FROM ops_reminders WHERE status = 'waiting' AND due_at <= ? ORDER BY due_at LIMIT 100").all(now)) {
    const row = shopOf.get(r.business_id);
    db.transaction(() => {
      const tz = row && toBusiness(row).config.timezone;
      // Whoever set it may have left the shop since; then nobody is told.
      const ok = active(row) && paired.get(r.business_id, r.identity);
      const next = ok && r.repeat && validTimezone(tz) ? following(r, tz, now) : null;
      const mine = next ? db.prepare("UPDATE ops_reminders SET due_at = ? WHERE id = ? AND status = 'waiting' AND due_at = ?").run(next, r.id, r.due_at)
        : db.prepare("UPDATE ops_reminders SET status = ?, done_at = ? WHERE id = ? AND status = 'waiting'").run(ok ? "sent" : "cancelled", now, r.id);
      if (!mine.changes || !ok) return;
      const late = now - r.due_at > 900 && validTimezone(tz) ? `\n(This was for ${reminderTime(tz, r.due_at, now * 1000)}. I was offline.)` : "";
      enqueue(db, { business_id: r.business_id, to: r.identity, payload: { text: `Reminder: ${r.body}${late}` } }, deps);
      out.reminders += 1;
    })();
  }

  if (!briefs) return out;
  const shops = db.prepare(`SELECT b.*, s.brief_minute, s.brief_day, s.briefs FROM ops_businesses b LEFT JOIN ops_owner_settings s ON s.business_id = b.business_id
    WHERE COALESCE(s.brief_on, 1) = 1 AND EXISTS (SELECT 1 FROM ops_pairings p WHERE p.business_id = b.business_id AND p.redeemed_by IS NOT NULL)`).all();
  for (const row of shops) {
    if (!active(row)) continue;
    const business = toBusiness(row);
    const tz = business.config.timezone;
    if (!validTimezone(tz)) continue;
    const { day, minute } = localNow(tz, now * 1000);
    const due = row.brief_minute ?? 420;
    if (row.brief_day === day || minute < due || minute > due + BRIEF_UNTIL) continue;
    const owner = ownerOf(db, business.business_id);
    db.transaction(() => {
      const claimed = db.prepare(`INSERT INTO ops_owner_settings (business_id, brief_day) VALUES (?, ?)
        ON CONFLICT(business_id) DO UPDATE SET brief_day = excluded.brief_day WHERE brief_day IS NOT excluded.brief_day`).run(business.business_id, day).changes;
      if (!claimed || !owner) return;
      const first = !row.briefs;
      const { text, empty } = morningBrief(db, business, deps, { first });
      // Nothing to act on: a message every quiet morning is only noise.
      if (empty) return;
      db.prepare("UPDATE ops_owner_settings SET briefs = briefs + 1 WHERE business_id = ?").run(business.business_id);
      const about = first ? "\n\nI send this each morning when there's something to tell. Change it with \"brief at 6:30\" or \"stop the brief\"." : "";
      enqueue(db, { business_id: business.business_id, to: owner, payload: { text: text + about } }, deps);
      out.briefs += 1;
    })();
  }
  return out;
}
