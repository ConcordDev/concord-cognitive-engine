// Following up with people who asked and went quiet: after one, three and seven days, in the
// daytime, and never again once they answer, book or say stop. Off until the owner turns it on.
// In "ask" the owner says yes to each round first.
import { localNow } from "./ops-days.js";
import { ownerOf, nameOf } from "./ops-escalations.js";
import { canReachHere, openLeads } from "./ops-owner-records.js";
import { shopName, tellCustomer, tellOwner } from "./ops-booking-talk.js";
import { chaseText } from "./ops-papers-wording.js";
import { paidRules, tzOf } from "./ops-papers.js";

const DAY = 86400, STEPS = [1, 3, 7], GAP = 20 * 3600, AGAIN = 30 * DAY;
const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const rowOf = (db, customerId) => db.prepare("SELECT * FROM ops_chases WHERE customer_id = ?").get(customerId);

/** Where this lead stands, after taking in anything they or the owner did since. */
function standing(db, business, customer, now) {
  let row = rowOf(db, customer.customer_id);
  if (!row || row.since < now - AGAIN) {
    row = { customer_id: customer.customer_id, business_id: business.business_id, since: customer.last_seen, step: 0, batch: null, over: 0 };
    db.prepare("INSERT INTO ops_chases (customer_id, business_id, since) VALUES (?, ?, ?) ON CONFLICT (customer_id) DO UPDATE SET since = excluded.since, step = 0, batch = NULL, over = 0").run(row.customer_id, row.business_id, row.since);
  } else if (customer.last_seen > row.since) {
    // They wrote. Before the first follow-up the wait starts over; after one, they have answered.
    row = row.step ? { ...row, over: 1 } : { ...row, since: customer.last_seen };
    db.prepare("UPDATE ops_chases SET since = ?, over = ?, batch = NULL WHERE customer_id = ?").run(row.since, row.over, row.customer_id);
  }
  return row;
}

/** Which follow-up this lead should get now: 1 to 3, or 0 for none. */
function dueStep(db, row, customer, now) {
  if (row.over || customer.no_follow_up || !canReachHere(customer, now)) return 0;
  const step = STEPS.filter((d) => row.since + d * DAY <= now).length;
  if (step <= row.step || row.since < now - 9 * DAY || customer.followed_up_at > now - (row.step ? GAP : 14 * DAY)) return 0;
  // The shop owes them an answer, or they already said yes to a price: nagging would be wrong.
  if (db.prepare("SELECT 1 FROM ops_escalations WHERE customer_id = ? AND status = 'open'").get(customer.customer_id)) return 0;
  if (db.prepare("SELECT 1 FROM ops_papers WHERE customer_id = ? AND (state = 'accepted' OR (kind = 'invoice' AND state IN ('sent', 'paid'))) AND changed_at > ?").get(customer.customer_id, now - AGAIN)) return 0;
  return step;
}

/** Send one follow-up, marked first so it can't go twice. */
function send(db, business, customer, row, step, deps) {
  const now = nowSec(deps);
  return db.transaction(() => {
    if (!db.prepare("UPDATE ops_chases SET step = ?, batch = NULL, over = ? WHERE customer_id = ? AND step = ? AND over = 0").run(step, step === STEPS.length ? 1 : 0, customer.customer_id, row.step).changes) return false;
    db.prepare("UPDATE ops_customers SET followed_up_at = ? WHERE customer_id = ?").run(now, customer.customer_id);
    // A restart or a late start skips the ones it missed, so the words count what they really got.
    const nth = Math.min(db.prepare("SELECT COUNT(*) AS n FROM ops_messages WHERE customer_id = ? AND role = 'owner' AND created_at > ? AND created_at < ?").get(customer.customer_id, row.since, now).n, step - 1);
    return tellCustomer(db, business, customer, chaseText(customer.language, shopName(business), step === STEPS.length ? 2 : nth ? 1 : 0), deps, "owner");
  }).immediate();
}

