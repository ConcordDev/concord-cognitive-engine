// From the first question to the paid bill and the review, by chat. Goes through the real
// Telegram webhook and website chat, with a pretend Telegram and a scripted model.
// The rule under test: no customer sees a price or a bill the owner didn't approve.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { exactCents, readLines, sayMoney, webAddress } from "../lib/ops-papers.js";
import { chaseText, dayIn, PAPER_LANGUAGES, saysPaid, sayPaper, yesAbroad, noAbroad } from "../lib/ops-papers-wording.js";
import { wantsNoFollowUp } from "../lib/ops-agent-wording.js";
import { openDesk } from "./lib/ops-desk-harness.js";

const BO = 501, ANA = 601, LEO = 602;
const MONDAY = Date.parse("2027-01-04T13:00:00Z"); // 8 in the morning in New York
const DAY = 86400_000;

describe("reading amounts", () => {
  const services = [{ name: "Full detail", price: "$180" }, { name: "Ceramic coating", price: "from $900" }];
  const lines = (t) => { const r = readLines(t, services); return r?.lines ? r.lines.map((l) => `${l.what} ${l.cents}`) : r; };
  it("takes prices from the words, and exact ones from the shop's list", () => {
    assert.deepEqual(lines("full detail $150, clay bar $60"), ["Full detail 15000", "Clay bar 6000"]);
    assert.deepEqual(lines("full detail and clay bar 60"), ["Full detail 18000", "Clay bar 6000"]);
    assert.deepEqual(lines("wash and wax $80"), ["Wash and wax 8000"]);
    assert.deepEqual(lines("for a full detail at $1,200.50"), ["Full detail 120050"]);
  });
  it("never guesses a price", () => {
    assert.deepEqual(lines("ceramic coating"), { missing: "ceramic coating" });
    assert.deepEqual(lines("full detail, polish"), { missing: "polish" });
    assert.equal(exactCents("from $180"), null); assert.equal(exactCents("$180+"), null); assert.equal(exactCents("$1,200.50"), 120050);
    assert.equal(readLines("roof $200000"), null);
  });
  it("says money plainly and takes only real web links", () => {
    assert.equal(sayMoney(120050), "$1,200.50"); assert.equal(sayMoney(18000), "$180");
    assert.equal(webAddress("g.page/shine"), "https://g.page/shine");
    for (const bad of ["http://x.test/a", "javascript:alert(1)", "nothing", "https://a:b@x.test"]) assert.equal(webAddress(bad), null, bad);
  });
  it("has every sentence in every language, with a stop word that works", () => {
    for (const lang of PAPER_LANGUAGES) {
      assert.deepEqual(Object.keys(sayPaper(lang)), Object.keys(sayPaper("en")), lang);
      assert.equal(sayPaper(lang).chase.length, 3);
      assert.match(chaseText(lang, "Shine", 0), /Shine/);
      assert.ok(dayIn(lang, "2027-01-18").includes("18"));
    }
    for (const w of ["stop", "parar", "arrêtez", "pare", "停止", "dừng lại"]) assert.ok(wantsNoFollowUp(w), w);
    for (const w of ["sí", "oui", "sim", "好的", "đồng ý"]) assert.ok(yesAbroad(w), w);
    for (const w of ["no gracias", "non merci", "não", "不用了", "không"]) assert.ok(noAbroad(w) && !yesAbroad(w), w);
    for (const w of ["I paid", "just sent the money", "ya pagué", "j'ai payé", "já paguei", "已付款", "đã trả"]) assert.ok(saysPaid(w), w);
    for (const w of ["I paid too much", "I haven't paid", "have you been paid?", "paid parking nearby?"]) assert.ok(!saysPaid(w), w);
  });
});

