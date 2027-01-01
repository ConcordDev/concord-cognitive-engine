// A shop's other doors: texts, missed calls, Messenger, Instagram, WhatsApp and forwarded mail.
// Real routes over HTTP, with a pretend Twilio and a pretend Meta that record what they get.
// The rules under test: only the provider can speak for a customer, nobody is written to who
// didn't write or call first, and STOP means stop.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { openDesk } from "./lib/ops-desk-harness.js";
import { readForwarded, readMeta } from "../lib/ops-doors-in.js";
import { pieces, readIdentity } from "../lib/ops-doors.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { isDoorRequest } from "../middleware/csrf.js";

const BO = 501, ANA = "+12125550111", LEO = "+12125550122", LINE = "+12125550199";
const MONDAY = Date.parse("2027-01-04T15:00:00Z"); // ten in the morning in New York
const TOKEN = "twilio-test-token", SECRET = "meta-test-secret", MAIL = "m".repeat(32);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);

describe("reading what comes in", () => {
  it("opens exactly the routes a provider uses", () => {
    const yes = [["POST", "sms/text"], ["POST", "sms/call"], ["POST", "meta"], ["GET", "meta"], ["POST", `mail/${MAIL}`]];
    const no = [["GET", "sms/text"], ["PUT", "meta"], ["POST", "sms/text/"], ["POST", "sms/other"], ["POST", "mail/short"], ["POST", "meta/x"], ["POST", ""]];
    for (const [m, p] of yes) assert.ok(isDoorRequest(m, `/api/channels/doors/${p}`), p);
    for (const [m, p] of no) assert.ok(!isDoorRequest(m, `/api/channels/doors/${p}`), p);
  });
  it("reads Meta's three shapes and skips echoes, receipts and junk", () => {
    assert.deepEqual(readMeta({ object: "page", entry: [{ id: "111", messaging: [{ sender: { id: "999" }, message: { mid: "a", text: "hi" } }, { sender: { id: "111" }, message: { mid: "b", text: "us", is_echo: true } }, { sender: { id: "999" }, read: { watermark: 1 } }] }] }).map((m) => [m.kind, m.address, m.person, m.text]), [["fb", "111", "999", "hi"]]);
    assert.deepEqual(readMeta({ object: "instagram", entry: [{ id: "222", messaging: [{ sender: { id: "888" }, message: { mid: "c", attachments: [{ type: "image", payload: { url: "https://x" } }] } }] }] }).map((m) => [m.kind, m.file.kind]), [["ig", "photo"]]);
    const wa = readMeta({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "333" }, contacts: [{ wa_id: "12125550111", profile: { name: "Ana" } }], messages: [{ id: "w", from: "12125550111", type: "text", text: { body: "hola" } }] } }, { value: { statuses: [{ id: "x" }] } }] }] });
    assert.deepEqual(wa.map((m) => [m.address, m.person, m.name, m.text]), [["333", ANA, "Ana", "hola"]]);
    for (const junk of [null, {}, { object: "page", entry: [null, { messaging: [null, {}] }] }, { object: "page", entry: "x" }]) assert.deepEqual(readMeta(junk), []);
  });
  it("finds who really wrote a forwarded mail", () => {
    const m = readForwarded({ from: "Bo <bo@shop.test>", subject: "Fwd: Price?", text: "fyi\n\n---------- Forwarded message ---------\nFrom: Ana Lopez <ana@x.test>\nDate: Mon, Jan 4\nSubject: Price?\nTo: <bo@shop.test>\n\nHow much is a full detail?" });
    assert.deepEqual(m, { from: "Ana Lopez <ana@x.test>", subject: "Price?", body: "How much is a full detail?" });
    assert.equal(readForwarded({ from: "a@b.test", html: "<style>x{}</style><p>Hello&nbsp;there</p>" }).body, "Hello there");
  });
  it("cuts long messages at a sentence, and never loses a word", () => {
    const long = Array.from({ length: 120 }, (_, i) => `Sentence number ${i}.`).join(" "), cut = pieces(long, 900);
    assert.ok(cut.length > 1 && cut.every((p) => Buffer.byteLength(p) <= 900)); assert.equal(cut.join(" "), long);
    assert.ok(pieces("好".repeat(700), 900).every((p) => Buffer.byteLength(p) <= 900));
    assert.equal(readIdentity("telegram:5"), null); assert.equal(readIdentity("sms:+1:door_x"), null);
  });
});

