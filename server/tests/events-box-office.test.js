// Events, the Box Office: what the server saves, shows to people without an account, and refuses.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEventsActions, { _setEventsMailerForTest } from "../domains/events.js";
import registerCalendar from "../domains/calendar.js";
import { PUBLIC_EVENT_RE } from "../middleware/csrf.js";

const ACTIONS = new Map(), put = (domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn);
const A = { actor: { userId: "ana" } }, B = { actor: { userId: "ben" } }, NOBODY = { actor: null };
const plus = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), today = plus(0), DAY = plus(30);
const call = async (name, p = {}, ctx = A) => ACTIONS.get(`events.${name}`)(ctx, { id: null, data: {}, meta: {} }, { today, tz: "America/New_York", ...p });
const must = async (name, p, ctx) => { const r = await call(name, p, ctx); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const refused = async (name, p, why, ctx) => { const r = await call(name, p, ctx); assert.equal(r.ok, false, `${name} should be refused`); assert.match(r.error, why); return r; };
before(() => { registerEventsActions(put); registerCalendar(put); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; globalThis.__concordLensActions = ACTIONS; });

let id; const board = (p) => must("box-board", { eventId: id, ...p });
const make = async (more) => { id = (await must("box-event-save", { name: "Barn dance", kind: "party", day: DAY, start: "19:00", end: "00:30", venue: "The barn", starter: false, ...more })).event.id; return id; };
const publish = async (design) => { if (design) await must("box-design-save", { eventId: id, ...design }); return (await must("box-publish", { eventId: id })).url.slice(3); };
const add = async (name, size = 1, more = {}) => (await must("box-guest-save", { eventId: id, name, size, reply: "yes", ...more })).guest;
const guestSays = (slug, p) => call("box-reply", { slug, reply: "yes", ...p }, NOBODY);

describe("the lobby", () => {
  it("keeps each host's events to themselves", async () => {
    await make(); assert.equal((await must("box-board", {}, B)).events.length, 0);
    for (const [name, p] of [["box-guest-save", { name: "X" }], ["box-publish", {}], ["box-event-delete", {}], ["box-export", { format: "csv" }], ["box-door-link", {}]]) await refused(name, { eventId: id, ...p }, /not found/, B);
  });
  it("refuses dates and numbers that can't be", async () => {
    await refused("box-event-save", { name: "" }, /name/); await refused("box-event-save", { name: "X", day: "2027-02-30" }, /real date/); await refused("box-event-save", { name: "X", places: 0 }, /whole number/); await refused("box-event-save", { name: "X", end: "10:00" }, /when it starts/);
    await make(); await refused("box-event-save", { eventId: id, replyBy: plus(31) }, /after the event/); assert.equal((await board()).event.replyBy, null);
  });
  it("a new event starts with an empty run of show unless a starter plan is asked for", async () => {
    id = (await must("box-event-save", { name: "Quiet supper", kind: "party", day: DAY, start: "19:00", end: "22:00", venue: "Home" })).event.id;
    const b = await board();
    assert.equal(b.show.length, 0);
    assert.equal(b.tasks.length, 0);
  });

  it("starts a new event with a running order and jobs for its kind, and moves both sides of the start together", async () => {
    await make({ starter: true, kind: "wedding" }); const one = await board(); assert.ok(one.show.length > 3 && one.tasks.length > 2); assert.ok(one.show.some((x) => x.backstage));
    await must("box-event-save", { eventId: id, start: "20:00", shift: true }); const two = await board();
    assert.deepEqual(two.show.map((x) => x.at - 60), one.show.map((x) => x.at)); assert.deepEqual(two.show.map((x) => x.title), one.show.map((x) => x.title));
  });
  it("uses an event again with an empty list, a dark sign and its own rows", async () => {
    await make({ starter: true }); await publish(); await add("Sam"); await must("box-vendor-save", { eventId: id, name: "Band", cost: 200, spent: 50, booked: true });
    const { event } = await must("box-event-copy", { eventId: id, day: plus(37) }), b = await must("box-board", { eventId: event.id }), was = await board();
    assert.deepEqual([b.guests.length, b.published, b.vendors[0].booked, b.vendors[0].spent, b.show.length], [0, false, false, 0, was.show.length]); assert.ok(!b.show.some((x) => was.show.some((y) => y.id === x.id)));
    await must("box-event-delete", { eventId: event.id }); assert.equal((await board()).show.length, was.show.length);
  });
  it("carries a changed day to the calendar", async () => {
    await make({ venue: "Hall" }); const { eventId } = await must("box-calendar", { eventId: id }); assert.equal((await must("box-calendar", { eventId: id })).already, true);
    const seen = async () => { const r = await ACTIONS.get("calendar.events-list")(A, {}, { from: plus(20), to: plus(50) }); return (r.result.events || []).filter((x) => x.id === eventId); };
    const [before_] = await seen(); assert.ok(before_, "it's on the calendar"); await must("box-event-save", { eventId: id, day: plus(33) }); const [after] = await seen(); assert.equal(Date.parse(after.start) - Date.parse(before_.start), 3 * 86_400_000);
    await must("box-calendar", { eventId: id, remove: true }); assert.equal((await seen()).length, 0);
  });
});

describe("the page", () => {
  it("shows nobody a draft, and shows guests only what was published", async () => {
    await make(); assert.equal((await board()).published, false); await refused("box-page", { slug: "barn-dance" }, /not_found/, NOBODY);
    const slug = await publish({ headline: "Come dancing" }); assert.equal((await must("box-page", { slug }, NOBODY)).design.headline, "Come dancing");
    await must("box-design-save", { eventId: id, headline: "Secret change" }); assert.equal((await must("box-page", { slug }, NOBODY)).design.headline, "Come dancing"); assert.equal((await board()).changed, true);
    assert.equal(await publish(), slug, "the address never changes"); assert.equal((await must("box-page", { slug }, NOBODY)).design.headline, "Secret change");
    await must("box-publish", { eventId: id, off: true }); await refused("box-page", { slug }, /not_found/, NOBODY); await refused("box-reply", { slug, name: "X", email: "x@y.io", reply: "yes" }, /isn't up/, NOBODY);
  });
  it("tells guests nothing about the host, other guests or backstage", async () => {
    await make(); await add("Priya Private", 1, { email: "priya@example.com" }); await must("box-show-save", { eventId: id, title: "Hide the cake", time: "18:00", backstage: true }); await must("box-show-save", { eventId: id, title: "First waltz", time: "20:00", who: "Backstage Bob" });
    const said = JSON.stringify(await must("box-page", { slug: await publish({ showDay: true }) }, NOBODY)); for (const word of ["Priya", "priya@", "cake", "Bob", "ana", "secret", "doorKey"]) assert.ok(!said.includes(word), `the page gave away "${word}"`); assert.ok(said.includes("First waltz"));
  });
  it("takes only real pictures, and forgets the ones no page uses", async () => {
    await make(); const jpg = (n) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(40, n)]).toString("base64")}`;
    await refused("box-photo-save", { eventId: id, data: "data:image/svg+xml;base64,PHN2Zz4=" }, /JPEG/); await refused("box-photo-save", { eventId: id, data: jpg(1).replace("jpeg", "png") }, /isn't the picture/); await refused("box-photo-save", { eventId: id, data: `${jpg(1)}${"A".repeat(430_000)}` }, /too big/);
    const one = (await must("box-photo-save", { eventId: id, data: jpg(1) })).photo.id, slug = await publish(), two = (await must("box-photo-save", { eventId: id, data: jpg(2) })).photo.id;
    assert.equal((await must("box-page-photo", { slug }, NOBODY)).data, jpg(1), "guests keep seeing the published one"); await publish(); assert.equal((await must("box-photo", { eventId: id, id: one })).data, null); assert.equal((await must("box-photo", { eventId: id, id: two })).data, jpg(2));
  });
  it("lets only its own addresses past the sign-in check", () => { for (const p of ["/api/public-share/event/barn-ab2/reply", "/api/public-share/event-door"]) assert.ok(PUBLIC_EVENT_RE.test(p)); for (const p of ["/api/public-share/event/barn/reply/x", "/api/public-share/event-door/x", "/api/lens/run", "/api/public-share/event/../reply"]) assert.ok(!PUBLIC_EVENT_RE.test(p), p); });
});

describe("a reply", () => {
  it("needs what the page asks and gives back a ticket only its holder can change", async () => {
    await make(); const slug = await publish({ meals: ["Fish", "Pie"], plusOnes: 1 }), ok = { name: "Sam", email: "Sam@Example.com", size: 2, people: [{ meal: "Fish" }, { name: "Lee", meal: "Pie" }] };
    for (const [p, why] of [[{ ...ok, email: "" }, /email/], [{ ...ok, email: "no" }, /look right/], [{ ...ok, size: 3 }, /1 to 2/], [{ ...ok, people: [{ meal: "Fish" }] }, /Choose a meal/], [{ ...ok, people: [{ meal: "Gold" }, { meal: "Pie" }] }, /isn't one/], [{ ...ok, reply: "maybe" }, /Choose an answer/], [{ ...ok, access: "ramp" }, /doesn't ask/]]) { const r = await guestSays(slug, p); assert.equal(r.ok, false); assert.match(r.error, why); }
    assert.equal((await board()).guests.length, 0); const got = await guestSays(slug, ok); assert.equal(got.ok, true); assert.match(got.result.ticket.code, /^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{4}$/);
    assert.match((await guestSays(slug, ok)).error, /already replied/); assert.match((await guestSays(slug, { ...ok, r: "guessed-secret-guess" })).error, /doesn't work/);
    const no = await guestSays(slug, { r: got.result.r, reply: "no" }); assert.equal(no.result.ticket.code, null); const b = await board(); assert.deepEqual([b.guests.length, b.counts.coming, b.counts.no], [1, 0, 1]);
    assert.equal((await must("box-page", { slug, r: got.result.r }, NOBODY)).ticket.email, "sam@example.com"); const wrong = await must("box-page", { slug, r: "wrong-secret" }, NOBODY); assert.deepEqual([wrong.ticket, wrong.stale], [null, true]);
  });
  it("puts people on a waiting list when it's full, and lets the first that fits in", async () => {
    await make({ places: 3 }); const slug = await publish({ plusOnes: 3 }), say = async (name, size, more) => (await guestSays(slug, { name, email: `${name}@example.com`, size, ...more })).result, one = await say("ann", 2);
    const big = await say("bob", 2), small = await say("cy", 2); assert.deepEqual([big.ticket.inLine, small.ticket.inLine, big.ticket.code], [1, 2, null]); assert.equal((await board()).counts.coming, 2);
    const more = await guestSays(slug, { r: one.r, name: "ann", email: "ann@example.com", size: 4 }); assert.match(more.error, /Your place for 2 is still kept/);
    await guestSays(slug, { r: one.r, reply: "no" }); const b = await board(); assert.deepEqual(b.guests.filter((g) => g.queued).map((g) => g.name), ["cy"]); assert.equal(b.counts.coming, 2); assert.ok((await must("box-page", { slug, r: big.r }, NOBODY)).ticket.code);
    await must("box-event-save", { eventId: id, queueOn: false }); assert.match((await guestSays(slug, { name: "dee", email: "dee@example.com", size: 2 })).error, /1 place left/);
  });
  it("closes when the host said, and when the event is called off", async () => {
    await make({ replyBy: plus(-2) }); const slug = await publish(); assert.match((await guestSays(slug, { name: "Late", email: "l@example.com" })).error, /closed/);
    await must("box-event-save", { eventId: id, replyBy: null }); const { r } = (await guestSays(slug, { name: "Al", email: "a@example.com" })).result; await must("box-event-off", { eventId: id }); assert.match((await guestSays(slug, { name: "Bo", email: "b@example.com" })).error, /called off/); assert.equal((await guestSays(slug, { r, reply: "no" })).ok, true, "someone can always say they can't come");
  });
});

describe("the list", () => {
  it("brings in a list once, updates who is there, and says what it left out", async () => {
    await make(); const rows = [{ name: "Ana Lee", email: "ana@example.com", reply: "Attending", size: "2" }, { name: "Bo" }, { name: "", email: "" }, { name: "Cy", email: "nope" }];
    const one = await must("box-guests-import", { eventId: id, rows }); assert.deepEqual([one.added, one.updated, one.rejected.map((x) => x.row)], [2, 0, [3, 4]]); const two = await must("box-guests-import", { eventId: id, rows: rows.slice(0, 2) }); assert.deepEqual([two.added, two.updated], [0, 2]);
    const b = await board(); assert.deepEqual(b.guests.map((g) => [g.name, g.reply, g.size]), [["Ana Lee", "yes", 2], ["Bo", "waiting", 1]]);
  });
  it("downloads a list a spreadsheet can't be tricked by", async () => { await make(); await add("=HYPERLINK(1)"); assert.match((await must("box-export", { eventId: id, format: "csv" })).content, /\n'=HYPERLINK\(1\),/); });
  it("writes from the host's Gmail, each with their own link, never to people who said stop", async () => {
    const sent = []; _setEventsMailerForTest(async (m) => { sent.push(m); return { ok: true }; });
    try {
      await make(); const slug = await publish(), mk = async (n) => (await guestSays(slug, { name: n, email: `${n}@example.com` })).result.r, [r1, r2] = [await mk("ann"), await mk("bob")]; await guestSays(slug, { r: r2, stop: true });
      const m = await must("box-message-send", { eventId: id, subject: "Bring boots", body: "Mud.", to: "coming", site: "https://example.org" }); assert.deepEqual([m.sent, sent.length], [1, 1]); assert.ok(sent[0].body.includes(`https://example.org/e/${slug}#r=${r1}`)); assert.ok(!sent[0].body.includes(r2));
      await must("box-message-send", { eventId: id, subject: "2", body: "x" }); await must("box-message-send", { eventId: id, subject: "3", body: "x" }); await refused("box-message-send", { eventId: id, subject: "4", body: "x" }, /today/);
    } finally { _setEventsMailerForTest(null); }
    const m = await must("box-message-send", { eventId: (await make(), await add("Zed", 1, { email: "z@example.com" }), id), subject: "Hi", body: "x" }); assert.equal(m.sent, 0); assert.match(m.note, /isn't linked/); assert.deepEqual((await board()).messages[0].copy, ["z@example.com"]);
  });
});