describe("quotes, bills, reviews and follow-ups by chat", () => {
  let d, shop, n = 0, taps = 7e6;
  before(async () => { d = await openDesk(); });
  after(() => d.close());
  const at = (iso) => { d.clock.offset = (typeof iso === "number" ? iso : Date.parse(iso)) - Date.now(); };
  const tick = () => d.desk.tick(Date.now() + d.clock.offset);
  const own = async (text, more) => { const r = (await d.send(BO + n, more ? { text, ...more } : text, { name: "Bo" })).replies.join("\n"); await tick(); return r; };
  const says = async (who, text, name) => { const r = (await d.send(who + n, text, { name })).replies.join("\n"); await tick(); return r; };
  const ana = (text) => says(ANA, text, "Ana"), leo = (text) => says(LEO, text, "Leo");
  const last = (who) => d.texts(who + n).at(-1) || "";
  const papers = () => d.db.prepare("SELECT kind, ref, state, total FROM ops_papers WHERE business_id = ? ORDER BY kind DESC, ref").all(shop.business_id).map((p) => `${p.kind === "quote" ? "Q" : "I"}${p.ref} ${p.state} ${p.total}`);
  const tap = async (label, from = BO) => {
    const q = d.to(BO + n).filter((c) => c.reply_markup?.inline_keyboard?.flat().some((b) => b.text === label)).at(-1);
    const button = q.reply_markup.inline_keyboard.flat().find((b) => b.text === label);
    await d.post({ update_id: ++taps, callback_query: { id: `cb${taps}`, from: { id: from + n, first_name: "X" }, message: { message_id: q.message_id, chat: { id: from + n, type: "private" } }, data: button.callback_data } });
    await tick();
  };
  const ready = async () => { await own("people pay by cash or Venmo @shine"); await own("service: Full detail, 2 hours, $180"); await own("take bookings"); };

  beforeEach(async () => {
    n += 1000; d.telegram.fail = null; d.model.on = true; d.model.reply = () => "We use pH-neutral soap."; d.model.seen.length = 0;
    d.ops._resetOpsRateLimits(); at(MONDAY);
    shop = await d.shop({ owner: BO + n, websites: ["shine.test"] });
    while (!d.texts(BO + n).length) await new Promise((r) => { setTimeout(r, 5); });
    await shop.enter(ANA + n); await shop.enter(LEO + n, "Leo");
    await ana("hi there"); await leo("hi there"); d.model.seen.length = 0;
  });

  it("one job, from the first message to the paid bill and the review, with nothing typed twice", async () => {
    await ready(); await own("our review link is https://g.page/shine");
    assert.match(await ana("can I get a quote for a full detail?"), /asked them for a quote/);
    assert.match(last(BO), /Ana asked for a quote[\s\S]*Quote Q1 for Ana\nFull detail: \$180/);
    await tap("Send it");
    assert.match(last(ANA), /^Quote Q1, Shine Detailing\n\nFull detail: \$180\n\nGood until January 18\. To go ahead, write yes\.$/);
    const yes = await ana("yes");
    assert.match(yes, /you said yes to quote Q1 for \$180/); assert.match(yes, /These times are free for Full detail/);
    await ana("thursday at 2"); await tap("Yes");
    assert.match(last(ANA), /^You're booked/);
    at("2027-01-07T21:45:00Z"); await tick(); // 4:45 PM, 45 minutes after it ended
    assert.match(last(BO), /B1 Full detail for Ana should be finished/);
    await tap("Done");
    assert.match(last(BO), /what they said yes to in Q1\.\n\nBill I1 for Ana\nFull detail: \$180/);
    assert.doesNotMatch(last(ANA), /Bill/, "not before the owner's yes");
    await tap("Send it");
    assert.match(last(ANA), /^Bill I1, Shine Detailing[\s\S]*Please pay by January 14\. How to pay: cash or Venmo @shine$/);
    at("2027-01-08T15:30:00Z"); await tick();
    assert.match(last(ANA), /honest review helps us a lot: https:\/\/g\.page\/shine/);
    assert.match(await ana("I paid"), /asked them to check/);
    assert.match(last(BO), /says they paid bill I1, \$180\. Did it come in/);
    await tap("Yes, it's here");
    assert.match(last(ANA), /Thank you! Shine Detailing got your \$180 for bill I1/);
    assert.deepEqual(papers(), ["Q1 accepted 18000", "I1 paid 18000"]);
    assert.equal(d.model.seen.length, 0, "the AI wrote none of it");
    const sent = d.texts(ANA + n).length;
    for (const day of [10, 20, 40]) { at(MONDAY + day * DAY + 3 * 3600_000); await tick(); }
    assert.equal(d.texts(ANA + n).length, sent, "nothing more once it's paid");
  });

  it("does nothing on its own until the owner sets it up", async () => {
    await own("service: Full detail, 2 hours, $180"); await own("take bookings");
    await ana("book a full detail tomorrow at 9am"); await tap("Yes");
    const before = [d.texts(ANA + n).length, d.texts(BO + n).length];
    at("2027-01-05T17:00:00Z"); await tick(); at("2027-01-06T17:00:00Z"); await tick();
    assert.deepEqual([d.texts(ANA + n).filter((t) => !/^Reminder from/.test(t)).length, d.texts(BO + n).length], before);
    assert.deepEqual(papers(), []);
    assert.match(await own("quote Ana: full detail"), /Quote Q1 for Ana/);
    assert.match(await own("bill Ana: full detail"), /First tell me how people pay you/);
  });

  it("the owner writes, fixes, sends and drops a quote by text", async () => {
    await ready();
    assert.match(await own("quote Ana full detail, clay bar $60"), /Full detail: \$180\nClay bar: \$60\nTotal: \$240/);
    assert.match(await own("Q1: full detail $150, clay bar $60"), /Total: \$210/);
    assert.match(await own("quote Leo: ceramic coating"), /How much is "ceramic coating"\?/);
    assert.match(await own("quote Zed: wash $20"), /don't know a customer called Zed/);
    assert.match(await own("yes"), /^Sent Q1, \$210/);
    assert.match(await own("Q1: wash $20"), /already sent, so I can't change it/);
    assert.match(await own("quotes"), /Waiting for their answer:\nQ1 Ana: \$210, until Monday, January 18/);
    assert.match(await ana("no thanks"), /you don't want quote Q1/); assert.match(last(BO), /Ana said no to quote Q1/);
    await own("quote Leo: wash $20"); assert.match(await own("no"), /dropped Q2\. Nothing was sent/);
    assert.deepEqual(papers(), ["Q1 declined 21000", "Q2 void 2000"]);
  });

  it("a yes to something else never accepts a quote", async () => {
    await ready();
    await own("quote Ana: full detail $180"); await own("yes q1");
    await ana("do you use soap?"); // the agent answered since
    await ana("ok"); assert.deepEqual(papers(), ["Q1 sent 18000"]);
    assert.match(await ana("yes to Q1"), /you said yes to quote Q1/); assert.deepEqual(papers(), ["Q1 accepted 18000"]);
  });

  it("a bare yes is refused when it could mean two things", async () => {
    await ready();
    await leo("book a full detail thursday at 2pm");
    await own("quote Ana: full detail");
    assert.match(await own("yes"), /More than one thing is waiting: Q1, B1/);
    assert.deepEqual(papers(), ["Q1 draft 18000"]);
    assert.match(await own("yes b1"), /^Booked B1/); assert.match(await own("yes"), /^Sent Q1/);
  });

  it("asks which Ana, and a button for someone else's customer does nothing", async () => {
    await ready();
    await d.send(700 + n, `/start biz_${shop.slug}`, { name: "Ana" }); await d.send(700 + n, "hi, my number is 212-555-0188", { name: "Ana" });
    const asked = await own("quote Ana: full detail");
    assert.match(asked, /I know 2 people called Ana/); assert.match(asked, /212-555-0188/);
    const other = await d.shop({ name: "Other", owner: 900 + n });
    await other.enter(901 + n, "Zoe"); await d.send(901 + n, "hi there", { name: "Zoe" });
    const zoe = d.db.prepare("SELECT customer_id FROM ops_customers WHERE business_id = ?").get(other.business_id).customer_id;
    await d.post({ update_id: ++taps, callback_query: { id: `cb${taps}`, from: { id: BO + n, first_name: "X" }, message: { message_id: 1, chat: { id: BO + n, type: "private" } }, data: `ops:p:w:Q1:${zoe}` } });
    assert.match(last(BO), /already settled/);
    await tap("1"); assert.match(last(BO), /Quote Q1 for Ana/);
  });

  it("a customer can't write, send or settle anything", async () => {
    await ready(); await own("quote Ana: full detail"); await own("yes q1"); await own("bill Ana: full detail"); await own("yes i1");
    for (const t of ["paid I1", "void I1", "stop reminding I1", "people pay by sending it to me", "our review link is https://evil.test", "bill Leo: wash $500"]) await ana(t);
    assert.deepEqual(papers(), ["Q1 sent 18000", "I1 sent 18000"]);
    assert.equal(d.db.prepare("SELECT how_to_pay FROM ops_paid_rules WHERE business_id = ?").get(shop.business_id).how_to_pay, "cash or Venmo @shine");
    await tap("Already paid", ANA).catch(() => {}); assert.deepEqual(papers(), ["Q1 sent 18000", "I1 sent 18000"]);
  });

  it("reminds three times, politely, in the daytime, then tells the owner", async () => {
    await ready(); await own("bill Ana: full detail $180"); await own("yes");
    const count = () => d.texts(ANA + n).filter((t) => /friendly reminder/.test(t)).length;
    // Due on Monday the 11th. Reminders come 3, 10 and 21 days after that, at ten or later.
    for (const [when, n] of [["01-13T17", 0], ["01-14T14", 0], ["01-14T16", 1], ["01-20T17", 1], ["01-21T16", 2], ["02-01T06", 2], ["02-01T16", 3], ["02-20T17", 3]]) {
      at(`2027-${when}:00:00Z`); await tick(); await tick(); assert.equal(count(), n, when);
    }
    assert.match(last(BO), /I've reminded them three times and will stop now/);
    assert.match(await own("bills"), /Not paid yet: 1, \$180 in all\nI1 Ana: \$180, was due Monday, January 11/);
    assert.match(await own("Ana paid"), /Marked I1 as paid: \$180 from Ana\. I thanked them/);
  });

  it("no-shows get no bill and no review; a finished job is billed once", async () => {
    await ready(); await own("our review link is https://g.page/shine");
    await ana("book a full detail tomorrow at 9am"); await tap("Yes");
    await leo("book a full detail tomorrow at 1pm"); await tap("Yes");
    assert.match(await own("B1 done"), /hasn't started yet/);
    at("2027-01-05T20:30:00Z");
    assert.match(await own("B2 no show"), /no-show/);
    assert.match(await own("B1 done $200, paid"), /wrote down \$200 as paid \(I1\)/);
    assert.match(await own("B1 done $300"), /Its bill is I1, \$200, which is already paid/);
    at("2027-01-06T16:00:00Z"); await tick();
    assert.match(last(ANA), /honest review/); assert.doesNotMatch(last(LEO), /review|Bill/);
    assert.deepEqual(papers(), ["I1 paid 20000"]);
  });

  it("quiet leads hear after 1, 3 and 7 days, and answering stops it", async () => {
    await own("follow up automatically");
    await ana("how much is a full detail?"); await leo("how much is a full detail?");
    const got = (who) => d.texts(who + n).filter((t) => /To get no more of these, write stop/.test(t)).length;
    at(MONDAY + DAY - 3600_000 * 2); await tick(); assert.equal(got(ANA), 0);
    at(MONDAY + DAY + 4 * 3600_000); await tick(); await tick(); assert.deepEqual([got(ANA), got(LEO)], [1, 1]);
    d.model.reply = () => "ESCALATE"; await leo("not sure, is it worth it?"); await own("close 1");
    at(MONDAY + 3 * DAY + 4 * 3600_000); await tick(); assert.deepEqual([got(ANA), got(LEO)], [2, 1]);
    at(MONDAY + 3 * DAY + 14 * 3600_000); await tick(); // ten at night
    at(MONDAY + 7 * DAY + 4 * 3600_000); await tick(); assert.deepEqual([got(ANA), got(LEO)], [3, 1]);
    for (const k of [8, 10, 16]) { at(MONDAY + k * DAY + 4 * 3600_000); await tick(); }
    assert.deepEqual([got(ANA), got(LEO)], [3, 1]);
  });

  it("in ask mode nothing goes out before the owner's yes", async () => {
    await own("start follow up, but ask me first"); await ana("how much is a full detail?"); await leo("how much is a full detail?");
    at(MONDAY + DAY + 4 * 3600_000); await tick();
    assert.match(last(BO), /2 leads went quiet/); assert.doesNotMatch(last(ANA), /write stop/);
    await leo("stop"); await tap("Yes, send it");
    assert.match(last(BO), /^Sending to Ana\./); assert.match(last(ANA), /From Shine Detailing:[\s\S]*Would you like to go ahead/); assert.doesNotMatch(last(LEO), /go ahead/);
  });

  it("someone who asks to be forgotten takes their name off the books", async () => {
    await ready(); await own("bill Ana: full detail $180"); await own("yes"); await own("quote Ana: wash $20");
    await ana("forget me");
    const rows = d.db.prepare("SELECT customer_id, name, phone, email, remind_at, state FROM ops_papers WHERE business_id = ?").all(shop.business_id);
    assert.deepEqual(rows, [{ customer_id: null, name: null, phone: null, email: null, remind_at: null, state: "sent" }]);
    assert.match(await own("paid I1"), /Marked I1 as paid: \$180\.$/);
  });

  it("an answer to a waiting customer goes to them, whatever it sounds like", async () => {
    await ready(); d.model.reply = () => "ESCALATE";
    await ana("how do people usually settle up with you?");
    const alert = d.to(BO + n).filter((c) => /settle up/.test(c.text || "")).at(-1);
    await own("people pay by check only", { reply_to_message: { message_id: alert.message_id } });
    assert.match(last(ANA), /people pay by check only/);
    assert.equal(d.db.prepare("SELECT how_to_pay FROM ops_paid_rules WHERE business_id = ?").get(shop.business_id).how_to_pay, "cash or Venmo @shine");
  });

  it("a website visitor sees their quote on the page", async () => {
    await ready();
    const v = d.visitor(shop.slug); await v.say("hi, I'm Mia, what does a full detail cost? 212-555-0123"); await v.call("open").catch(() => {});
    d.db.prepare("UPDATE ops_customers SET name = 'Mia' WHERE identity = ?").run(v.identity(shop.business_id));
    await own("quote Mia: full detail"); assert.match(await own("yes"), /website's chat[\s\S]*212-555-0123/);
  });

  it("Spanish customers get it in Spanish", async () => {
    await ready(); await ana("hola, cuánto cuesta un detallado para mi carro por favor");
    await own("quote Ana: full detail $180"); await own("yes");
    assert.match(last(ANA), /^Presupuesto Q1[\s\S]*Válido hasta el 18 de enero\. Para aceptarlo, escriba sí\.$/);
    assert.match(await ana("sí"), /aceptó el presupuesto Q1 de \$180/); assert.match(last(BO), /Agree on a time with them/);
  });

  it("the operator's tool sets it up, and refuses a card number", async () => {
    const set = (a) => d.tool("booking.configure", { business_id: shop.business_id, ...a });
    const r = await set({ how_to_pay: "Cash", payment_due_days: 14, review_link: "https://g.page/shine", follow_up: "ask" });
    assert.deepEqual([r.ok, r.how_to_pay, r.payment_due_days, r.review_link, r.follow_up], [true, "Cash", 14, "https://g.page/shine", "ask"]);
    assert.equal((await set({ how_to_pay: "card 4242 4242 4242 4242" })).error, "invalid_payment");
    assert.equal((await set({ review_link: "http://x.test" })).error, "invalid_payment");
    assert.match(await own("payment settings"), /How people pay you: Cash\nBills are due after 14 days/);
  });
});