const _last = new Map();
/** Look through each shop's quiet leads twice an hour. */
export function chaseClock(db, { toBusiness, active }, deps = {}) {
  const now = nowSec(deps), out = { sent: 0, asked: 0 };
  for (const { business_id } of db.prepare("SELECT business_id FROM ops_paid_rules WHERE follow != 'off'").all()) {
    if (Math.abs(now - (_last.get(business_id) ?? -1e9)) < 1800) continue;
    const raw = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(business_id);
    if (!raw || !active(raw)) continue;
    const business = toBusiness(raw), { minute } = localNow(tzOf(business), now * 1000), { follow } = paidRules(db, business_id);
    if (minute < 600 || minute >= 1080) continue;
    _last.set(business_id, now);
    const due = [];
    for (const { customer } of openLeads(db, business, deps, { since: now - 9 * DAY }).rows) {
      const row = standing(db, business, customer, now), step = dueStep(db, row, customer, now);
      if (step) due.push({ customer, row, step });
    }
    if (follow === "auto") { for (const d of due) if (send(db, business, d.customer, d.row, d.step, deps)) out.sent += 1; continue; }
    if (!ownerOf(db, business_id)) continue;
    const fresh = due.filter((d) => !(d.row.batch > now - GAP)).slice(0, 30);
    if (!fresh.length) continue;
    db.transaction(() => {
      for (const d of fresh) db.prepare("UPDATE ops_chases SET batch = ? WHERE customer_id = ?").run(now, d.customer.customer_id);
      const names = fresh.slice(0, 12).map((d) => nameOf(d.customer)).join(", ");
      tellOwner(db, business, `${fresh.length === 1 ? "1 lead" : `${fresh.length} leads`} went quiet: ${names}${fresh.length > 12 ? ` and ${fresh.length - 12} more` : ""}.\n\nShall I check in with ${fresh.length === 1 ? "them" : "each of them"}? For example:\n“${chaseText("en", shopName(business), fresh[0].step === STEPS.length ? 2 : fresh[0].row.step ? 1 : 0)}”`, { buttons: [["Yes, send it", `ops:p:f:${now}`], ["No", `ops:p:g:${now}`]] }, deps);
      out.asked += 1;
    }).immediate();
  }
  return out;
}

/** The round still waiting for the owner's answer, if it was asked since then. */
export const waitingChase = (db, businessId, since) => db.prepare("SELECT MAX(batch) AS batch FROM ops_chases WHERE business_id = ? AND batch > ? AND over = 0").get(businessId, since).batch || null;

/** The owner's yes or no to a round. People who wrote, booked or stopped since are left out. */
export function answerChase(db, business, batch, yes, deps = {}) {
  const now = nowSec(deps), id = business.business_id;
  const rows = db.prepare("SELECT * FROM ops_chases WHERE business_id = ? AND batch = ? AND over = 0").all(id, batch);
  if (!rows.length) return "That round is already settled.";
  if (!yes) { db.prepare("UPDATE ops_chases SET over = 1, batch = NULL WHERE business_id = ? AND batch = ?").run(id, batch); return "Okay, I'll leave them alone."; }
  const open = new Set(openLeads(db, business, deps).rows.map((l) => l.customer.customer_id)), sent = [];
  for (const row of rows) {
    const customer = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(row.customer_id);
    const now1 = customer && open.has(row.customer_id) ? standing(db, business, customer, now) : null, step = now1 ? dueStep(db, now1, customer, now) : 0;
    if (step && send(db, business, customer, now1, step, deps)) sent.push(customer);
  }
  db.prepare("UPDATE ops_chases SET batch = NULL WHERE business_id = ? AND batch = ?").run(id, batch);
  return sent.length ? `Sending to ${sent.map(nameOf).join(", ")}. I'll pass on what they say.` : "Nobody left to write to: they've booked, written back or asked for no messages.";
}