describe("the door", () => {
  it("lets a ticket in once, in parts if the party arrives in parts, and undoes it", async () => {
    await make(); const g = await add("Kim", 3); assert.equal((await must("box-check-in", { eventId: id, code: g.code.toLowerCase().replace("-", "") , people: 1 })).more, 2); const two = await must("box-check-in", { eventId: id, code: g.code }); assert.deepEqual([two.n, two.more, two.arrived], [2, 0, 3]);
    assert.equal((await refused("box-check-in", { eventId: id, code: g.code }, /already in, since/)).already, true); await refused("box-check-in", { eventId: id, code: "ZZZ-ZZZZ" }, /No ticket/); await must("box-check-out", { eventId: id, id: g.id }); assert.equal((await board()).counts.arrived, 0);
  });
  it("opens by a link that shows no emails and stops when switched off", async () => {
    await make({ places: 3 }); const g = await add("Kim", 2, { email: "kim@example.com" }), { key } = await must("box-door-link", { eventId: id }), door = (p) => call("box-door", { key, ...p }, NOBODY);
    const open = await door(); assert.equal(open.ok, true); assert.ok(!JSON.stringify(open).includes("@")); assert.equal((await door({ do: "in", id: g.id })).result.arrived, 2);
    const full = await door({ do: "walk", name: "Two", size: 2, anyway: true }); assert.deepEqual([full.ok, full.full], [false, true]); assert.equal((await must("box-walk-in", { eventId: id, size: 2, anyway: true })).arrived, 4, "only the host can go over");
    await must("box-door-link", { eventId: id, off: true }); await refused("box-door", { key }, /switched off/, NOBODY); await refused("box-door", { key: "" }, /switched off/, NOBODY);
  });
  it("counts a scan once when the phone sends it again", async () => {
    await make(); const g = await add("Kim", 3), { key } = await must("box-door-link", { eventId: id }), at = new Date(Date.now() - 60_000).toISOString(), door = (p) => must("box-door", { key, ...p }, NOBODY);
    for (let i = 0; i < 3; i++) assert.equal((await door({ do: "in", id: g.id, people: 1, at })).arrived, 1); for (let i = 0; i < 2; i++) assert.equal((await door({ do: "walk", name: "Lou", at })).arrived, 2);
    const b = await board(); assert.equal(b.guests.filter((x) => x.name === "Lou").length, 1); assert.equal(b.guests.find((x) => x.name === "Kim").arrivedAt, at, "it keeps the time of the scan, not of the signal");
  });
});

