// A client's agent must never lose a customer: it remembers them, every message gets a reply,
// what it can't settle reaches the owner, and the owner's answer gets back to the right person.
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDesk } from "./lib/ops-desk-harness.js";

const OWNER = 555, ANA = 901, BEN = 902;
let d, shop;
const open = async (options) => { d = await openDesk(); shop = await d.shop({ owner: OWNER, ...options }); await shop.enter(ANA); };
const row = (ref) => d.db.prepare("SELECT * FROM ops_escalations WHERE business_id = ? AND ref = ?").get(shop.business_id, ref);
const customer = (id = ANA) => d.db.prepare("SELECT * FROM ops_customers WHERE business_id = ? AND identity = ?").get(shop.business_id, `telegram:${id}`);
const everything = () => JSON.stringify(["ops_customers", "ops_messages", "ops_escalations", "ops_inbox", "ops_outbox", "ops_audit", "ops_knowledge"].map((t) => d.db.prepare(`SELECT * FROM ${t}`).all()));
beforeEach(() => open());
afterEach(() => d.close());

describe("it remembers", () => {
  it("gives the AI the conversation so far, so a follow-up makes sense", async () => {
    d.model.reply = (q) => (/ceramic/.test(q) ? "Ceramic coating starts at $900." : "For a truck, ceramic still starts at $900.");
    await d.send(ANA, "How much is ceramic?");
    const { replies } = await d.send(ANA, "what about a truck");
    assert.deepEqual(replies, ["For a truck, ceramic still starts at $900."]);
    const roles = d.model.seen.at(-1).map((m) => m.role);
    assert.deepEqual(roles, ["system", "user", "assistant", "user"]);
    assert.match(d.model.seen.at(-1)[2].content, /starts at \$900/);
  });
  it("keeps a number and email they type, and the owner sees them", async () => {
    await d.send(ANA, "Have Bo call me, 415-555-0142 or ana@mail.test");
    assert.equal(customer().phone, "415-555-0142"); assert.equal(customer().email, "ana@mail.test"); assert.equal(customer().name, "Ana");
    const alert = d.texts(OWNER).at(-1);
    assert.match(alert, /#1 Wants to hear from you · Ana/); assert.match(alert, /Phone: 415-555-0142/); assert.match(alert, /ana@mail\.test/);
  });
  it("knows the shop's day and whether it is open, and never guesses when hours can't be read", async () => {
    d.clock.offset = Date.parse("2027-01-04T19:00:00Z") - Date.now(); // Monday, 2 PM in New York
    d.model.reply = () => "ESCALATE";
    await d.send(ANA, "hello there");
    assert.match(d.model.seen.at(-1)[0].content, /it is 2 PM on Monday, January 4, 2027\. It is open right now, until 5 PM\./);
    d.model.on = false;
    assert.deepEqual((await d.send(ANA, "Are you open right now?")).replies, ["We're open right now, until 5 PM."]);
    const other = await d.shop({ name: "Odd Hours", hours: "by appointment" });
    await other.enter(BEN);
    d.model.on = true;
    await d.send(BEN, "are you open now?");
    assert.match(d.model.seen.at(-1)[0].content, /Whether it is open right now isn't known/);
  });
  it("'forget me' deletes everything kept about them and says what is left", async () => {
    await d.send(ANA, "Have Bo call me, 415-555-0142");
    await d.send(BEN, "hi"); await shop.enter(BEN, "Ben"); await d.send(BEN, "Do you do boats?");
    const { replies } = await d.send(ANA, "Please delete my data");
    assert.match(replies[0], /I deleted your 2 saved messages, your contact details and your open questions with Shine Detailing\. What was already sent to the team stays/);
    assert.equal(everything().includes("415-555-0142"), false); assert.equal(everything().includes("telegram:901"), false);
    assert.ok(customer(BEN), "the other customer is untouched");
    assert.equal(d.ops.customerBusinessForIdentity(d.db, "telegram:901"), null);
  });
  it("drops messages and people past their keep date, and nothing newer", async () => {
    await d.send(ANA, "Do you do boats?");
    d.later(91 * 86400);
    await d.send(ANA, "Do you do vans?");
    await d.desk.tick();
    assert.deepEqual(d.db.prepare("SELECT body FROM ops_messages WHERE role = 'customer'").all().map((m) => m.body), ["Do you do vans?"]);
    assert.ok(customer());
  });
});

describe("the owner's answer reaches the right customer", () => {
  it("by number, by replying to the alert, and the owner is told only what happened", async () => {
    await d.send(ANA, "Do you do boats?");
    const alert = d.last(OWNER);
    assert.match(alert.text, /#1 Question · Ana\n“Do you do boats\?”/);
    assert.deepEqual((await d.send(OWNER, "1: Yes, from $400")).replies, ['Sent to Ana. To teach me this answer, send "save 1".']);
    assert.equal(d.texts(ANA).at(-1), "From Shine Detailing:\n\nYes, from $400");
    assert.equal(row(1).status, "answered");
    // Replying to the alert works too, and again after it was answered.
    await d.send(OWNER, { text: "Up to 30 feet", reply_to_message: { message_id: alert.message_id } });
    assert.equal(d.texts(ANA).at(-1), "From Shine Detailing:\n\nUp to 30 feet");
    // The AI now knows what the owner said.
    await d.send(ANA, "and a 25 foot one?");
    assert.match(JSON.stringify(d.model.seen.at(-1)), /\[from the owner\] Yes, from \$400/);
  });
  it("two customers with the same question each get their own number and answer", async () => {
    await shop.enter(BEN, "Ben");
    await d.send(ANA, "Do you do boats?"); await d.send(BEN, "Do you do boats?", { name: "Ben" });
    assert.notEqual(row(1).customer_id, row(2).customer_id);
    await d.send(OWNER, "2: Yes Ben");
    assert.match(d.texts(BEN).at(-1), /Yes Ben/); assert.doesNotMatch(d.texts(ANA).join(), /Yes Ben/);
  });
  it("one shop's owner can't reach another shop's customer", async () => {
    const other = await d.shop({ name: "Other", owner: 777 });
    await other.enter(BEN, "Ben"); await d.send(BEN, "Do you do boats?", { name: "Ben" });
    const { replies } = await d.send(OWNER, "1: hello");
    assert.match(replies[0], /no customer under number 1/);
    const alert = d.last(777).message_id;
    await d.send(OWNER, { text: "hello from the wrong shop", reply_to_message: { message_id: alert } });
    assert.doesNotMatch(d.texts(BEN).join(), /hello/);
    assert.doesNotMatch((await d.send(OWNER, "waiting")).replies[0], /Ben|boats/);
  });
  it("lists who is waiting, closes one, and saves an answer without the customer's number", async () => {
    await d.send(ANA, "Do you do boats? I'm at 415-555-0142");
    await d.send(ANA, "Do you do RVs?");
    assert.match((await d.send(OWNER, "waiting")).replies[0], /Waiting on you: 2/);
    assert.match((await d.send(OWNER, "save 1")).replies[0], /Answer number 1 first/);
    await d.send(OWNER, "1: Yes, boats from $400"); await d.send(OWNER, "save 1");
    const saved = d.db.prepare("SELECT content FROM ops_knowledge ORDER BY rowid DESC LIMIT 1").get().content;
    assert.equal(saved, "Question: Do you do boats? I'm at [phone]\nAnswer: Yes, boats from $400");
    assert.match((await d.send(OWNER, "close 2")).replies[0], /Closed number 2\. Nothing was sent/);
    assert.equal((await d.send(OWNER, "waiting")).replies[0], "Nobody is waiting on you.");
  });
  it("asks who an unnumbered statement is for, and never sends it to anyone", async () => {
    await d.send(ANA, "Do you do boats?");
    const sent = d.to(ANA).length;
    assert.match((await d.send(OWNER, "Yes from 400")).replies[0], /Is that for a customer\? Start with their number, like "1: Yes from 400"/);
    assert.equal(d.to(ANA).length, sent);
    d.model.reply = () => "A full detail is $180.";
    assert.deepEqual((await d.send(OWNER, "How much is a full detail?")).replies, ["A full detail is $180."]);
  });
  it("says so when the customer can't be reached, and keeps the question open", async () => {
    await d.send(ANA, "Have Bo call me, 415-555-0142");
    d.telegram.fail = (c) => (c.chat_id === "901" ? { error_code: 403, description: "Forbidden: bot was blocked by the user" } : null);
    assert.deepEqual((await d.send(OWNER, "1: Calling now")).replies, ["I couldn't reach Ana. They may have blocked this chat. You can try 415-555-0142."]);
    assert.equal(row(1).status, "open");
  });
});

describe("alerts", () => {
  it("groups questions that come close together, and none is dropped", async () => {
    await d.send(ANA, "Do you do boats?");
    const { replies } = await d.send(ANA, "Do you do RVs?");
    assert.match(replies[0], /I've saved your question for the team/);
    await d.send(ANA, "Do you do planes?");
    assert.equal(d.texts(OWNER).filter((t) => /#\d/.test(t)).length, 1);
    d.later(601); await d.desk.tick();
    const grouped = d.last(OWNER);
    assert.match(grouped.text, /#2[\s\S]*RVs[\s\S]*#3[\s\S]*planes/);
    // A plain reply to a grouped alert is ambiguous.
    assert.match((await d.send(OWNER, { text: "yes", reply_to_message: { message_id: grouped.message_id } })).replies[0], /more than one customer/);
  });
  it("sends a complaint or an emergency at once, even inside the quiet window", async () => {
    await shop.enter(BEN, "Ben");
    await d.send(ANA, "Do you do boats?");
    await d.send(BEN, "You scratched my car!", { name: "Ben" });
    assert.match(d.texts(OWNER).at(-1), /Complaint · Ben/);
    const { replies } = await d.send(BEN, "there's a gas leak in your shop", { name: "Ben" });
    assert.match(replies[0], /call 911/); assert.match(replies[0], /I've sent your message to the team/);
    assert.match(d.texts(OWNER).at(-1), /URGENT · Ben/);
  });
  it("tries the owner again after a failed alert, and doesn't claim it was sent", async () => {
    d.telegram.fail = (c) => (c.chat_id === "555" ? "drop" : null);
    const { replies } = await d.send(ANA, "Do you do boats?");
    assert.match(replies[0], /I've saved your question for the team to review/);
    d.telegram.fail = null; d.later(601); await d.desk.tick();
    assert.match(d.texts(OWNER).at(-1), /boats/);
  });
  it("a shop with nobody paired yet keeps every question until an owner is", async () => {
    const other = await d.shop({ name: "New Shop" });
    await other.enter(BEN, "Ben");
    assert.match((await d.send(BEN, "Do you do boats?")).replies[0], /I've saved your question/);
    const { code } = await d.tool("pairing.issue", { business_id: other.business_id });
    await d.send(778, `/start pair_${code}`);
    await d.desk.tick();
    assert.match(d.texts(778).at(-1), /boats/);
  });
  it("keeps a chatty customer's words once five are open", async () => {
    for (const x of ["boats", "RVs", "planes", "bikes", "trucks", "trains", "tractors"]) await d.send(ANA, `Do you do ${x}?`);
    const open = d.db.prepare("SELECT question FROM ops_escalations WHERE status = 'open'").all();
    assert.equal(open.length, 5);
    assert.match(open.at(-1).question, /trucks\?\nDo you do trains\?\nDo you do tractors\?/);
  });
});

describe("no message is met with silence", () => {
  const files = {
    photo: [{ photo: [{ file_id: "p" }] }, /I've sent your file to the team.*I can't look at pictures/],
    voice: [{ voice: { file_id: "v" } }, /I've sent your file.*can't listen to recordings, but you can type/],
    video: [{ video: { file_id: "v" } }, /can't open files/],
    document: [{ document: { file_id: "f" } }, /can't open files/],
    location: [{ location: { latitude: 1, longitude: 2 } }, /I've sent your message to the team/],
  };
  for (const [kind, [message, reply]] of Object.entries(files)) {
    it(`a ${kind} gets a reply, and the owner gets the ${kind}`, async () => {
      const { replies, body } = await d.send(ANA, message);
      assert.equal(replies.length, 1); assert.match(replies[0], reply);
      const copy = d.to(OWNER).find((c) => c.method === "copyMessage");
      assert.equal(copy.from_chat_id, ANA); assert.equal(copy.message_id === undefined, false);
      assert.match(d.texts(OWNER).at(-1), /Sent a file · Ana/);
      assert.ok(body);
    });
  }
  it("a sticker gets a friendly line and bothers nobody", async () => {
    const before = d.to(OWNER).length;
    assert.deepEqual((await d.send(ANA, { sticker: { file_id: "s" } })).replies, ["Hi! Send me a question any time."]);
    assert.equal(d.to(OWNER).length, before);
  });
  it("their own contact card is saved; someone else's isn't mistaken for theirs", async () => {
    await d.send(ANA, { contact: { phone_number: "+14155550000", first_name: "Cy", user_id: 1 } });
    assert.equal(customer().phone, null);
    assert.match(d.texts(OWNER).at(-1), /shared a contact: Cy \+14155550000/);
    await d.send(ANA, { contact: { phone_number: "+14155550142", first_name: "Ana", user_id: ANA } });
    assert.equal(customer().phone, "+14155550142");
  });
  it("an album gets one reply and every picture reaches the owner", async () => {
    const before = d.to(ANA).length;
    for (let i = 0; i < 4; i++) await d.send(ANA, { photo: [{ file_id: `p${i}` }], media_group_id: "g1" });
    assert.equal(d.to(ANA).length - before, 1);
    assert.equal(d.to(OWNER).filter((c) => c.method === "copyMessage").length, 4);
  });
  it("a caption is answered, and the owner's reply to the picture goes to its sender", async () => {
    d.model.reply = () => "A full detail is $180.";
    const { replies } = await d.send(ANA, { photo: [{ file_id: "p" }], caption: "How much is a full detail?" });
    assert.match(replies[0], /^A full detail is \$180\.\n\nI've sent your file to the team/);
    const copy = d.to(OWNER).find((c) => c.method === "copyMessage");
    await d.send(OWNER, { photo: [{ file_id: "q" }], caption: "Like this", reply_to_message: { message_id: copy.message_id } });
    assert.match(d.texts(ANA).at(-1), /Like this/);
    assert.equal(d.last(ANA).method, "copyMessage"); assert.equal(d.last(ANA).from_chat_id, OWNER);
  });
  it("a corrected message is answered again; a group chat never is", async () => {
    d.model.reply = (q) => (/ceramic/.test(q) ? "Ceramic coating starts at $900." : "ESCALATE");
    assert.equal((await d.send(ANA, "how much is ceramic", { key: "edited_message" })).replies[0], "Ceramic coating starts at $900.");
    assert.deepEqual((await d.send(ANA, "how much is ceramic", { type: "group" })).answer.ops_customer, undefined);
  });
});

describe("safer answers", () => {
  it("a card or ID number is never saved, sent to the AI or shown to the owner", async () => {
    const { replies } = await d.send(ANA, "Charge my card 4111 1111 1111 1111 12/27 123, my ssn is 123-45-6789. Do you do boats?");
    assert.match(replies[0], /I blanked out the private number/);
    const seen = JSON.stringify([d.model.seen, d.calls]) + everything();
    for (const secret of ["4111 1111", "1111 1111", "11111111", "123-45-6789", "12/27"]) assert.equal(seen.includes(secret), false, secret);
    await d.send(OWNER, "1: use 5105 1051 0510 5100");
    assert.match(d.texts(ANA).at(-1), /use \[card number removed\]/);
    const only = await d.send(ANA, "4111111111111111");
    assert.match(only.replies[0], /^I blanked out/);
    assert.equal((JSON.stringify([d.model.seen, d.calls]) + everything()).includes("11111111"), false);
  });
  it("answers the part it can and hands over the rest", async () => {
    d.model.reply = () => "A full detail is $180.\nHANDOFF";
    const { replies } = await d.send(ANA, "How much is a full detail, and can Bo do my boat?");
    assert.equal(replies[0], "A full detail is $180.\n\nI've sent your message to the team and they'll follow up.");
    assert.match(d.texts(OWNER).at(-1), /can Bo do my boat/);
  });
  it("a complaint still reaches the owner when the AI has an answer for it", async () => {
    d.model.reply = () => "Refunds are possible within 7 days.";
    const { replies } = await d.send(ANA, "I want my money back, the paint is ruined");
    assert.match(replies[0], /within 7 days\.\n\nI've sent your message/); assert.match(d.texts(OWNER).at(-1), /Complaint/);
  });
  it("speaks the customer's language, and refuses claims made in it", async () => {
    assert.match((await d.send(ANA, "¿Hacen barcos? Necesito el precio")).replies[0], /Envié su pregunta al equipo/);
    assert.match((await d.send(ANA, "ok")).replies[0], /pregunta/);
    for (const claim of ["Sua reserva está confirmada.", "我已经为您预约了。", "Tôi đã đặt lịch cho bạn.", "Su cita está confirmada."]) {
      d.model.reply = () => claim;
      assert.doesNotMatch((await d.send(BEN, "x") && await d.send(ANA, `mensaje ${claim.length}`)).replies.join(), new RegExp(claim.slice(0, 8)));
    }
  });
});

describe("ordinary words aren't mistaken for a pairing code", () => {
  it("answers them, and still holds back a code that works", async () => {
    d.model.reply = () => "A full detail is $180.";
    for (const text of ["Tuesday 5", "Package 2", "my order is ABC23456", "promo SUMMER25", "apt 3B 5th st"]) {
      assert.deepEqual((await d.send(ANA, text)).replies, ["A full detail is $180."], text);
    }
    const photo = await d.send(ANA, { photo: [{ file_id: "AgACAgIAAxkB-ABCD2345-x_Q" }], caption: "Tuesday 5" });
    assert.match(photo.replies[0], /I've sent your file/);
    const other = await d.shop({ name: "Second" });
    const { code } = await d.tool("pairing.issue", { business_id: other.business_id });
    for (const text of [`my code is ${code}`, `is it ${code.replace("-", " ").toLowerCase()} then`, `pair_${code.replace("-", "")}`]) {
      await d.send(ANA, text);
      assert.equal(JSON.stringify([d.model.seen, d.to(OWNER)]).toUpperCase().replace(/[^A-Z0-9]/g, "").includes(code.replace("-", "")), false, text);
    }
    assert.equal(everything().toUpperCase().includes(code.replace("-", "")), false);
  });
  it("holds back every live code however it is typed, even one that reads like words", async () => {
    const { business_id } = await d.shop({ name: "Second" });
    const put = d.db.prepare("UPDATE ops_pairings SET code_hash = ? WHERE id = (SELECT id FROM ops_pairings WHERE business_id = ? ORDER BY created_at DESC LIMIT 1)");
    await d.tool("pairing.issue", { business_id });
    for (const code of ["JEVTPRQJ", "HKMNPQRS", "ABCDEFGH", "A2B3C4D5", "23456789"]) {
      put.run(crypto.createHash("sha256").update(code).digest("hex"), business_id);
      const [a, b] = [code.slice(0, 4), code.slice(4)];
      for (const text of [`${a}-${b}`, `is it ${a} ${b} then`.toLowerCase(), `${a}${b}`.toLowerCase(), code.split("").join(" "), `${a}. ${b}`]) {
        assert.equal(d.ops.payloadCarriesLiveCode(d.db, { message: { text } }), true, text);
      }
    }
    assert.equal(d.ops.payloadCarriesLiveCode(d.db, { message: { text: "Is the shop open Tuesday at 5?" } }), false);
  });
});

describe("nothing is lost when things break", () => {
  it("a reply that couldn't be sent goes out when Telegram is back, once", async () => {
    d.model.reply = () => "A full detail is $180.";
    d.telegram.fail = () => "drop";
    assert.deepEqual((await d.send(ANA, "How much is a full detail?")).replies, []);
    d.telegram.fail = null; d.later(20); await d.desk.tick(); d.later(20); await d.desk.tick();
    assert.equal(d.texts(ANA).filter((t) => t === "A full detail is $180.").length, 1);
    assert.equal(d.db.prepare("SELECT payload_json FROM ops_outbox WHERE status = 'sent' ORDER BY id DESC").get().payload_json, "{}");
  });
  it("waits as long as Telegram asks, and stops for someone who blocked it", async () => {
    d.model.reply = () => "A full detail is $180.";
    d.telegram.fail = () => ({ error_code: 429, description: "Too Many Requests", parameters: { retry_after: 40 } });
    await d.send(ANA, "How much is a full detail?");
    d.telegram.fail = null; const before = d.to(ANA).length;
    d.later(30); await d.desk.tick(); assert.equal(d.to(ANA).length, before);
    d.later(15); await d.desk.tick(); assert.equal(d.to(ANA).length, before + 1);
    // Only tries to reach her: run in the morning, the jump below also sends the owner's daily summary.
    let tries = 0; d.telegram.fail = ({ chat_id }) => { if (String(chat_id) === String(ANA)) tries++; return { error_code: 403, description: "blocked" }; };
    await d.send(ANA, "How much is a full detail?"); d.later(7200); await d.desk.tick();
    assert.equal(tries, 1);
  });
  it("a message cut off by a crash is answered after the restart; a repeat delivery isn't answered twice", async () => {
    d.model.reply = () => { throw new Error("cut off"); };
    const { body } = await d.send(ANA, "How much is a full detail?");
    d.model.reply = () => "A full detail is $180.";
    assert.equal((await d.post(body)).duplicate, true);
    d.db.prepare("UPDATE ops_inbox SET done_at = NULL, payload_json = ? WHERE update_id = ?")
      .run(JSON.stringify({ type: "message", chatId: ANA, userId: String(ANA), firstName: "Ana", text: "How much is a full detail?", messageId: 1 }), String(body.update_id));
    const before = d.to(ANA).length;
    d.later(200); await d.desk.tick(); await d.desk.tick();
    assert.equal(d.to(ANA).length, before + 1);
  });
  it("messages sent at the same moment are answered in order", async () => {
    d.model.reply = async (q) => { await new Promise((r) => { setTimeout(r, /first/.test(q) ? 60 : 1); }); return `Answer to ${/first/.test(q) ? "first" : "second"}.`; };
    const a = d.send(ANA, "first question?"); await new Promise((r) => { setTimeout(r, 15); });
    await Promise.all([a, d.send(ANA, "second question?")]);
    assert.deepEqual(d.texts(ANA).slice(-2), ["Answer to first.", "Answer to second."]);
  });
  it("words over the speed limit are kept for the next answer", async () => {
    d.model.reply = () => "A full detail is $180.";
    for (let i = 0; i < 24; i++) await d.send(ANA, `message ${i}`);
    assert.match(d.texts(ANA).at(-1), /Too many messages/);
    assert.ok(d.db.prepare("SELECT 1 FROM ops_messages WHERE body = 'message 23'").get());
  });
});
