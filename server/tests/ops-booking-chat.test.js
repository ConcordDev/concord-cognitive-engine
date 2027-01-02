// Booking by chat, from the first "can I come in Thursday?" to the reminder. Goes through the
// real Telegram webhook and the real website chat, with a pretend Telegram and a scripted model.
// The rule under test: nobody hears "You're booked" unless a saved booking says so.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { bookingWish, readClock } from "../lib/ops-booking-read.js";
import { openDesk } from "./lib/ops-desk-harness.js";

const BO = 501, ANA = 601, LEO = 602;
// Monday, January 4, 2027, 8 in the morning in New York.
const MONDAY = Date.parse("2027-01-04T13:00:00Z");
const BOOKED = /you['’]?re booked/i;

describe("booking by chat", () => {
  let d, shop, n = 0, taps = 5e6;
  before(async () => { d = await openDesk(); });
  after(() => d.close());
  const at = (iso) => { d.clock.offset = (typeof iso === "number" ? iso : Date.parse(iso)) - Date.now(); };
  const tick = () => d.desk.tick(Date.now() + d.clock.offset);
  const own = async (text, more) => { const r = (await d.send(BO + n, more ? { text, ...more } : text, { name: "Bo" })).replies.join("\n"); await tick(); return r; };
  const says = async (who, text, name = who === LEO ? "Leo" : "Ana") => { const r = (await d.send(who + n, text, { name })).replies.join("\n"); await tick(); return r; };
  const ana = (text) => says(ANA, text), leo = (text) => says(LEO, text);
  const last = (who) => d.texts(who + n).at(-1) || "";
  const rows = (where = "1=1") => d.db.prepare(`SELECT * FROM ops_bookings WHERE business_id = ? AND ${where} ORDER BY ref`).all(shop.business_id);
  const states = () => rows().map((b) => `B${b.ref} ${b.state} ${b.day} ${b.minute / 60}`);
  const tap = async (label, from = BO) => {
    const q = d.to(BO + n).filter((c) => c.reply_markup?.inline_keyboard?.length).at(-1);
    const button = q.reply_markup.inline_keyboard.flat().find((b) => b.text === label);
    await d.post({ update_id: ++taps, callback_query: { id: `cb${taps}`, from: { id: from + n, first_name: "X" }, message: { message_id: q.message_id, chat: { id: from + n, type: "private" } }, data: button.callback_data } });
    await tick();
  };
  const setup = async (mode = "take bookings") => { await own("service: Full detail, 2 hours, $180"); await own("service: Interior only, 90 minutes, $120"); return own(mode); };

  beforeEach(async () => {
    n += 1000; d.telegram.fail = null; d.model.on = true; d.model.reply = () => "We use pH-neutral soap."; d.model.seen.length = 0;
    d.ops._resetOpsRateLimits();
    at(MONDAY);
    shop = await d.shop({ owner: BO + n, websites: ["shine.test"] });
    while (!d.texts(BO + n).length) await new Promise((r) => { setTimeout(r, 5); });
    await shop.enter(ANA + n); await shop.enter(LEO + n, "Leo");
  });

  it("the owner turns it on by text, and is told what is still missing", async () => {
    assert.match(await own("take bookings"), /First I need what people can book/);
    assert.match(await own("service: Full detail, 2 hours, $180"), /^Added: Full detail: 2 hours, \$180\./);
    assert.match(await own("take bookings"), /hold the one they pick until you say yes/);
    assert.match(await own("2 jobs at a time"), /up to 2 jobs/);
    assert.match(await own("30 minutes between jobs"), /30 minutes free after each job/);
    assert.match(await own("1 day notice"), /less than 1 day ahead/);
    const s = await own("booking settings");
    assert.match(s, /Full detail: 2 hours, \$180/); assert.match(s, /2 jobs at a time, 30 minutes between jobs/);
    assert.match(await own("drop service full detail"), /Dropped Full detail/);
    assert.match(await own("stop taking bookings"), /won't take bookings/);
  });

  it("a customer sending the owner's words changes nothing", async () => {
    await setup();
    for (const t of ["book automatically", "stop taking bookings", "service: Full detail, 2 hours, $1", "2 jobs at a time"]) await ana(t);
    assert.deepEqual(d.db.prepare("SELECT mode, places FROM ops_booking_rules WHERE business_id = ?").get(shop.business_id), { mode: "ask", places: 1 });
    assert.deepEqual(d.db.prepare("SELECT price FROM ops_services WHERE business_id = ? AND name = 'Full detail'").all(shop.business_id).map((r) => r.price), ["$180"]);
  });

  it("off until the owner turns it on: the agent answers as before", async () => {
    assert.equal(await ana("can I book a detail thursday at 2?"), "We use pH-neutral soap.");
    assert.deepEqual(rows(), []);
  });

  it("asks, holds, and says it's booked only after the owner's yes", async () => {
    await setup();
    assert.match(await ana("can I book thursday at 2?"), /What would you like to book\?\n1\. Full detail/);
    const asked = await ana("1");
    assert.match(asked, /Full detail, Thursday, January 7 at 2 PM\. It isn't booked yet/); assert.doesNotMatch(asked, BOOKED);
    assert.deepEqual(states(), ["B1 held 2027-01-07 14"]);
    assert.match(last(BO), /B1 New booking request from Ana\nFull detail \(2 hours, \$180\)\nThursday, January 7, 2 PM to 4 PM/);
    assert.match(await ana("when is my appointment?"), /It isn't booked yet/);
    await tap("Yes");
    assert.match(last(ANA), /^You're booked with Shine Detailing: Full detail, Thursday, January 7 at 2 PM/);
    assert.deepEqual(states(), ["B1 booked 2027-01-07 14"]);
    assert.match(await ana("when is my appointment?"), /^You're booked: Full detail, Thursday, January 7 at 2 PM/);
    assert.equal(d.model.seen.length, 0, "the AI wrote none of it");
  });

  it("the owner can answer by typing, by replying, or with a bare yes", async () => {
    await setup();
    await ana("book a full detail thursday at 9am");
    assert.match(await own("yes b1"), /^Booked B1: Ana, Full detail, Thursday, January 7 at 9 AM/);
    await ana("book interior only thursday at 2pm");
    const alert = d.to(BO + n).filter((c) => /B2 New booking request/.test(c.text || "")).at(-1);
    assert.match(await own("sure", { reply_to_message: { message_id: alert.message_id } }), /^Booked B2/);
    await leo("book a full detail friday at 10am");
    assert.match(await own("yes"), /^Booked B3: Leo/);
    await leo("book a full detail friday at 1pm"); await ana("book interior only saturday at 10am");
    assert.match(await own("yes"), /More than one booking is waiting/);
    assert.match(await own("no b4"), /turned B4 down/);
    assert.match(last(LEO), /can't do Full detail, Friday, January 8 at 1 PM\. Nothing is booked/);
    assert.deepEqual(rows().map((b) => b.state), ["booked", "booked", "booked", "declined", "held"]);
  });

  it("two yeses, or a yes after a no, book it once and tell them once", async () => {
    await setup(); await ana("book a full detail thursday at 2pm");
    await Promise.all([tap("Yes"), tap("Yes"), own("yes b1")]); await tick();
    assert.equal(d.texts(ANA + n).filter((t) => BOOKED.test(t)).length, 1);
    await leo("book a full detail friday at 2pm"); await own("no b2");
    assert.match(await own("yes b2"), /already turned down\. I changed nothing/);
    assert.equal(d.texts(LEO + n).filter((t) => BOOKED.test(t)).length, 0);
  });

  it("only the shop's owner can answer: a tap or a yes from anyone else does nothing", async () => {
    await setup(); await leo("book a full detail thursday at 2pm");
    await tap("Yes", ANA); await ana("yes b1");
    const other = await d.shop({ name: "Other", owner: BO + n + 50 });
    await d.send(BO + n + 50, "yes b1", { name: "Moe" });
    assert.ok(other.business_id); assert.deepEqual(rows().map((b) => b.state), ["held"]);
  });

  it("a taken time is never given twice, and free ones are offered", async () => {
    await setup(); await ana("book a full detail thursday at 2pm");
    const r = await leo("book a full detail thursday at 3pm");
    assert.match(r, /^That time is taken\. These times are free for Full detail:\nThursday, January 7: 9 AM/); assert.doesNotMatch(r, /\b[123] PM/);
    assert.match(await leo("what soap do you use?"), /pH-neutral/, "another question still gets its answer");
    assert.match(await leo("10 works"), /asked Shine Detailing for Full detail, Thursday, January 7 at 10 AM/);
    assert.match(await ana("book interior only sunday at 2pm"), /free for Interior only/, "closed on Sunday");
    assert.equal(rows().length, 2);
  });

  it("many people at once for one time: exactly one gets it", async () => {
    await setup("book automatically");
    const crowd = Array.from({ length: 12 }, (_, i) => 700 + i);
    for (const who of crowd) { await shop.enter(who + n, `P${who}`); assert.match((await d.send(who + n, "book a full detail thursday at 2pm", { name: `P${who}` })).replies.join(), /Shall I book it\?/); }
    const said = await Promise.all(crowd.map((who) => d.send(who + n, "yes", { name: `P${who}` }).then((r) => r.replies.join("\n"))));
    assert.equal(said.filter((t) => BOOKED.test(t)).length, 1);
    assert.equal(said.filter((t) => /^That time is taken/.test(t)).length, 11);
    assert.equal(rows("state = 'booked'").length, 1);
  });

  it("automatic: reads the day back first, then books and tells the owner", async () => {
    await setup("book automatically");
    assert.match(await ana("do you have anything saturday morning for interior?"), /Saturday, January 9: 10 AM/);
    assert.equal(await ana("10"), "Interior only, Saturday, January 9 at 10 AM. Shall I book it?");
    assert.deepEqual(rows(), []);
    assert.match(await ana("yes"), /^You're booked: Interior only, Saturday, January 9 at 10 AM/);
    assert.match(last(BO), /B1 New booking: Ana/);
    await leo("book a full detail friday at 10am");
    assert.match(await leo("no"), /nothing is booked/);
    assert.equal(rows().length, 1);
  });

  it("moving keeps the old time until the owner says yes", async () => {
    await setup(); await ana("book a full detail thursday at 2pm"); await own("yes b1");
    assert.match(await ana("can we move it to friday at 11?"), /It hasn't moved yet: you still have Thursday, January 7 at 2 PM/);
    assert.match(await own("what's booked friday"), /11 AM Full detail \(B2, asked to move here, waiting for your yes\), Ana/);
    await own("no b2");
    assert.match(last(ANA), /Your booking stays as it was: Thursday, January 7 at 2 PM/);
    await ana("can we move it to friday at 11?"); await tap("Yes");
    assert.match(last(ANA), /said yes\. Your Full detail is now Friday, January 8 at 11 AM/);
    assert.match(await leo("book a full detail thursday at 2pm"), /I've asked/, "the old time is free again");
    assert.match(await own("move b1 to friday at 1pm"), /^Moved B1 to Friday, January 8 at 1 PM/);
    assert.match(last(ANA), /moved your Full detail to Friday, January 8 at 1 PM/);
    assert.match(await own("move b1 to sunday at 1pm"), /outside your hours/);
  });

  it("cancelling asks first, frees the time, and tells the other side", async () => {
    await setup(); await ana("book a full detail thursday at 2pm"); await own("yes b1");
    assert.match(await ana("cancel my appointment"), /^Cancel Full detail, Thursday, January 7 at 2 PM\?/);
    assert.match(await ana("no"), /left your booking as it was/);
    await ana("cancel my appointment");
    assert.match(await ana("yes"), /^Cancelled: Full detail/);
    assert.match(last(BO), /B1 Ana cancelled Full detail[\s\S]*The time is free again/);
    await leo("book a full detail thursday at 2pm"); await own("yes b2");
    assert.match(await own("cancel b2"), /^Cancelled B2: Leo/);
    assert.match(last(LEO), /had to cancel Full detail, Thursday, January 7 at 2 PM/);
  });

  it("nobody answers: the time is let go, both are told once, and a late yes books nothing", async () => {
    await setup(); await ana("book a full detail thursday at 2pm");
    at("2027-01-05T13:05:00Z"); await tick(); await tick();
    assert.equal(d.texts(ANA + n).filter((t) => /didn't answer in time/.test(t)).length, 1);
    assert.equal(d.texts(BO + n).filter((t) => /^Shine Detailing\n\nB1 ran out/.test(t)).length, 1);
    assert.match(await own("yes b1"), /ran out of time before you answered\. I changed nothing/);
    assert.equal(d.texts(ANA + n).filter((t) => BOOKED.test(t)).length, 0);
  });

  it("reminds them the day before and two hours before, once each, and not after a cancel", async () => {
    await setup(); await ana("book a full detail thursday at 2pm"); await own("yes b1");
    await leo("book a full detail thursday at 10am"); await own("yes b2"); await own("cancel b2");
    const reminders = (who) => d.texts(who + n).filter((t) => /^Reminder from/.test(t));
    at("2027-01-06T18:00:00Z"); await tick(); assert.equal(reminders(ANA).length, 0);
    at("2027-01-06T19:05:00Z"); await tick(); await tick(); assert.equal(reminders(ANA).length, 1);
    assert.match(reminders(ANA)[0], /Full detail, tomorrow, Thursday, January 7 at 2 PM/);
    at("2027-01-07T17:05:00Z"); await tick(); await tick(); assert.equal(reminders(ANA).length, 2);
    assert.match(reminders(ANA)[1], /today, Thursday, January 7 at 2 PM/);
    assert.equal(reminders(LEO).length, 0);
    assert.match(await own("on my way to b1"), /I'm telling Ana now/);
    assert.match(last(ANA), /is on the way to you now/);
  });

  it("when Telegram is down the yes is kept, and they hear it when it's back", async () => {
    await setup(); await ana("book a full detail thursday at 2pm");
    d.telegram.fail = (c) => (String(c.chat_id) === String(ANA + n) ? { error_code: 502, description: "Bad Gateway" } : null);
    await own("yes b1");
    assert.doesNotMatch(last(ANA), BOOKED);
    d.telegram.fail = null;
    for (let i = 0; i < 6; i++) { d.later(120); await tick(); }
    assert.equal(d.texts(ANA + n).filter((t) => BOOKED.test(t)).length, 1);
  });

  it("the AI can't claim a booking in its own words", async () => {
    await setup();
    d.model.reply = () => "You're booked for Thursday at 2 PM!";
    assert.doesNotMatch(await ana("is the shop near the station?"), BOOKED);
    assert.deepEqual(rows(), []);
  });

  it("a complaint, a refund, and another language still reach a person", async () => {
    await setup(); d.model.reply = () => "ESCALATE";
    for (const t of ["I want to complain about my booking", "my car was damaged after my appointment, I want a refund", "Quiero reservar una cita para el jueves a las 2"]) assert.doesNotMatch(await ana(t), /These times are free|What would you like to book/, t);
    assert.deepEqual(rows(), []);
  });

  it("a website visitor leaves a number before anything is asked for", async () => {
    await setup();
    const v = d.visitor(shop.slug), said = async (t) => (await v.say(t)).messages.at(-1).text;
    assert.match(await said("book a full detail thursday at 2pm"), /What name and phone number should I put it under\?/);
    assert.deepEqual(rows(), []);
    assert.match(await said("Ana, 415-555-0142"), /I've asked Shine Detailing for Full detail, Thursday, January 7 at 2 PM.*The answer will show here/);
    await tick(); assert.match(last(BO), /415-555-0142/);
    assert.match(await own("yes b1"), /They're on your website's chat.*415-555-0142/);
    assert.match((await v.call("poll")).messages.at(-1).text, /^You're booked with Shine Detailing/);
  });

  it("jobs booked by chat show in the owner's day, and closing that day names them", async () => {
    await setup(); await ana("book a full detail thursday at 2pm"); await own("yes b1");
    assert.match(await own("jobs thursday"), /2 PM Full detail \(B1\), Ana/);
    assert.match(await own("closed thursday"), /nobody has told them:\n2 PM Full detail \(B1\), Ana/);
    assert.match(await leo("book a full detail thursday at 9am"), /opening hours|free/);
  });

  it("an operator sets it up with one tool, and hears what is missing", async () => {
    const set = (args) => d.tool("booking.configure", { business_id: shop.business_id, ...args });
    assert.deepEqual((await set({ mode: "ask" })).missing, ["services"]);
    const r = await set({ services: [{ name: "Full detail", minutes: 120, price: "$180" }], jobs_at_once: 2 });
    assert.equal(r.taking_bookings, true); assert.equal(r.jobs_at_once, 2); assert.deepEqual(r.services, [{ name: "Full detail", minutes: 120, price: "$180" }]);
    const bad = await set({ services: [{ name: "Wash", minutes: 30 }, { name: "Bad", minutes: 1 }] });
    assert.equal(bad.ok, false); assert.equal(bad.error, "invalid_service");
    assert.equal((await set({})).services.length, 1, "a refused call changes nothing");
  });
});

describe("reading what they said", () => {
  it("knows a booking from a question about one", () => {
    for (const [t, want] of [["can I book friday", "book"], ["need to reschedule", "move"], ["please cancel my booking", "cancel"], ["when is my appointment", "when"],
      ["do I need an appointment?", null], ["what's your cancellation policy?", null], ["how much is a full detail?", null], ["I want a refund for my booking", null]]) assert.equal(bookingWish(t), want, t);
  });
  it("doesn't take other numbers for a time", () => {
    assert.deepEqual(readClock("at 2"), { minutes: [840, 120] }); assert.deepEqual(readClock("2:30 pm"), { minutes: [870] });
    for (const t of ["for 2 cars", "it takes 2 hours", "I have 3 dogs", "$180"]) assert.equal(readClock(t), null, t);
  });
});
