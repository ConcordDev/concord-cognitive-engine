// The waiting list, from "that time is taken" to somebody else's cancellation. Goes through the
// real Telegram webhook with a pretend Telegram. The rules under test: a time that opens is
// offered to one person at a time, in the order they came, and nobody is booked by the list.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { waitWish } from "../lib/ops-booking-read.js";
import { openDesk } from "./lib/ops-desk-harness.js";

const BO = 501, ANA = 601, LEO = 602, MIA = 603, NAMES = { [ANA]: "Ana", [LEO]: "Leo", [MIA]: "Mia" };
const MONDAY = Date.parse("2027-01-04T15:00:00Z"); // 10 in the morning in New York
const OFFER = /A time opened up/;

describe("the waiting list", () => {
  let d, shop, n = 0;
  before(async () => { d = await openDesk(); });
  after(() => d.close());
  const at = (ms) => { d.clock.offset = ms - Date.now(); };
  const tick = () => d.desk.tick(Date.now() + d.clock.offset);
  const wait = async (minutes) => { d.later(minutes * 60); await tick(); await tick(); };
  const own = async (text) => { const r = (await d.send(BO + n, text, { name: "Bo" })).replies.join("\n"); await tick(); return r; };
  const says = async (who, text) => { const r = (await d.send(who + n, text, { name: NAMES[who] })).replies.join("\n"); await tick(); return r; };
  const offers = (who) => d.texts(who + n).filter((t) => OFFER.test(t));
  const last = (who) => d.texts(who + n).at(-1) || "";
  const line = () => d.db.prepare("SELECT state, days_json, near_min FROM ops_waitlist WHERE business_id = ? ORDER BY created_at, rowid").all(shop.business_id);
  /** Ana has Thursday at 2; whoever comes wants it too. */
  const taken = async (...others) => {
    await says(ANA, "book a full detail thursday at 2pm"); await own("yes b1");
    for (const who of others) { assert.match(await says(who, "book a full detail thursday at 2pm"), /That time is taken[\s\S]*write "waiting list"/); assert.match(await says(who, "waiting list"), /^You're on the waiting list for Full detail, Thursday, January 7 around 2 PM\. Nothing is booked yet/); }
  };

  beforeEach(async () => {
    n += 1000; d.telegram.fail = null; d.model.on = true; d.model.reply = () => "ESCALATE"; d.ops._resetOpsRateLimits(); at(MONDAY);
    shop = await d.shop({ owner: BO + n, websites: ["shine.test"] });
    while (!d.texts(BO + n).length) await new Promise((r) => { setTimeout(r, 5); });
    for (const who of [ANA, LEO, MIA]) await shop.enter(who + n, NAMES[who]);
    await own("service: Full detail, 2 hours, $180"); await own("service: Interior only, 90 minutes, $120"); await own("take bookings");
  });

  it("a cancelled time is offered to the first in line, and their yes asks the shop for it", async () => {
    await taken(LEO, MIA);
    assert.match(await own("waiting list"), /1\. Leo: Full detail, Thursday, January 7 around 2 PM\n2\. Mia/);
    await wait(2); assert.equal(offers(LEO).length, 0, "nothing opened yet");
    await says(ANA, "cancel my booking"); await says(ANA, "yes"); await wait(2);
    assert.equal(offers(LEO).length, 1); assert.equal(offers(MIA).length, 0, "one at a time");
    assert.match(offers(LEO)[0], /Full detail, Thursday, January 7 at 2 PM \(\$180\).*I can't hold it/);
    const r = await says(LEO, "yes");
    assert.match(r, /I've asked Shine Detailing for Full detail, Thursday, January 7 at 2 PM\. It isn't booked yet.*off the waiting list/); assert.doesNotMatch(r, /you're booked/i);
    await wait(90); assert.equal(offers(MIA).length, 0, "the time is held for Leo"); assert.deepEqual(line().map((w) => w.state), ["done", "waiting"]);
    await own("no b2"); await wait(2); assert.equal(offers(MIA).length, 1, "the shop's no opens it again");
  });

  it("a no, or an hour of silence, passes it to the next one", async () => {
    await taken(LEO, MIA); await own("cancel b1"); await wait(2);
    assert.match(await says(LEO, "no"), /offer it to someone else\. You're off the waiting list now/);
    await wait(2); assert.equal(offers(MIA).length, 1);
    await wait(50); assert.equal(line()[1].state, "offered"); await wait(15); assert.equal(line()[1].state, "done");
    await wait(5); assert.equal(offers(LEO).length + offers(MIA).length, 2, "nobody is asked twice about the same day");
    assert.match(await says(MIA, "yes"), /I've asked Shine Detailing/, "a late yes still gets it while it's free");
  });

  it("passing on one day keeps them waiting for the others", async () => {
    await own("service: Whole day, 8 hours, $600"); await says(ANA, "book a whole day wednesday at 9am"); await own("yes b1"); await says(ANA, "book a whole day thursday at 9am"); await own("yes b2");
    assert.match(await says(LEO, "waiting list full detail wednesday or thursday"), /Wednesday, January 6 (?:and|or) Thursday, January 7\./);
    await own("cancel b1"); await wait(2); assert.match(offers(LEO)[0], /Wednesday, January 6/);
    assert.match(await says(LEO, "no"), /You're still on the waiting list/); await wait(5); assert.equal(offers(LEO).length, 1, "Wednesday isn't offered again");
    await own("cancel b2"); await wait(2); assert.match(offers(LEO)[1], /Thursday, January 7/);
  });

  it("with no room at all it offers the list, and the shop hears about it", async () => {
    await own("service: Whole day, 8 hours, $600"); d.db.prepare("UPDATE ops_booking_rules SET ahead_days = 1, notice_min = 720 WHERE business_id = ?").run(shop.business_id);
    await says(ANA, "book a whole day tuesday at 9am"); await own("yes b1");
    assert.match(await says(LEO, "can I book a full detail?"), /nothing free for Full detail right now\. Write "waiting list"/);
    assert.match(last(BO), /Leo asked for Full detail, and you have no free time to offer/);
    assert.match(await says(LEO, "yes"), /waiting list for Full detail, any day/);
    await own("cancel b1"); await wait(2); assert.match(offers(LEO)[0], /tomorrow, Tuesday, January 5/);
  });

  it("somebody else can take it first, and then nobody is told it's theirs", async () => {
    await taken(LEO); await own("cancel b1"); await wait(2); assert.equal(offers(LEO).length, 1);
    await says(MIA, "book a full detail thursday at 2pm");
    const r = await says(LEO, "yes"); assert.match(r, /^That time is taken/); assert.doesNotMatch(r, /booked/i);
  });

  it("nobody is written to at night, or after they said STOP waiting", async () => {
    await taken(LEO, MIA); assert.match(await says(LEO, "take me off the waiting list"), /you're off/);
    at(Date.parse("2027-01-06T03:30:00Z")); await own("cancel b1"); await wait(2); assert.equal(offers(MIA).length, 0, "half past ten at night");
    at(Date.parse("2027-01-06T13:05:00Z")); await wait(2); assert.equal(offers(MIA).length, 1); assert.equal(offers(LEO).length, 0);
  });

  it("a day can be asked for by name, and a free one is offered instead of a wait", async () => {
    assert.match(await says(LEO, "put me on the waiting list"), /What is it for\?/);
    assert.match(await says(LEO, "waiting list full detail friday"), /no need to wait\. These times are free for Full detail:\nFriday, January 8/);
    assert.match(await says(LEO, "11 works"), /I've asked Shine Detailing for Full detail, Friday, January 8 at 11 AM/);
    assert.match(await says(MIA, "waiting list full detail sunday"), /We're closed then/);
    assert.match(await says(MIA, "waiting list full detail friday at 11"), /^You're on the waiting list for Full detail, Friday, January 8 around 11 AM/);
    assert.match(await says(MIA, "am I on the waiting list?"), /Friday, January 8 around 11 AM/); assert.equal(line().length, 1);
    assert.match(last(BO), /Mia is on the waiting list for Full detail, Friday/);
  });

  it("asking twice keeps one place in the line; being forgotten takes them out of it", async () => {
    await taken(LEO); await says(LEO, "waiting list full detail thursday at 2"); assert.equal(line().length, 1);
    const { forgetCustomer } = await import("../lib/ops-client-records.js");
    forgetCustomer(d.db, shop.business_id, d.db.prepare("SELECT identity FROM ops_customers WHERE business_id = ? AND name = 'Leo'").get(shop.business_id).identity);
    assert.equal(line().length, 0); await own("cancel b1"); await wait(2); assert.equal(offers(LEO).length, 0);
  });

  it("the day goes by: the line empties by itself", async () => {
    await taken(LEO); at(Date.parse("2027-01-08T15:00:00Z")); await tick(); assert.deepEqual(line().map((w) => w.state), ["done"]); assert.match(await own("waiting list"), /Nobody is on/);
  });

  it("a website visitor, who can't be written to, isn't promised it", async () => {
    await taken(); const v = d.visitor(shop.slug), said = async (t) => (await v.say(t)).messages.at(-1).text;
    assert.doesNotMatch(await said("book a full detail thursday at 2pm"), /waiting list/); await said("waiting list full detail thursday at 2pm"); assert.equal(line().length, 0);
  });
});

it("knows joining from leaving", () => {
  for (const [t, want] of [["can you put me on the waitlist", "join"], ["let me know if something opens up", "join"], ["text me if anyone cancels", "join"], ["take me off the waiting list", "leave"], ["am I still on the wait list?", "where"],
    ["let me know if that works", null], ["let me know when it's ready", null], ["cancel my booking", null], ["how long is the wait?", null], ["I don't want the waiting list", null]]) assert.equal(waitWish(t), want, t);
});
