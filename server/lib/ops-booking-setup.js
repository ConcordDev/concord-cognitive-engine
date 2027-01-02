// Setting up bookings by text: what the shop offers, how long it takes, and whether each booking
// waits for the owner. Plain rules; what was understood is always said back.
import { readDays } from "./ops-days.js";
import { ownerOf } from "./ops-escalations.js";
import { dropService, missingForBooking, rulesOf, saveService, servicesOf, setRules } from "./ops-booking.js";
import { bookingList, sayLength, waitingList } from "./ops-booking-talk.js";
import { namedServices } from "./ops-booking-read.js";
import { paidRules, setPaidRules } from "./ops-papers.js";
import { blankSensitive } from "./ops-safe-text.js";

const TIME = "(?:(\\d+(?:\\.\\d+)?|an?|one|two|three|four|half an?)\\s*(?:-\\s*)?(hours?|hrs?|h|minutes?|mins?|m)\\b(?:\\s*(?:and\\s*)?(\\d{1,2}|a half)\\s*(?:minutes?|mins?|m)?\\b)?)";
const N = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, "half a": 0.5, "half an": 0.5 };
/** "2 hours", "90 min", "1 hour 30" in minutes, or null. */
export function readLength(text) {
  const m = new RegExp(TIME, "i").exec(String(text));
  if (!m) return null;
  const n = N[m[1].toLowerCase()] ?? Number(m[1]), hours = /^h/i.test(m[2]);
  const extra = m[3] ? (/half/i.test(m[3]) ? 30 : Number(m[3])) : 0;
  const out = Math.round(n * (hours ? 60 : 1)) + (hours ? extra : 0);
  return out > 0 ? out : null;
}
const PRICE = /\$\s?\d[\d,]*(?:\.\d\d)?(?:\s*(?:\+|and up|to \$?\d[\d,]*|-\s*\$?\d[\d,]*))?/;

const NEED = {
  timezone: "your time zone: send \"my time zone is Eastern\", or yours",
  hours: "your hours: send \"new hours: Mon-Fri 9-5, Sat 10-2, closed Sun\"",
  services: "what people can book: send \"service: Full detail, 2 hours, $180\"",
};
const needs = (missing) => `First I need ${missing.map((m) => NEED[m]).join(".\nAnd ")}.`;
const MODE = { off: "I'm not taking bookings.", ask: "I ask you before anything is booked.", auto: "I book open times myself and tell you." };
const sayService = (s) => `${s.name}: ${sayLength(s.minutes)}${s.price ? `, ${s.price}` : ""}`;

/** Everything about how this shop takes bookings, as the owner sees it. */
export function bookingSettings(db, business) {
  const r = rulesOf(db, business.business_id), services = servicesOf(db, business.business_id), missing = missingForBooking(db, business);
  return [
    MODE[r.mode],
    services.length ? `People can book:\n${services.map(sayService).join("\n")}` : "",
    `${r.places === 1 ? "One job" : `${r.places} jobs`} at a time, ${r.gap_min ? `${sayLength(r.gap_min)} between jobs` : "no gap between jobs"}, at least ${sayLength(r.notice_min)} ahead.`,
    missing.length ? needs(missing) : r.mode === "off" ? "To start, send \"take bookings\"." : "To change it: \"2 jobs at a time\", \"30 minutes between jobs\", \"book automatically\", \"ask me first\", \"stop taking bookings\".",
  ].filter(Boolean).join("\n\n");
}

const turnOn = (db, business, mode, deps) => {
  const missing = missingForBooking(db, business);
  setRules(db, business.business_id, { mode }, deps);
  if (missing.length) return `Okay. ${needs(missing)} Then I can start.`;
  return `Done. ${mode === "ask" ? "I offer open times, and hold the one they pick until you say yes." : "I book open times myself, and tell you each time. Send \"ask me first\" to check them yourself."}\n\n${bookingSettings(db, business)}`;
};