describe("the floor and the running order", () => {
  it("seats every party together or says who has no table", async () => {
    await make(); for (const [n, s] of [["Five", 5], ["Three", 3], ["Two", 2], ["Nine", 9]]) await add(n, s); await must("box-table-save", { eventId: id, count: 2, seats: 5 }); const r = await must("box-seat-all", { eventId: id }); assert.deepEqual(r.left, ["Nine"]);
    const b = await board(); for (const g of b.guests.filter((x) => x.name !== "Nine")) assert.equal(g.seats.length, 1); assert.deepEqual(b.tables.map((t) => t.people.length), [5, 5]);
    const five = b.guests.find((g) => g.name === "Five"); await refused("box-seat", { eventId: id, guestId: b.guests.find((g) => g.name === "Two").id, tableId: five.seats[0].id }, /is full/); await must("box-guest-save", { eventId: id, id: five.id, size: 2 }); assert.equal((await board()).tables.find((t) => t.id === five.seats[0].id).people.length, 2, "a smaller party gives seats back");
    await refused("box-table-save", { eventId: id, id: b.tables[1].id, seats: 1 }, /sitting there/);
  });
  it("keeps the small hours after the night, and moves only what follows when it runs late", async () => {
    await make(); for (const [time, title] of [["00:15", "Last song"], ["19:00", "Doors"], ["21:00", "Band"], ["17:00", "Sound check"]]) await must("box-show-save", { eventId: id, time, title, minutes: 30, who: title === "Band" ? "Jo" : "" }); const order = async () => (await board()).show.map((x) => [x.title, x.time]);
    assert.deepEqual((await order()).map((x) => x[0]), ["Sound check", "Doors", "Band", "Last song"]); await must("box-show-late", { eventId: id, id: (await board()).show[2].id, by: 15 }); assert.deepEqual(await order(), [["Sound check", "17:00"], ["Doors", "19:00"], ["Band", "21:15"], ["Last song", "00:30"]]);
    await must("box-show-save", { eventId: id, time: "21:30", title: "Speech", minutes: 10, who: "jo" }); assert.ok((await board()).checks.some((c) => /Jo is down for "Band" and "Speech"/.test(c.text)));
  });
});

