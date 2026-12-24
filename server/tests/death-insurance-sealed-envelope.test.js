import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerInsuranceActions from "../domains/insurance.js";
import registerInheritanceActions from "../domains/inheritance.js";
import registerCalendarActions from "../domains/calendar.js";
import { _forgetWatchForTests, _setMailForTests, forgetEnvelopes, noteOwnerSeen, sweepEnvelopes } from "../lib/sealed-envelope.js";
import { hydrateLensState, serializeLensState } from "../lib/lens-state-persistence.js";
import { canAccessMediaDTU, createMediaDTU, getMediaDTU } from "../lib/media-dtu.js";
import { getNotifications } from "../emergent/social-layer.js";
import { askFirst } from "../lib/ask-first.js";

const ACTIONS = new Map(), GUEST = [], DAY = 86_400_000;
const people = { ann: "Ann", ben: "Ben", cat: "Cat", dan: "Dan" };
const db = { prepare: (sql) => ({
  all: () => (/PRAGMA/.test(sql) ? [{ name: "id" }, { name: "username" }, { name: "display_name" }] : []),
  get: (v) => { const id = Object.keys(people).find((k) => k === String(v).toLowerCase()); return id ? { id, username: id, display_name: people[id], displayName: people[id], email: `${id}@example.test` } : undefined; },
}) };
const as = (u) => ({ actor: u ? { userId: u } : null, userId: u || null, db, lensActions: ACTIONS });
const call = (u, name, p = {}) => ACTIONS.get(`insurance.${name}`)(as(u), { id: null, data: {}, meta: {} }, p);
const ok = async (u, name, p) => { const r = await call(u, name, p); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const no = async (re, u, name, p) => { const r = await call(u, name, p); assert.equal(r.ok, false, `${name} should be refused`); assert.match(r.error || r.message, re); return r; };
const bell = (u) => getNotifications(globalThis._concordSTATE, u, {}).notifications.map((n) => n.content);
const raw = (u) => globalThis._concordSTATE.insLens.envelopes.get(u);
const file = (author) => createMediaDTU(globalThis._concordSTATE, { authorId: author, title: "deed.pdf", mediaType: "document", mimeType: "application/pdf", fileSize: 10, originalFilename: "deed.pdf", privacy: "private" }).mediaDTU.id;
const sees = (u, id) => canAccessMediaDTU(globalThis._concordSTATE, getMediaDTU(globalThis._concordSTATE, id).mediaDTU, u).allowed;
const theirs = async (u) => (await ok(u, "envelope-get")).others.find((o) => o.owner === "Ann");

/** Ann's envelope, with Ben as keeper, a letter for Cat (who is on Concord) and one for Rosa (who is not). */
async function ready({ keepers = ["ben"], waitDays = 14 } = {}) {
  await ok("ann", "envelope-person-add", { name: "Cat", group: "Friends", contact: "cat@home.test", username: "cat" });
  let env = (await ok("ann", "envelope-person-add", { name: "Rosa", group: "Family", contact: "555 0100" })).envelope;
  const [cat, rosa] = env.people.map((p) => p.id), deed = file("ann");
  await ok("ann", "envelope-document-add", { title: "House deed", where: "Blue box in the study", mediaId: deed });
  await ok("ann", "envelope-letter-save", { title: "For Cat", text: "Cat, the garden is yours.", to: [cat] });
  await ok("ann", "envelope-letter-save", { title: "For Rosa", text: "Rosa, look in the piano.", to: [rosa] });
  await ok("ann", "envelope-plan-update", { waitDays, need: "all" });
  for (const k of keepers) { await ok("ann", "envelope-keeper-ask", { username: k, relationship: "Brother" }); env = (await ok(k, "envelope-keeping-answer", { envelopeId: raw("ann").id, accept: true })); }
  env = (await ok("ann", "envelope-get")).envelope;
  return { env, cat, rosa, deed, letters: Object.fromEntries(env.letters.map((l) => [l.title, l.id])) };
}

const KEY = process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
before(() => { const put = (d, n, f, spec) => { ACTIONS.set(`${d}.${n}`, f); if (spec?.guestRead) GUEST.push(`${d}.${n}`); }; registerInsuranceActions(put); registerInheritanceActions(put); registerCalendarActions(put); });
beforeEach(() => { globalThis._concordSTATE = { db }; process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = "a key for tests"; _forgetWatchForTests(); });
after(() => { if (KEY === undefined) delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY; else process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = KEY; _setMailForTests(null); });

describe("the Sealed Envelope", () => {
  it("is for signed-in people only", async () => {
    assert.deepEqual(GUEST.filter((n) => n.includes("envelope")), []);
    for (const who of [null, "anon", "guest"]) for (const name of [...ACTIONS.keys()].filter((k) => k.startsWith("insurance.envelope-"))) assert.equal((await ACTIONS.get(name)(as(who), {}, {})).ok, false, name);
  });

  it("only looks, and saves nothing, until something is added", async () => {
    const r = await ok("ann", "envelope-get");
    assert.equal(r.envelope.people.length, 0); assert.equal(raw("ann"), undefined);
    assert.equal(r.envelope.next.room, "people");
  });

  it("comes back after a restart, letters and all", async () => {
    const { letters } = await ready();
    const saved = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    globalThis._concordSTATE = { db }; hydrateLensState(globalThis._concordSTATE, saved);
    const env = (await ok("ann", "envelope-get")).envelope;
    assert.equal(env.people.length, 2); assert.equal(env.documents[0].where, "Blue box in the study"); assert.equal(env.keepers[0].status, "accepted");
    assert.equal((await ok("ann", "envelope-letter-open", { id: letters["For Rosa"] })).letter.text, "Rosa, look in the piano.");
  });

  it("locks letters, and never stores or shows their words", async () => {
    const { letters } = await ready();
    const all = JSON.stringify([...globalThis._concordSTATE.insLens.envelopes.values()]) + JSON.stringify(await ok("ann", "envelope-get")) + JSON.stringify(await theirs("ben"));
    assert.ok(!/garden|piano/.test(all));
    // A letter moved into another envelope, or changed, does not open.
    const l = raw("ann").letters[0]; await ok("cat", "envelope-letter-save", { title: "Mine", text: "x" });
    raw("cat").letters[0].versions[0].locked = l.versions[0].locked;
    await no(/could not be unlocked/, "cat", "envelope-letter-open", { id: raw("cat").letters[0].id });
    process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = "another key";
    assert.equal((await no(/could not be unlocked/, "ann", "envelope-letter-open", { id: letters["For Cat"] })).code, "locked");
    delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
    assert.equal((await no(/nothing was saved/, "ann", "envelope-letter-save", { title: "New", text: "words" })).code, "letters_off");
    assert.equal(raw("ann").letters.length, 2); assert.equal((await ok("ann", "envelope-get")).lettersReady, false);
  });

  it("keeps the last five versions of a letter, and a renamed letter keeps its words", async () => {
    let r = await ok("ann", "envelope-letter-save", { title: "For Rosa", text: "one" }); const id = r.letterId;
    for (const t of ["two", "three", "four", "five", "six"]) r = await ok("ann", "envelope-letter-save", { id, text: t });
    assert.equal(r.envelope.letters[0].versions, 5); assert.match(r.envelope.next.text, /keeper|people/i);
    await ok("ann", "envelope-letter-save", { id, title: "For my sister" });
    assert.equal((await ok("ann", "envelope-letter-open", { id })).letter.text, "six");
    assert.equal((await ok("ann", "envelope-letter-open", { id, version: 1 })).letter.text, "two");
    await no(/Write something/, "ann", "envelope-letter-save", { id, text: "  " });
    await no(/from your list/, "ann", "envelope-letter-save", { id, to: ["per_nobody"] });
    await ok("ann", "envelope-letter-delete", { id }); assert.equal(raw("ann").letters.length, 0);
  });

  it("shows a keeper nothing inside until it opens, and asks them first", async () => {
    await ok("ann", "envelope-person-add", { name: "Rosa", contact: "555 0100" });
    await no(/someone else/, "ann", "envelope-keeper-ask", { username: "ann" });
    await no(/Nobody on Concord/, "ann", "envelope-keeper-ask", { username: "zed" });
    await ok("ann", "envelope-keeper-ask", { username: "ben" });
    assert.match(bell("ben")[0], /asked you to be a keeper/);
    await no(/not a keeper/, "ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    assert.equal((await theirs("ben")).keeper.status, "asked");
    await ok("ben", "envelope-keeping-answer", { envelopeId: raw("ann").id, accept: true });
    const o = await theirs("ben"); assert.deepEqual([o.people, o.documents, o.letters], [[], [], []]);
    assert.ok(!JSON.stringify(o).includes("Rosa")); assert.equal(await theirs("cat"), undefined);
  });

  it("opens only after the wait, then shows each person what is theirs", async () => {
    const { deed, letters } = await ready();
    await no(/Confirm/, "ben", "envelope-claim", { envelopeId: raw("ann").id });
    const r = (await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true, note: "On Sunday" })).others[0];
    assert.equal(r.claim.status, "waiting"); assert.equal(Math.round((Date.parse(r.claim.opensAt) - Date.now()) / DAY), 14);
    assert.ok(bell("ann").some((b) => /told Concord that you have died/.test(b)) && bell("ann").some((b) => /I am here/.test(b)));
    assert.equal(sees("ben", deed), false); await no(/not open to you/, "cat", "envelope-letter-read", { envelopeId: raw("ann").id, id: letters["For Cat"] });
    assert.equal(sweepEnvelopes(Date.now() + 13.5 * DAY), 1, "rings on the last day"); assert.equal(raw("ann").claim.status, "waiting");
    sweepEnvelopes(Date.now() + 14.1 * DAY);
    const ben = await theirs("ben"), cat = await theirs("cat");
    assert.equal(ben.opened, true); assert.equal(ben.people.find((p) => p.name === "Rosa").contact, "555 0100"); assert.equal(ben.documents[0].where, "Blue box in the study"); assert.equal(sees("ben", deed), true);
    // Rosa has no account, so her letter goes to the keeper to pass on. Cat's own letter does not.
    assert.deepEqual(ben.letters, [{ id: letters["For Rosa"], title: "For Rosa", forYou: false, passTo: ["Rosa"], read: false }]);
    await no(/not open to you/, "ben", "envelope-letter-read", { envelopeId: raw("ann").id, id: letters["For Cat"] });
    assert.deepEqual([cat.people, cat.documents, cat.letters.map((l) => l.title)], [[], [], ["For Cat"]]); assert.equal(sees("cat", deed), false);
    assert.equal((await ok("cat", "envelope-letter-read", { envelopeId: raw("ann").id, id: letters["For Cat"] })).letter.text, "Cat, the garden is yours.");
    assert.equal((await theirs("cat")).letters[0].read, true);
    await no(/not open to you/, "dan", "envelope-letter-read", { envelopeId: raw("ann").id, id: letters["For Cat"] });
  });

  it("stops with one press, and closes again if it had opened", async () => {
    const { deed } = await ready();
    await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    assert.equal((await no(/I am here/, "ann", "envelope-person-add", { name: "New" })).code, "claim_open");
    assert.equal((await ok("ann", "envelope-im-here")).envelope.claim, null);
    sweepEnvelopes(Date.now() + 90 * DAY); assert.equal((await theirs("ben")).opened, false);
    await no(/within the last week/, "ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    raw("ann").stoppedAt = null; await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true }); sweepEnvelopes(Date.now() + 15 * DAY);
    assert.equal(sees("ben", deed), true);
    await ok("ann", "envelope-im-here"); assert.equal(sees("ben", deed), false); assert.equal((await theirs("ben")).opened, false);
  });

  it("does not open while the owner's account is in use, until a keeper explains", async () => {
    await ready(); await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    noteOwnerSeen("ben"); assert.equal(raw("ann").claim.seenAt, null);
    noteOwnerSeen("ann", Date.now() + DAY);
    sweepEnvelopes(Date.now() + 15 * DAY);
    const o = await theirs("ben"); assert.equal(o.claim.status, "checking"); assert.equal(o.opened, false); assert.ok(o.claim.accountUsedAt);
    await no(/who was using/, "ben", "envelope-claim-explain", { envelopeId: raw("ann").id, words: "" });
    raw("ann").claim.seenAt = new Date(Date.now() - 1000).toISOString();
    const e = (await ok("ben", "envelope-claim-explain", { envelopeId: raw("ann").id, words: "Her daughter used the laptop" })).others[0];
    assert.equal(Math.round((Date.parse(e.claim.opensAt) - Date.now()) / DAY), 7);
    sweepEnvelopes(Date.now() + 8 * DAY); assert.equal((await theirs("ben")).opened, true);
  });

  it("still notices the owner after a restart", async () => {
    await ready(); await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    _forgetWatchForTests(); noteOwnerSeen("ann"); assert.ok(raw("ann").claim.seenAt);
  });

  it("waits for every keeper when the owner asked for all of them", async () => {
    await ready({ keepers: ["ben", "dan"] });
    assert.equal((await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true })).others[0].claim.status, "asking");
    sweepEnvelopes(Date.now() + 99 * DAY); assert.equal(raw("ann").claim.status, "asking");
    assert.ok(bell("dan").some((b) => /has died/.test(b)));
    await no(/already said/, "ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    assert.equal((await ok("dan", "envelope-claim", { envelopeId: raw("ann").id, confirm: true })).others[0].claim.status, "waiting");
    assert.equal((await ok("dan", "envelope-claim-withdraw", { envelopeId: raw("ann").id })).others[0].claim.status, "asking");
    await ok("ben", "envelope-claim-withdraw", { envelopeId: raw("ann").id }); assert.equal(raw("ann").claim, null);
  });

  it("does not hang when a keeper leaves in the middle", async () => {
    await ready({ keepers: ["ben", "dan"] }); await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true });
    await ok("dan", "envelope-keeping-leave", { envelopeId: raw("ann").id }); assert.equal(raw("ann").claim.status, "waiting");
    await ok("ben", "envelope-keeping-leave", { envelopeId: raw("ann").id }); assert.equal(raw("ann").claim, null);
    assert.ok(bell("ann").some((b) => /stepped down/.test(b)));
  });

  it("emails the owner too, with nothing from inside the envelope", async () => {
    const sent = []; _setMailForTests(async (m) => { sent.push(m); return { ok: true }; }); globalThis._concordDB = db;
    try { await ready(); await ok("ben", "envelope-claim", { envelopeId: raw("ann").id, confirm: true }); } finally { _setMailForTests(null); delete globalThis._concordDB; }
    assert.equal(sent.length, 2); assert.ok(sent.every((m) => m.to === "ann@example.test" && /I am here/.test(m.text) && !/Rosa|garden|deed/i.test(m.text)));
    assert.match(sent[0].text, /^Ben told Concord/);
  });

  it("keeps papers, and only takes the caller's own private files", async () => {
    let env = (await ok("ann", "envelope-document-add", { title: "Will", where: "With the lawyer" })).envelope; const id = env.documents[0].id;
    assert.equal(env.documents[0].gathered, false); await no(/already/, "ann", "envelope-document-add", { title: "will" });
    await no(/not found/, "ann", "envelope-document-update", { id, mediaId: file("ben") });
    const mine = file("ann"); env = (await ok("ann", "envelope-document-update", { id, mediaId: mine })).envelope;
    assert.equal(env.documents[0].gathered, true); assert.equal(env.documents[0].where, "With the lawyer"); assert.match(env.documents[0].file.url, /stream/);
    env = (await ok("ann", "envelope-document-update", { id, where: "In the safe" })).envelope; assert.equal(env.documents[0].file.name, "deed.pdf");
    await ok("ann", "envelope-document-remove", { id }); assert.equal(getMediaDTU(globalThis._concordSTATE, mine).ok, false);
  });

  it("brings in policies and the current will once", async () => {
    const p = await call("ann", "policy-add", { carrier: "Harbor Mutual", policyNumber: "HM-1", kind: "life" }); assert.equal(p.ok, true, p.error);
    await ACTIONS.get("inheritance.author_will")(as("ann"), { data: {} }, { title: "My will", body: "Everything to Rosa." });
    const r = await ok("ann", "envelope-bring-in"); assert.equal(r.added, 2); assert.equal((await ok("ann", "envelope-bring-in")).added, 0);
    assert.deepEqual(r.envelope.documents.map((d) => [d.from, d.gathered]), [["Insurance", true], ["Inheritance", false]]);
    assert.ok(!JSON.stringify(r).includes("Everything to Rosa"));
    assert.equal((await ok("ben", "envelope-bring-in")).found, 0);
  });

  it("rings on the review day once, and keeps the calendar in step", async () => {
    const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
    await no(/not passed/, "ann", "envelope-review-set", { date: "2020-01-01" }); await no(/real day/, "ann", "envelope-review-set", { date: "2031-02-30" });
    await no(/Choose a day first/, "ann", "envelope-review-reminder");
    await ok("ann", "envelope-review-set", { date: day(30) }); assert.equal((await ok("ann", "envelope-review-reminder")).envelope.inCalendar, true);
    const events = () => [...globalThis._concordSTATE.calendarLens.events.get("ann")].map((x) => x[1] || x).filter((x) => x.title === "Look over my envelope" && !x.deletedAt);
    await ok("ann", "envelope-review-set", { date: day(40) }); assert.equal(events().length, 1); assert.ok(events()[0].start.startsWith(day(40)));
    sweepEnvelopes(Date.now() + 41 * DAY); sweepEnvelopes(Date.now() + 42 * DAY); assert.equal(bell("ann").filter((b) => /look over/.test(b)).length, 1);
    assert.equal((await ok("ann", "envelope-review-set", { date: "" })).envelope.inCalendar, false); assert.equal(events().length, 0);
  });

  it("saves a copy, with letters only when asked", async () => {
    await ready(); const plain = await ok("ann", "envelope-export"); assert.match(plain.content, /Rosa \(Family\): 555 0100/); assert.match(plain.content, /not a will/); assert.ok(!/piano/.test(plain.content));
    assert.match((await ok("ann", "envelope-export", { letters: true })).content, /look in the piano/);
  });

  it("goes with a closed account, and that person stops being a keeper", async () => {
    const { deed } = await ready(); forgetEnvelopes("ben"); assert.equal(raw("ann").keepers.length, 0);
    forgetEnvelopes("cat"); assert.equal((await ok("ann", "envelope-get")).envelope.people[0].onConcord, false);
    forgetEnvelopes("ann"); assert.equal(raw("ann"), undefined); assert.equal(getMediaDTU(globalThis._concordSTATE, deed).ok, false);
  });

  it("asks the person before an agent does anything that cannot be quietly undone", async () => {
    for (const a of ["keeper-ask", "keeping-answer", "claim", "claim-explain", "im-here", "letter-open", "letter-read", "letter-delete", "export"]) assert.ok(askFirst("insurance", `envelope-${a}`), a);
    for (const a of ["person-add", "document-add", "review-set", "get"]) assert.equal(askFirst("insurance", `envelope-${a}`), null);
    const { letters } = await ready(); const line = async (u, action, input) => (await ok(u, "record-line", { action, input })).text;
    assert.equal(await line("ben", "envelope-claim", { envelopeId: raw("ann").id }), "Ann’s envelope"); assert.equal(await line("dan", "envelope-claim", { envelopeId: raw("ann").id }), "");
    assert.equal(await line("ann", "envelope-letter-open", { id: letters["For Rosa"] }), "For Rosa"); assert.equal(await line("ben", "envelope-letter-read", { envelopeId: raw("ann").id, id: letters["For Rosa"] }), "");
  });

  it("has nothing to buy, price or promise", () => {
    const src = readFileSync(new URL("../lib/sealed-envelope.js", import.meta.url), "utf8");
    assert.ok(!/premium|payout|stripe|checkout|walletDebit|quote\b/i.test(src));
  });
});