/** An owner's message about setting up bookings, carried out. Null when it isn't one. */
export function bookingSetup(db, business, text, deps = {}) {
  const s = String(text).trim().replace(/^(?:hey|hi|ok|okay|please|can you|could you)[,\s]+/i, "").replace(/[\s.!?]+$/, ""), id = business.business_id;
  if (/^(?:(?:show|see|my|the|who['’]?s on|who is on) )*(?:the )?wait(?:ing)?[ -]?list$/i.test(s)) return waitingList(db, business, deps);
  if (/^(?:(?:show|list|see|my|all|upcoming|open|the|what) )*bookings(?: coming up| list)?$/i.test(s) && !readDays(s, "2000-01-01")) return rulesOf(db, id).mode === "off" && !servicesOf(db, id).length ? null : bookingList(db, business, deps);
  if (/^(?:(?:show|list|my|our|the) )*(?:booking (?:settings|setup|rules)|services|what can people book)$/i.test(s)) return bookingSettings(db, business);
  if (/^(?:stop|don['’]?t|no longer|quit|pause|turn off)(?: (?:taking|take|accepting|accept))? (?:any more |more |the |new )?(?:bookings?|appointments?)(?: for now| any ?more)?$/i.test(s)) { setRules(db, id, { mode: "off" }, deps); return "Okay, I won't take bookings. The ones you have stay. To start again, send \"take bookings\"."; }
  if (/^(?:start |begin |turn on |you can |let (?:people|customers) )?(?:(?:taking|take|accepting|accept) )?(?:bookings?|appointments?|book)(?: on| for me| with you)?$/i.test(s) && /\b(?:start|begin|turn|take|taking|accept|accepting|let|you can)\b/i.test(s)) return turnOn(db, business, "ask", deps);
  if (/^(?:book|accept|confirm)(?: (?:them|it|everything|bookings?|appointments?|people))? (?:automatically|on your own|yourself|without asking(?: me)?)$/i.test(s) || /^(?:auto(?:matic)?(?:ally)?[- ]?(?:book(?:ings?)?|accept|confirm)|automatic bookings?)$/i.test(s)) return turnOn(db, business, "auto", deps);
  if (/^(?:ask|check with) me (?:first|before (?:you )?(?:book(?:ing)?|accept(?:ing)?)(?: (?:anything|anyone|them|it))?)$/i.test(s)) return rulesOf(db, id).mode === "off" ? null : turnOn(db, business, "ask", deps);

  const service = /^(?:add |new |change |update |set )?(?:a )?(?:bookable )?service\s*[:,-]?\s+([\s\S]+)$/i.exec(s) || /^(?:people|customers) can book\s*[:,-]?\s+([\s\S]+)$/i.exec(s);
  const drop = /^(?:drop|remove|delete|stop offering|no more) (?:the )?(?:service\s*[:,-]?\s*)?([\s\S]+)$/i.exec(s);
  if (drop && (/\bservice\b/i.test(s) || namedServices(drop[1], servicesOf(db, id)).some((x) => x.name.toLowerCase() === drop[1].trim().toLowerCase()))) {
    const hit = namedServices(drop[1], servicesOf(db, id));
    if (hit.length !== 1) return hit.length ? `Which one: ${hit.map((x) => x.name).join(" or ")}?` : `There's no service called "${drop[1].slice(0, 60)}". Send "services" to see them.`;
    dropService(db, id, hit[0].service_id);
    return `Dropped ${hit[0].name}. Nobody can book it any more. Bookings already made stay.`;
  }
  if (service) {
    const minutes = readLength(service[1]), price = PRICE.exec(service[1])?.[0] || null;
    const name = service[1].replace(PRICE, " ").replace(new RegExp(TIME, "i"), " ").replace(/\b(?:takes?|lasts?|is|for|costs?|at|about|around)\b\s*(?=[,\s]|$)/gi, " ").replace(/[,:;–—-]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
    if (!minutes || !name) return "Send the name, how long it takes, and the price if you like: \"service: Full detail, 2 hours, $180\".";
    const was = servicesOf(db, id).find((x) => x.name.toLowerCase() === name.toLowerCase()), saved = saveService(db, id, { name, minutes, price }, deps);
    if (!saved) return "I couldn't save that one. A service needs a name and a length from 5 minutes to 24 hours, and there's room for 40.";
    const r = rulesOf(db, id), missing = missingForBooking(db, business);
    return `${was ? "Changed" : "Added"}: ${sayService(saved)}.${r.mode !== "off" ? "" : missing.length ? ` ${needs(missing)}` : " To let people book it, send \"take bookings\"."}`;
  }
  const places = /^(?:(?:i|we) (?:can )?(?:do|take|handle|have) |max(?:imum)? |up to )?(\d{1,2}|one|two|three|four) (?:jobs?|cars?|bookings?|appointments?|bays?|chairs?|people|crews?|customers?)(?: at (?:a time|once|the same time))$/i.exec(s);
  if (places) { const r = setRules(db, id, { places: N[places[1].toLowerCase()] ?? Number(places[1]) }, deps); return r ? `Okay, ${r.places === 1 ? "one job" : `up to ${r.places} jobs`} at a time.` : "That can be 1 to 20."; }
  const gap = /^(?:leave |keep |i need |we need |add )?([\s\S]{1,20}?) (?:between|after|travel (?:time )?between|to travel between) (?:each )?(?:jobs?|bookings?|appointments?)$/i.exec(s);
  if (gap) { const m = /^(?:no|zero|nothing|no time|no gap)$/i.test(gap[1]) ? 0 : readLength(gap[1]); if (m === null) return null; return setRules(db, id, { gap_min: m }, deps) ? (m ? `Okay, I keep ${sayLength(m)} free after each job.` : "Okay, jobs can follow right after each other.") : "That can be up to 4 hours."; }
  const notice = /^(?:i need |we need |at least |give me )?(?:at least )?([\s\S]{1,20}?)(?:['’])? (?:notice|ahead|heads[- ]up)(?: (?:for|before) (?:bookings?|a booking|appointments?|each job))?$/i.exec(s);
  if (notice) { const d = /^(\d{1,2}|an?|one|two|three) days?$/i.exec(notice[1]), m = d ? (N[d[1].toLowerCase()] ?? Number(d[1])) * 1440 : readLength(notice[1]); if (m === null) return null; return setRules(db, id, { notice_min: m }, deps) ? `Okay, nobody can book less than ${m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : sayLength(m)} ahead.` : "That can be up to 14 days."; }
  return null;
}

/** For an operator's tool: set any of it, and hear what is still missing. */
export function configureBooking(db, business, { mode, services, drop_services, jobs_at_once, gap_minutes, notice_minutes, days_ahead, how_to_pay, payment_due_days, review_link, follow_up }, deps = {}) {
  const id = business.business_id;
  try {
    return db.transaction(() => {
      for (const s of services || []) if (!saveService(db, id, s, deps)) throw new Error("invalid_service");
      for (const name of drop_services || []) { const hit = servicesOf(db, id).find((s) => s.name.toLowerCase() === String(name).trim().toLowerCase()); if (hit) dropService(db, id, hit.service_id); }
      if (!setRules(db, id, { mode, places: jobs_at_once, gap_min: gap_minutes, notice_min: notice_minutes, ahead_days: days_ahead }, deps)) throw new Error("invalid_rules");
      if (how_to_pay && blankSensitive(how_to_pay).removed.length) throw new Error("invalid_payment");
      if (!setPaidRules(db, id, { how_to_pay, due_days: payment_due_days, review_url: review_link, follow: follow_up }, deps)) throw new Error("invalid_payment");
      const paid = paidRules(db, id);
      const r = rulesOf(db, id), missing = missingForBooking(db, business);
      if (r.mode === "ask" && !ownerOf(db, id)) missing.push("owner_not_paired");
      return { ok: true, mode: r.mode, taking_bookings: r.mode !== "off" && !missing.length, missing, services: servicesOf(db, id).map(({ name, minutes, price }) => ({ name, minutes, price })), jobs_at_once: r.places, gap_minutes: r.gap_min, notice_minutes: r.notice_min, days_ahead: r.ahead_days, how_to_pay: paid.how_to_pay, payment_due_days: paid.due_days, review_link: paid.review_url, follow_up: paid.follow };
    }).immediate();
  } catch (err) {
    if (!/^invalid_(?:service|rules|payment)$/.test(err.message)) throw err;
    return { ok: false, error: err.message, message: err.message === "invalid_payment" ? "how_to_pay is 2 to 300 letters with no card or bank number; payment_due_days 0-90; review_link is an https page; follow_up is off, ask or auto." : err.message === "invalid_service" ? "A service needs a name and minutes from 5 to 1440, and a shop can have 40." : "mode is off, ask or auto; jobs_at_once 1-20; gap_minutes 0-240; notice_minutes 0-20160; days_ahead 1-365." };
  }
}