describe("the back office and the sample", () => {
  it("adds up costs to the penny", async () => { await make(); await must("box-line-save", { eventId: id, what: "Flags", planned: 0.1, spent: 0.1 }); await must("box-line-save", { eventId: id, what: "Rope", planned: 0.2, spent: 0.2 }); await must("box-vendor-save", { eventId: id, name: "Band", cost: 100, spent: 40 }); const { money } = await board(); assert.deepEqual([money.planned, money.spent], [100.3, 40.3]); await refused("box-line-save", { eventId: id, what: "X", spent: -1 }, /number/); await refused("box-money-set", { eventId: id, currency: "ZZZ" }, /currency/); });
  it("escapes what goes on the printed sheet", async () => { await make(); await must("box-show-save", { eventId: id, title: "<img src=x>", time: "20:00" }); assert.ok(!(await must("box-export", { eventId: id, format: "sheet" })).content.includes("<img")); });
  it("lets a visitor work a made-up event that adds up and saves nothing", async () => {
    const one = (await must("box-sample", {}, NOBODY)).board; assert.deepEqual([one.published, one.counts.coming <= one.counts.places, one.checks.length > 2], [true, true, true]); const g = one.guests.find((x) => x.reply === "yes" && !x.arrived);
    const r = await must("box-sample", { steps: [{ action: "box-check-in", input: { eventId: one.event.id, code: g.code } }] }, NOBODY); assert.equal(r.result.name, g.name); assert.equal(r.board.counts.arrived, one.counts.arrived + g.size); assert.equal((await must("box-sample", {}, NOBODY)).board.counts.arrived, one.counts.arrived);
    for (const action of ["box-message-send", "box-door-link", "box-photo-save", "event-create"]) assert.equal((await call("box-sample", { steps: [{ action, input: { eventId: one.event.id } }] }, NOBODY)).ok, false, action);
  });
});