describe("the doors, over HTTP", () => {
  let d, shop, other, fake, doors, n = 0, sid = 0;
  const sent = [], api = { fail: null };
  before(async () => {
    fake = http.createServer((req, res) => {
      const parts = []; req.on("data", (c) => parts.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(parts).toString(), url = new URL(req.url, "http://x"), json = (b, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
        if (url.pathname.startsWith("/pic")) { res.writeHead(200, { "content-type": "image/png" }); return res.end(url.pathname === "/pic/real" ? PNG : Buffer.from("<html>not a picture</html>".repeat(20))); }
        if (url.pathname.endsWith("IncomingPhoneNumbers.json")) return json({ incoming_phone_numbers: url.searchParams.get("PhoneNumber").startsWith("+1212") ? [{ phone_number: url.searchParams.get("PhoneNumber") }] : [] });
        if (req.method === "GET") { const id = url.pathname.split("/").pop(); return req.headers.authorization === "Bearer page-key" ? json({ id, name: "Shine", instagram_business_account: { id: `9${id}` } }) : json({ error: { code: 190 } }, 400); }
        if (url.pathname.endsWith("subscribed_apps")) return json({ success: true });
        const bad = api.fail?.(url.pathname, raw);
        if (bad) return json(bad.body || {}, bad.status);
        const m = url.pathname.startsWith("/2010") ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
        sent.push({ path: url.pathname, to: m.To || m.recipient?.id || m.to, text: m.Body || m.message?.text || m.text?.body, from: m.From });
        return json({ sid: `SM${sent.length}`, message_id: `mid${sent.length}`, messages: [{ id: `wamid${sent.length}` }] });
      });
    });
    await new Promise((r) => { fake.listen(0, "127.0.0.1", r); });
    const base = `http://127.0.0.1:${fake.address().port}`;
    __setPublicFetchTestTransport((url, init) => (String(url).startsWith(`${base}/`) ? fetch(url, init) : assert.fail(`went to ${url}`))); // the real guard refuses this machine
    d = await openDesk({ env: { OPS_DOORS: "sms,meta,mail", TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: TOKEN, TWILIO_API_BASE_URL: base, META_GRAPH_BASE_URL: base, META_APP_SECRET: SECRET, META_VERIFY_TOKEN: "hello-token", OPS_MAIL_KEY: MAIL, CONCORD_PUBLIC_URL: "https://shop.test", CONCORD_CONNECTOR_TOKEN_KEY: "k".repeat(40) } });
    doors = await import("../lib/ops-doors.js");
  });
  after(() => { __setPublicFetchTestTransport(null); fake.close(); fake.closeAllConnections?.(); d.close(); });
  const tick = () => d.desk.tick(Date.now() + d.clock.offset);
  const at = (ms) => { d.clock.offset = ms - Date.now(); };
  const until = async (ok, what) => { for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise((r) => { setTimeout(r, 5); }); } assert.fail(`still waiting for ${what}`); };
  const quiet = async () => { await until(() => !d.db.prepare("SELECT 1 FROM ops_inbox WHERE channel = 'door' AND done_at IS NULL").get(), "messages to be answered"); await tick(); };
  const twilio = async (what, params, { token = TOKEN } = {}) => {
    const path = `/api/channels/doors/sms/${what}`, sign = crypto.createHmac("sha1", token).update(`https://shop.test${path}${Object.keys(params).sort().map((k) => k + params[k]).join("")}`).digest("base64");
    const r = await fetch(`${d.url}${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign }, body: new URLSearchParams(params) });
    return { status: r.status, text: await r.text() };
  };
  const text = async (from, body, more = {}) => { const before = sent.length, r = await twilio("text", { From: from, To: LINE, Body: body, MessageSid: `SMin${++sid}`, NumMedia: "0", ...more }); await quiet(); await new Promise((r2) => { setTimeout(r2, 25); }); return { ...r, got: sent.slice(before).filter((m) => m.to === from).map((m) => m.text) }; };
  const ring = async (from, more = {}) => { const r = await twilio("call", { From: from, To: LINE, CallSid: `CA${++sid}`, ...more }); await tick(); return r; };
  const graph = async (body, { secret = SECRET } = {}) => {
    const raw = JSON.stringify(body), r = await fetch(`${d.url}/api/channels/doors/meta`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}` }, body: raw });
    await quiet(); return r.status;
  };
  const page = (id, person, words, mid = `m${++sid}`, object = "page") => ({ object, entry: [{ id, messaging: [{ sender: { id: person }, recipient: { id }, message: { mid, ...(typeof words === "string" ? { text: words } : words) } }] }] });
  const last = () => d.texts(BO + n).at(-1) || "";
  const own = async (words, more) => { const r = (await d.send(BO + n, more ? { text: words, ...more } : words, { name: "Bo" })).replies.join("\n"); await tick(); return r; };

  beforeEach(async () => {
    n += 1000; sent.length = 0; api.fail = null; d.model.on = true; d.model.reply = () => "A full detail is $180."; d.ops._resetOpsRateLimits(); at(MONDAY);
    process.env.OPS_DOORS = "sms,meta,mail";
    d.db.exec("DELETE FROM ops_doors; DELETE FROM ops_door_log; DELETE FROM ops_customers; DELETE FROM ops_messages; DELETE FROM ops_outbox");
    shop = await d.shop({ owner: BO + n });
    while (!d.texts(BO + n).length) await new Promise((r) => { setTimeout(r, 5); });
    assert.ok((await doors.openDoor(d.db, { business_id: shop.business_id, kind: "sms", address: LINE, calls: true })).ok);
  });

  it("answers a text, once, and says how to stop the first time only", async () => {
    const a = await text(ANA, "how much is a full detail?", { MessageSid: "SAME" });
    assert.equal(a.status, 200); assert.deepEqual(a.got, ["A full detail is $180.\n\nReply STOP to get no more texts."]); assert.equal(sent[0].from, LINE);
    assert.deepEqual((await text(ANA, "how much is a full detail?", { MessageSid: "SAME" })).got, [], "sent twice by Twilio");
    assert.deepEqual((await text(ANA, "and for an SUV?")).got, ["A full detail is $180."]);
  });

  it("the owner hears who it was, and their answer goes back as a text", async () => {
    d.model.reply = () => "ESCALATE";
    await text(ANA, "can someone call me about a boat?");
    assert.match(last(), /\+12125550111/);
    assert.match(await own("1: Sure, we do boats"), /^Sent to/);
    assert.equal(sent.at(-1).to, ANA); assert.match(sent.at(-1).text, /From Shine Detailing:\n\nSure, we do boats/);
  });

  it("refuses anything Twilio or Meta didn't sign", async () => {
    assert.equal((await twilio("text", { From: ANA, To: LINE, Body: "hi", MessageSid: "X" }, { token: "wrong" })).status, 403);
    assert.equal((await twilio("call", { From: ANA, To: LINE, CallSid: "X" }, { token: "wrong" })).status, 403);
    assert.equal(await graph(page("111", "999", "hi"), { secret: "wrong" }), 403);
    assert.equal((await fetch(`${d.url}/api/channels/doors/mail/${"x".repeat(32)}`, { method: "POST" })).status, 403);
    const big = { method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body: Buffer.alloc(13 * 1024 * 1024) };
    assert.equal(await fetch(`${d.url}/api/channels/doors/mail/${"x".repeat(32)}`, big).then((r) => r.status, () => "cut off"), 403, "the key is checked before the mail is read");
    assert.equal(sent.length, 0); assert.equal(d.db.prepare("SELECT COUNT(*) AS n FROM ops_customers").get().n, 0);
  });

  it("is shut until the site's owner switches it on", async () => {
    process.env.OPS_DOORS = "";
    assert.equal((await twilio("text", { From: ANA, To: LINE, Body: "hi", MessageSid: "X1" })).status, 404);
    assert.equal(await graph(page("111", "999", "hi")), 404);
    assert.equal((await fetch(`${d.url}/api/channels/doors/mail/${MAIL}`, { method: "POST" })).status, 404);
  });

  it("STOP stops everything, even after they're forgotten, until START", async () => {
    d.model.reply = () => "ESCALATE"; await text(ANA, "do you do boats?");
    sent.length = 0;
    await text(ANA, "STOP", { OptOutType: "STOP" });
    assert.match(last(), /texted STOP/); assert.equal(sent.length, 0);
    assert.match(await own("1: yes we do"), /couldn't reach/); assert.equal(sent.length, 0);
    assert.deepEqual((await text(ANA, "hello?")).got, []);
    await ring(ANA); assert.equal(sent.length, 0, "not even after a missed call");
    d.ops.ensureOpsSchema(d.db); d.db.exec("DELETE FROM ops_customers");
    assert.deepEqual((await text(ANA, "hello?")).got, []);
    d.model.reply = () => "Yes.";
    await text(ANA, "START"); assert.equal((await text(ANA, "how much is it?")).got.length, 1);
  });

  it("plain words for stop count too, and get one line back", async () => {
    await text(ANA, "how much?");
    assert.deepEqual((await text(ANA, "stop texting me")).got, ["You won't get any more texts from Shine Detailing. Text START to change that."]);
    assert.deepEqual((await text(ANA, "stop texting me")).got, [], "one line, not one each time"); assert.equal(d.texts(BO + n).filter((t) => /texted STOP/.test(t)).length, 1);
  });

  it("if Twilio says they stopped, we believe it", async () => {
    await text(ANA, "how much?"); api.fail = () => ({ status: 400, body: { code: 21610 } });
    await text(ANA, "and SUVs?"); api.fail = null;
    assert.deepEqual((await text(ANA, "hello?")).got, []);
  });

  it("texts back after a missed call, once, and never a hidden or foreign number", async () => {
    const r = await ring(ANA);
    assert.match(r.text, /<Say>Sorry, Shine Detailing can&#39;t pick up right now\. We&#39;ll text you in a moment\.<\/Say><Hangup\/>/);
    assert.match(sent[0].text, /^Hi, this is Shine Detailing\. Sorry we missed your call! [\s\S]*Reply STOP/); assert.match(last(), /Missed call from \+12125550111\. I texted them/);
    await ring(ANA); await ring(ANA); assert.equal(sent.length, 1);
    for (const from of ["anonymous", "+266696687", "+447700900123", LINE]) { const q = await ring(from); assert.doesNotMatch(q.text, /text you/); }
    assert.equal(sent.length, 1);
    assert.equal((await text(ANA, "how much is a full detail?")).got.length, 1);
    d.db.prepare("UPDATE ops_doors SET calls = 0").run();
    assert.match((await ring(LEO)).text, /<Reject\/>/); assert.equal(sent.filter((m) => m.to === LEO).length, 0);
  });

  it("nobody is texted who didn't write or call first", async () => {
    const door = doors.listDoors(d.db)[0];
    const r = await doors.sendAtDoor(d.db, `sms:${LEO}:${door.door_id}`, { text: "Buy now" });
    assert.equal(r.description, "they_never_wrote_first"); assert.equal(sent.length, 0);
  });

  it("books by text, with a reminder", async () => {
    await own("service: Full detail, 2 hours, $180"); await own("take bookings");
    await text(ANA, "book a full detail wednesday at 2pm"); assert.match(sent.at(-1).text, /isn't booked yet/);
    await own("yes b1"); assert.match(sent.at(-1).text, /^You're booked with Shine Detailing/);
    at(Date.parse("2027-01-05T20:00:00Z")); await tick(); assert.match(sent.at(-1).text, /^Reminder from Shine Detailing/);
  });

  it("a day's limit holds messages back instead of running up a bill", async () => {
    process.env.OPS_DOOR_SENDS_PER_DAY = "2";
    try {
      for (let i = 0; i < 4; i++) await text(ANA, `question ${i}?`);
      assert.equal(sent.length, 2);
      at(MONDAY + 15 * 3600_000); await tick(); assert.ok(sent.length > 2, "the rest go the next day");
    } finally { delete process.env.OPS_DOOR_SENDS_PER_DAY; }
  });

  it("an outage delays an answer; a bad number ends it", async () => {
    api.fail = () => ({ status: 503 }); await text(ANA, "how much?"); assert.equal(sent.length, 0);
    api.fail = null; d.later(120); await tick(); assert.equal(sent.length, 1);
    api.fail = () => ({ status: 400, body: { code: 21211 } }); await text(ANA, "hello?"); api.fail = null; d.later(7200); await tick(); assert.equal(sent.length, 1);
  });

  it("a picture reaches the owner; something that isn't one doesn't get in", async () => {
    const pic = (p) => `http://127.0.0.1:${fake.address().port}/pic/${p}`;
    await text(ANA, "like this", { NumMedia: "1", MediaContentType0: "image/png", MediaUrl0: pic("real") }); await tick();
    assert.ok(d.to(BO + n).some((c) => c.method === "sendPhoto"));
    await text(LEO, "", { NumMedia: "1", MediaContentType0: "image/png", MediaUrl0: pic("fake") }); await tick();
    assert.equal(d.to(BO + n).filter((c) => c.method === "sendPhoto").length, 1);
    assert.equal(await doors.getPicture({ kind: "fb" }, { url: "https://169.254.169.254/latest" }), null);
    assert.equal(await doors.getPicture({ kind: "fb" }, { url: "https://evilfbcdn.net/a" }), null);
  });

  it("opens Messenger, Instagram and WhatsApp with a real key only, and locks the key away", async () => {
    const open = (kind, address, key = "page-key", business_id = shop.business_id) => doors.openDoor(d.db, { business_id, kind, address, key });
    assert.equal((await open("fb", "11111", "stolen")).error, "that_key_does_not_open_that_page");
    assert.ok((await open("fb", "11111")).ok); assert.equal((await open("ig", "11111")).address, "911111"); assert.ok((await open("wa", "33333")).ok);
    assert.equal((await open("fb", "11111")).error, "already_open_for_a_shop");
    assert.equal((await doors.openDoor(d.db, { business_id: shop.business_id, kind: "sms", address: "+13105550100" })).error, "that_number_is_not_in_our_account");
    assert.ok(d.db.prepare("SELECT secret FROM ops_doors WHERE secret IS NOT NULL").all().every((r) => !r.secret.includes("page-key")));
    assert.ok(!JSON.stringify(doors.listDoors(d.db)).includes("secret"));

    assert.equal(await graph(page("11111", "90001", "how much?")), 200);
    assert.deepEqual([sent.at(-1).path, sent.at(-1).to, sent.at(-1).text], ["/v27.0/11111/messages", "90001", "A full detail is $180."]);
    await graph(page("911111", "90002", "how much?", "ig1", "instagram")); await graph(page("911111", "90002", "how much?", "ig1", "instagram"));
    assert.deepEqual(sent.filter((m) => m.to === "90002").map((m) => m.path), ["/v27.0/11111/messages"], "through the page, once");
    await graph({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "33333" }, contacts: [{ wa_id: "12125550111", profile: { name: "Ana" } }], messages: [{ id: "w1", from: "12125550111", type: "text", text: { body: "how much?" } }] } }] }] });
    assert.deepEqual([sent.at(-1).path, sent.at(-1).to], ["/v27.0/33333/messages", "12125550111"]);
    const before = sent.length; await graph(page("77777", "90001", "how much?")); assert.equal(sent.length, before, "a page nobody opened");

    const ask = (t) => fetch(`${d.url}/api/channels/doors/meta?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=12345`);
    assert.equal(await (await ask("hello-token")).text(), "12345"); assert.equal((await ask("nope")).status, 403);
  });

  it("knows Meta won't let a shop write first after a day, and tells the owner", async () => {
    await doors.openDoor(d.db, { business_id: shop.business_id, kind: "fb", address: "11111", key: "page-key" });
    await own("people pay by cash"); await own("follow up automatically");
    await graph(page("11111", "90001", "how much is a full detail?")); d.db.prepare("UPDATE ops_customers SET name = 'Mia'").run();
    await own("bill Mia: full detail $180"); assert.match(await own("yes"), /I'm telling Mia now/);
    const before = sent.length; at(MONDAY + 26 * 3600_000); await tick();
    at(MONDAY + 10 * 86400_000); await tick(); assert.equal(sent.length, before);
    assert.match(last(), /I can't write to them first where they wrote from/);
    await own("quote Mia: wash $20"); assert.match(await own("yes"), /can't write to Mia first/);
  });

  it("another shop's door stays theirs", async () => {
    other = await d.shop({ name: "Other Shop", owner: BO + n + 1, facts: ["We sell tea."] });
    await doors.openDoor(d.db, { business_id: other.business_id, kind: "sms", address: "+12125550200" });
    await text(ANA, "how much?"); await text(ANA, "stop", { OptOutType: "STOP" });
    assert.equal((await text(ANA, "do you sell tea?", { To: "+12125550200" })).got.length, 1, "STOP to one shop isn't STOP to all");
    assert.equal(d.db.prepare("SELECT COUNT(DISTINCT business_id) AS n FROM ops_customers").get().n, 2);
    const id = doors.listDoors(d.db).find((x) => x.shop === "Other Shop").door_id; assert.ok(doors.closeDoor(d.db, id)); assert.ok(!doors.closeDoor(d.db, id));
    assert.deepEqual((await text(ANA, "still there?", { To: "+12125550200" })).got, []);
  });

  it("a message cut off by a restart is answered later", async () => {
    const door = doors.listDoors(d.db)[0];
    doors.logDoor(d.db, door, ANA, "wrote");
    d.db.prepare("INSERT INTO ops_inbox (channel, update_id, payload_json, started_at) VALUES ('door', 'cut', ?, ?)").run(JSON.stringify({ door_id: door.door_id, person: ANA, text: "how much?", id: "cut" }), Math.floor(MONDAY / 1000) - 600);
    await tick(); assert.equal(sent.filter((m) => m.to === ANA).length, 1); await tick(); assert.equal(sent.filter((m) => m.to === ANA).length, 1);
  });

  it("forwarded mail becomes a draft in the owner's chat, and nobody is mailed", async () => {
    const { address } = await doors.openDoor(d.db, { business_id: shop.business_id, kind: "mail" });
    const mail = async (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); const r = await fetch(`${d.url}/api/channels/doors/mail/${MAIL}`, { method: "POST", body: f }); await new Promise((r2) => { setTimeout(r2, 60); }); await tick(); return r.status; };
    const one = { to: `<${address}@in.test>`, from: "Bo <bo@shop.test>", subject: "Fwd: Price?", text: "---------- Forwarded message ---------\nFrom: Ana Lopez <ana@x.test>\nSubject: Price?\n\nHow much is a full detail? My card is 4242 4242 4242 4242", envelope: JSON.stringify({ to: [`${address}@in.test`] }) };
    const before = d.texts(BO + n).length;
    assert.equal(await mail(one), 200); await mail(one);
    const got = d.texts(BO + n).slice(before);
    assert.equal(got.length, 2, "once, however often it is delivered"); assert.match(got[0], /Mail from Ana Lopez <ana@x\.test>, about "Price\?"/); assert.doesNotMatch(got.join(), /4242/);
    assert.equal(got[1], "Hi Ana,\n\nA full detail is $180.\n\nShine Detailing");
    d.model.reply = () => "ESCALATE"; await mail({ ...one, text: "Do you do planes?", subject: "planes" }); assert.match(last(), /needs your own words/);
    await mail({ ...one, to: "0123456789abcdef@in.test", envelope: "{}" });
    assert.equal(d.texts(BO + n).length, before + 3); assert.equal(sent.length, 0);
  });
});
