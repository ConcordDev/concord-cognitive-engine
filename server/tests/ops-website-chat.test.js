// The chat on a client's own website: a stranger with no account asks, the shop's owner
// answers from Telegram, and the stranger sees it. Nobody can read anyone else's chat.
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { openDesk } from "./lib/ops-desk-harness.js";

const OWNER = 555;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);
const photo = (bytes = JPEG, type = "jpeg") => `data:image/${type};base64,${bytes.toString("base64")}`;
let d, shop, ana;
const rows = (table) => d.db.prepare(`SELECT * FROM ${table}`).all();
const everything = () => JSON.stringify(["ops_customers", "ops_messages", "ops_escalations", "ops_inbox", "ops_outbox", "ops_audit", "ops_knowledge", "ops_files"].map(rows));
beforeEach(async () => { d = await openDesk(); shop = await d.shop({ owner: OWNER, websites: ["shine.test"] }); ana = d.visitor(shop.slug); });
afterEach(() => d.close());

describe("a stranger asks on the website", () => {
  it("gets an answer, and finds the conversation again on the next page", async () => {
    d.model.reply = () => "A full detail is $180.";
    const hi = await ana.call("hello");
    assert.equal(hi.shop, "Shine Detailing"); assert.match(hi.greeting, /^Hi, you're chatting with Shine Detailing\./); assert.deepEqual(hi.messages, []); assert.equal(hi.keep_days, 90);
    const r = await ana.say("How much is a full detail?");
    assert.deepEqual(r.messages.map((m) => [m.from, m.text]), [["you", "How much is a full detail?"], ["assistant", "A full detail is $180."]]);
    assert.equal(r.ask_contact, false);
    const again = d.visitor(shop.slug, { secret: ana.secret });
    assert.deepEqual((await again.call("hello")).messages.map((m) => m.text), ["How much is a full detail?", "A full detail is $180."]);
  });

  it("the owner answers from Telegram and the stranger sees it", async () => {
    const r = await ana.say("Do you do boats?");
    assert.match(r.messages.at(-1).text, /You can wait here, or leave a phone number or email/); assert.equal(r.ask_contact, true);
    assert.match(d.texts(OWNER).at(-1), /#1 Question · A website visitor[\s\S]*Do you do boats\?/);
    const { replies } = await d.send(OWNER, "1: Yes, up to 24 feet.", { name: "Bo" });
    assert.match(replies[0], /^Sent to A website visitor\. They have the chat open\./);
    const seen = await ana.call("poll");
    assert.deepEqual(seen.messages.map((m) => [m.from, m.text]), [["team", "Yes, up to 24 feet."]]);
    assert.deepEqual((await ana.call("poll")).messages, [], "and only once");
  });

  it("the owner is told when nobody is there to read it, and how else to reach them", async () => {
    await ana.say("Do you do boats?");
    d.later(3600);
    assert.match((await d.send(OWNER, "1: Yes.")).replies[0], /^Saved for A website visitor\. They'll see it when they come back to your website\. They left no phone number or email\./);
    await ana.say("Do you do planes?");
    const thanks = await ana.call("contact", { name: "Ana", reach: "415-555-0142" });
    assert.match(thanks.messages.at(-1).text, /^Thanks, Ana\. The team has your details now\./);
    assert.match(d.texts(OWNER).at(-1), /#\d+ Ana left a way to reach them\.\nPhone: 415-555-0142/);
    d.later(3600);
    assert.match((await d.send(OWNER, "2: No planes.")).replies[0], /^Saved for Ana\..* To reach them now, use 415-555-0142\./);
  });

  it("a number left after the owner answered still reaches the owner", async () => {
    await ana.say("Do you do boats?");
    await d.send(OWNER, "1: Yes.");
    assert.match((await ana.call("contact", { name: "Ana", reach: "415-555-0142" })).messages.at(-1).text, /The team has your details now/);
    assert.match(d.texts(OWNER).at(-1), /#1 Ana left a way to reach them\.\nPhone: 415-555-0142/);
  });

  it("doesn't say the owner has the details when no owner is connected", async () => {
    const quiet = await d.shop({ name: "Quiet Shop", websites: ["shine.test"] });
    const v = d.visitor(quiet.slug);
    await v.say("Do you do boats?");
    assert.match((await v.call("contact", { name: "Ana", reach: "ana@mail.test" })).messages.at(-1).text, /I've saved your details for the team\./);
  });

  it("the contact form takes a phone number or an email and nothing else", async () => {
    await ana.say("Do you do boats?");
    for (const reach of ["", "call me", "123", "@ana"]) assert.equal((await ana.call("contact", { name: "Ana", reach })).status, 400, reach);
    assert.equal((await ana.call("contact", { name: "<b>Ana</b>", reach: "ana@mail.test" })).ok, true);
    assert.deepEqual(d.db.prepare("SELECT name, phone, email FROM ops_customers").get(), { name: "bAnab", phone: null, email: "ana@mail.test" });
  });

  it("a photo reaches the owner, and is not kept after that", async () => {
    const r = await ana.say("Can you fix this dent?", { photo: photo() });
    assert.equal(r.ok, true);
    const sent = d.to(OWNER).filter((c) => c.method === "sendPhoto");
    assert.equal(sent.length, 1); assert.ok(sent[0].photo.bytes.equals(JPEG)); assert.equal(sent[0].photo.type, "image/jpeg");
    assert.match(d.texts(OWNER).at(-1), /Can you fix this dent\?/);
    assert.deepEqual(rows("ops_files"), []);
  });

  it("a photo waits for Telegram to come back, then is sent once", async () => {
    d.telegram.fail = () => "drop";
    const r = await ana.say("", { photo: photo() });
    assert.doesNotMatch(r.messages.at(-1).text, /I sent|has it now/i);
    assert.equal(rows("ops_files").length, 1);
    d.telegram.fail = null;
    for (let i = 0; i < 4; i++) { d.later(600); await d.desk.tick(); }
    assert.equal(d.to(OWNER).filter((c) => c.method === "sendPhoto").length, 1);
    assert.deepEqual(rows("ops_files"), []);
  });

  it("refuses what isn't a picture", async () => {
    for (const bad of ["x", "https://evil.test/a.jpg", photo(Buffer.alloc(400, 1)), photo(JPEG, "svg+xml"), photo(Buffer.from("<svg onload=alert(1)>".repeat(20)), "png"), photo(Buffer.concat([JPEG, Buffer.alloc(2_500_000)]))]) {
      const r = await ana.say("look", { photo: bad });
      assert.equal(r.status, 400); assert.equal(r.error, "photo_not_readable");
    }
    assert.equal((await ana.say("look", { photo: photo(Buffer.concat([JPEG, Buffer.alloc(4_000_000)])) })).error, "photo_too_large");
    assert.deepEqual(rows("ops_files"), []); assert.deepEqual(rows("ops_customers"), []);
  });

  it("tells the owner honestly that a file can't be shown there", async () => {
    await ana.say("Do you do boats?");
    const alert = d.to(OWNER).at(-1).message_id;
    const { replies } = await d.send(OWNER, { photo: [{ file_id: "f" }], reply_to_message: { message_id: alert } });
    assert.match(replies[0], /website chat can't show files yet\. Answer in words/);
    assert.deepEqual((await ana.call("poll")).messages, []);
  });

  it("answers the same message once, however often the page sends it", async () => {
    d.model.reply = () => "A full detail is $180.";
    const said = { id: "same-message-1", text: "How much?" };
    const first = await ana.call("say", said);
    ana.last = 0;
    const second = await ana.call("say", said);
    assert.deepEqual(second.messages, first.messages); assert.equal(d.model.seen.length, 1);
  });

  it("a message cut off by a restart is answered when the server is back", async () => {
    d.model.reply = () => "A full detail is $180.";
    await ana.call("hello");
    const { takeArrival } = await import("../lib/ops-client-records.js");
    const identity = ana.identity(shop.business_id);
    takeArrival(d.db, "web", `${identity}:cut-off-message`, { business_id: shop.business_id, identity, text: "How much?", media: null }, { now: () => Date.now() });
    d.later(600); await d.desk.tick();
    assert.deepEqual((await ana.call("poll")).messages.map((m) => m.text), ["How much?", "A full detail is $180."]);
    d.later(600); await d.desk.tick();
    assert.equal(d.model.seen.length, 1);
  });

  it("speaks their language", async () => {
    assert.match((await ana.say("¿Cuánto cuesta lavar un barco? Necesito saber el precio")).messages.at(-1).text, /Puede esperar aquí o dejar un teléfono o correo/);
  });
});

describe("a stranger's chat is theirs", () => {
  it("another browser, and the same browser at another shop, see nothing of it", async () => {
    await ana.say("My gate word is pelican");
    const other = await d.shop({ name: "Other Shop", websites: ["shine.test"] });
    const same = d.visitor(other.slug, { secret: ana.secret });
    for (const v of [d.visitor(shop.slug), same]) {
      assert.deepEqual((await v.call("hello")).messages, []); assert.deepEqual((await v.call("poll")).messages, []);
      await v.say("What was said before?");
      assert.doesNotMatch(JSON.stringify(d.model.seen.at(-1)), /pelican/);
    }
  });

  it("the server never keeps the secret that opens it, or shows it to the owner", async () => {
    await ana.say("Do you do boats?");
    assert.equal(everything().includes(ana.secret), false); assert.equal(JSON.stringify(d.calls).includes(ana.secret), false);
  });

  it("needs a real secret", async () => {
    for (const visitor of ["", "a", "x".repeat(44), "x".repeat(42) + "=", null, 7, {}]) {
      const r = await ana.call("say", { visitor, id: "message-id-1", text: "hi" });
      assert.equal(r.status, 400); assert.equal(r.error, "visitor_required");
    }
    assert.deepEqual(rows("ops_customers"), []);
  });

  it("private numbers are blanked before anything is kept", async () => {
    const r = await ana.say("Charge 4111 1111 1111 1111 please");
    assert.doesNotMatch(JSON.stringify(r), /4111 1111/); assert.equal(everything().includes("4111 1111"), false);
    assert.doesNotMatch(JSON.stringify(d.calls), /4111 1111/);
  });

  it("a working pairing code typed here goes no further", async () => {
    const { code } = await d.tool("pairing.issue", { business_id: shop.business_id });
    const seen = d.model.seen.length;
    const r = await ana.say(`my code is ${code}`);
    assert.equal(r.ok, true); assert.ok(r.notice); assert.equal(d.model.seen.length, seen);
    assert.equal(everything().includes(code), false); assert.equal(JSON.stringify(d.to(OWNER)).includes(code), false);
  });

  it("deleting it, by button or by asking, leaves nothing here", async () => {
    await ana.say("Have Bo call me, 415-555-0142", { photo: photo() });
    assert.equal((await ana.call("forget")).forgotten, true);
    assert.equal(everything().includes("415-555-0142"), false); assert.deepEqual(rows("ops_files"), []);
    const ben = d.visitor(shop.slug);
    await ben.say("Have Bo call me, 415-555-0199");
    const r = await ben.say("Please delete my data");
    assert.equal(r.forgotten, true); assert.match(r.notice, /I deleted your/); assert.equal(everything().includes("415-555-0199"), false);
  });
});

describe("only where the shop wants it", () => {
  it("answers its own websites, with or without www, and our own chat page", async () => {
    for (const origin of ["https://shine.test", "https://www.shine.test", "http://shine.test", "https://concord-os.org"]) {
      const r = await d.visitor(shop.slug, { origin }).call("hello");
      assert.equal(r.ok, true, origin); assert.equal(r.allow, origin);
    }
  });
  it("other sites, lookalikes and missing origins get one answer, and no permission to read it", async () => {
    for (const origin of ["https://evil.test", "https://shine.test.evil.test", "https://notshine.test", "https://a.shine.test", "null", "file://", "javascript:1", null]) {
      const r = await d.visitor(shop.slug, { origin }).call("hello");
      assert.equal(r.status, 404, origin); assert.equal(r.error, "chat_unavailable"); assert.equal(r.allow, null);
    }
    const missing = await d.visitor("no-such-shop").call("hello");
    assert.equal(missing.error, "chat_unavailable");
  });
  it("a shop that isn't live answers the same way", async () => {
    d.db.prepare("UPDATE ops_businesses SET payment_status = 'pending', payment_override_by = NULL WHERE business_id = ?").run(shop.business_id);
    assert.equal((await ana.call("hello")).error, "chat_unavailable"); assert.equal((await ana.say("hi")).error, "chat_unavailable");
    d.ops.setPaymentOverride(d.db, shop.business_id, { by: "owner", role: "owner" });
    assert.equal((await ana.call("hello")).ok, true);
  });
  it("allows in-chat booking only after the web flag is enabled", async () => {
    const url = "https://concord-os.org/book/DEMO_TIYA_TOKEN";
    await d.tool("booking.configure", {
      business_id: shop.business_id, mode: "ask",
      services: [{ name: "Consultation", minutes: 45, price: "$85" }],
    });
    await d.tool("agent.configure", { business_id: shop.business_id, booking_url: url, web_booking_enabled: false });
    const off = await d.visitor(shop.slug).say("Can I book a consultation?");
    assert.equal(off.messages.at(-1).text, `You can pick a time here: ${url}`);
    assert.deepEqual(rows("ops_bookings"), []);

    await d.tool("agent.configure", { business_id: shop.business_id, web_booking_enabled: true });
    const on = await d.visitor(shop.slug).say("Can I book a consultation Thursday at 2?");
    assert.match(on.messages.at(-1).text, /Consultation/);
  });
  it("grounds gateway knowledge only in saved service, policy and booking rows", async () => {
    await d.tool("booking.configure", {
      business_id: shop.business_id, mode: "ask", jobs_at_once: 2, notice_minutes: 180,
      services: [{ name: "Signed vessel", minutes: 45, price: "$180" }],
    });
    await d.tool("knowledge.add", {
      business_id: shop.business_id, text: "Cancellation policy: changes need 24 hours of notice.",
    });
    d.model.reply = () => "Saved consultation facts are clear.";
    await ana.say("What are the saved service rules?");
    const system = d.model.seen.at(-1)[0].content;
    assert.match(system, /Saved service: Signed vessel\. Duration: 45 minutes\. Price: \$180\./);
    assert.match(system, /Saved booking capacity: 2 jobs at a time/);
    assert.match(system, /Saved business fact or policy:\nCancellation policy/);
    assert.doesNotMatch(system, /http:|catalog\.json|client-site data/i);
  });
  it("takes only real website addresses, and gives back the line to paste", async () => {
    const set = (websites) => d.tool("agent.configure", { business_id: shop.business_id, websites });
    const ok = await set(["https://www.Shine.example/about", "shine.example", "shop.co.uk"]);
    assert.deepEqual(ok.config.websites, ["shine.example", "shop.co.uk"]);
    assert.equal(ok.website_line, `<script async src="https://concord-os.org/embed/chat.js" data-shop="${shop.slug}"></script>`);
    for (const bad of [["localhost"], ["127.0.0.1"], ["http://192.168.1.4"], ["*"], ["*.example.com"], ["com"], ["shine.example:8080"], ["https://a@shine.example"], ["a.test", "b.test", "c.test", "d.test", "e.test", "f.test"]]) {
      assert.equal((await set(bad)).error, "invalid_websites", bad.join());
    }
    assert.equal((await set(null)).config.websites, undefined);
  });
  it("broken requests are refused quietly", async () => {
    for (const raw of ["", "null", "[", "7", '"x"']) assert.equal((await ana.call("hello", {}, { raw })).status, 400, raw);
    assert.equal((await ana.call("delete_everything")).status, 404);
    assert.equal((await ana.call("say", { id: "message-id-1" })).error, "nothing_said");
    assert.equal((await ana.call("say", { text: "hi" })).error, "message_id_required");
    assert.equal((await ana.call("say", { id: "message-id-2", text: { a: 1 } })).error, "nothing_said");
  });
});

describe("nobody can use it up", () => {
  it("one address can't flood a shop, and a new minute starts again", async () => {
    const { WEB_LIMITS } = await import("../lib/ops-web-chat.js");
    d.model.reply = () => "Yes.";
    const many = async (n, v) => { let ok = 0; for (let i = 0; i < n; i++) if ((await v.say(`question ${i}`)).status === 200) ok += 1; return ok; };
    assert.equal(await many(WEB_LIMITS.address.say[0] + 5, ana), WEB_LIMITS.address.say[0]);
    assert.equal((await d.visitor(shop.slug, { address: "198.51.100.9" }).say("hi")).ok, true, "someone else still gets through");
    d.later(61);
    assert.equal((await ana.say("hi again")).ok, true);
  });
  it("new secrets from one address don't make endless customers", async () => {
    let made = 0;
    for (let i = 0; i < 40; i++) { if (i % 20 === 19) d.later(61); if ((await d.visitor(shop.slug).say("hi")).ok) made += 1; }
    assert.equal(made, 30); assert.equal(rows("ops_customers").length, 30);
  });
  it("one home line with many addresses counts as one", async () => {
    let made = 0;
    for (let i = 0; i < 40; i++) { if (i % 20 === 19) d.later(61); if ((await d.visitor(shop.slug, { address: `2001:db8:1:2::${i + 1}` }).say("hi")).ok) made += 1; }
    assert.equal(made, 30);
  });
  it("many strangers shouting at once buzz the owner a few times, and every one is on the list", async () => {
    for (let i = 0; i < 12; i++) await d.visitor(shop.slug, { address: `198.51.100.${i + 1}` }).say("I want to talk to a person, call me at 415-555-0142");
    const alerts = () => d.texts(OWNER).filter((t) => /#\d/.test(t));
    assert.equal(alerts().length, 6, "five at once, and one shared");
    assert.equal(rows("ops_escalations").filter((e) => e.status === "open").length, 12);
    await d.visitor(shop.slug, { address: "198.51.100.99" }).say("There is a fire and someone is hurt, this is an emergency");
    assert.match(alerts().at(-1), /URGENT/, "an emergency still gets through");
    for (let i = 0; i < 3; i++) { d.later(601); await d.desk.tick(); }
    assert.equal(rows("ops_escalations").filter((e) => !e.notified_at).length, 0, "nobody is left out");
  });
});

describe("booking", () => {
  const TOKEN = "Zb9xQ2_7c1LrT-44kPq0aVnE3sWd8uYh";
  const page = `https://concord-os.org/book/${TOKEN}`;
  const booking = (more = {}) => ({ client: "Ana", service: "Full detail", staff: "Unassigned", date: "2027-01-09", time: "14:30", duration: 90, contact: { phone: "415-555-0142", email: "" }, notes: "Blue van", ...more });
  const set = (args) => d.tool("agent.configure", { business_id: shop.business_id, ...args });

  it("the agent knows the booking page, and its link arrives whole", async () => {
    await set({ booking_url: page });
    d.model.reply = () => `You can pick a time here: ${page}`;
    assert.equal((await ana.say("How do I book?")).messages.at(-1).text, `You can pick a time here: ${page}`);
    assert.ok(d.model.seen.at(-1)[0].content.includes(`Booking page, where customers pick a time themselves: ${page}`));
    assert.equal((await ana.call("hello")).booking_url, page);
  });
  it("a booking request the agent can't settle still offers the page", async () => {
    await set({ booking_url: page });
    assert.ok((await ana.say("I want to book an appointment for Saturday")).messages.at(-1).text.endsWith(`You can also pick a time here: ${page}`));
  });
  it("the owner is told about a booking only when the page and the shop name each other", async () => {
    const { bookingAlerts, shopSlug, tellShopOfBooking } = await import("../lib/ops-booking-alert.js");
    const tell = (more, token = TOKEN) => tellShopOfBooking(d.db, { shop: shop.slug, token, booking: booking(more) });
    assert.equal(tell(), false); assert.equal(bookingAlerts(d.db, shop.slug, TOKEN), "not_linked");
    await set({ booking_url: page });
    assert.equal(tell({}, "another-token"), false); assert.equal(bookingAlerts(d.db, shop.slug, TOKEN), "on");
    assert.equal(tell({ notes: "card 4111 1111 1111 1111" }), true);
    await d.desk.tick();
    assert.equal(d.texts(OWNER).findLast((text) => /New booking: Full detail/.test(text)), "Shine Detailing\n\nNew booking: Full detail\nSaturday, January 9 at 2:30 PM, 90 minutes\n\nAna\n415-555-0142\nNote: card [card number removed]\n\nThey were not sent a confirmation. Call or text them if you want to confirm it.");
    assert.equal(shopSlug(`https://concord-os.org/ask/${shop.slug}`), shop.slug); assert.equal(shopSlug(shop.slug), shop.slug); assert.equal(shopSlug("not a shop"), null);
    const quiet = await d.shop({ name: "Quiet Shop", booking_url: page });
    assert.equal(bookingAlerts(d.db, quiet.slug, TOKEN), "no_owner");
  });
  it("a flood of bookings stops buzzing the owner after twenty in an hour, and says so", async () => {
    const { tellShopOfBooking } = await import("../lib/ops-booking-alert.js");
    await set({ booking_url: page });
    const told = Array.from({ length: 30 }, () => tellShopOfBooking(d.db, { shop: shop.slug, token: TOKEN, booking: booking() })).filter(Boolean).length;
    assert.equal(told, 20);
    await d.desk.tick();
    assert.ok(d.texts(OWNER).some((text) => /I'll stop sending them for now/.test(text)));
  });
  it("a booking on the public page reaches the owner, and the page says only what is true", async () => {
    const map = new Map();
    (await import("../domains/services.js")).default((domain, name, fn) => map.set(name, fn));
    const run = (user, name, p) => map.get(name)({ actor: { userId: user }, userId: user }, { id: null, data: p, meta: {} }, p);
    const before = { state: globalThis._concordSTATE, db: globalThis._concordDB };
    Object.assign(globalThis, { _concordSTATE: {}, _concordDB: d.db });
    try {
      const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
      const make = (more) => run("bo", "booking-link-create", { businessName: "Shine Detailing", services: [{ name: "Wash", duration: 30, price: 40 }], ...more });
      assert.equal(make({ shop: "Not A Shop!" }).ok, false);
      const { link } = make({ shop: `https://concord-os.org/ask/${shop.slug}` }).result;
      assert.equal(link.shop, shop.slug);
      const state = () => run("bo", "booking-link-list", {}).result.links.find((l) => l.id === link.id).alerts;
      const book = (time) => run("anon", "booking-page-book", { token: link.token, date, time, service: "Wash", staff: "Any", name: "Ana", phone: "415-555-0142" }).result.note;
      assert.equal(state(), "not_linked"); assert.match(book("09:00"), /The business will see your booking/);
      await set({ booking_url: `https://concord-os.org/book/${link.token}` });
      assert.equal(state(), "on"); assert.match(book("10:00"), /does not send confirmations\. The business is being told about your booking now/);
      await d.desk.tick();
      assert.match(d.texts(OWNER).at(-1), /New booking: Wash[\s\S]*at 10:00 AM, 30 minutes[\s\S]*415-555-0142/);
      assert.equal(JSON.stringify(run("anon", "booking-page-view", { token: link.token, date })).includes(shop.slug), false, "the public page doesn't name the shop's agent");
    } finally { Object.assign(globalThis, { _concordSTATE: before.state, _concordDB: before.db }); }
  });
});
