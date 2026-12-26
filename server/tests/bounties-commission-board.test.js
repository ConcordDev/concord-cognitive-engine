import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerBountiesActions from "../domains/bounties.js";
import registerProjectsActions from "../domains/projects.js";
import registerCalendarActions from "../domains/calendar.js";
import { sweepCommissions } from "../lib/commission-board.js";
import { canAccessMediaDTU, createMediaDTU, getMediaDTU } from "../lib/media-dtu.js";
import { getNotifications } from "../emergent/social-layer.js";
import { getModerationQueue, resolveReport, restoreContent } from "../lib/content-moderation.js";
import { askFirst } from "../lib/ask-first.js";

const ACTIONS = new Map(), GUEST = [];
const people = { ann: "Ann", ben: "Ben", cat: "Cat", dan: "Dan" };
const db = { prepare: (sql) => ({
  all: () => (/PRAGMA/.test(sql) ? [{ name: "id" }, { name: "username" }, { name: "display_name" }] : []),
  get: (v) => { const id = people[v] ? v : Object.keys(people).find((k) => people[k].toLowerCase() === String(v).toLowerCase()); return id ? { id, username: id, display_name: people[id], displayName: people[id] } : undefined; },
}) };
const as = (u) => ({ actor: u ? { userId: u } : null, userId: u || null, db, lensActions: ACTIONS });
const call = (u, name, p = {}) => ACTIONS.get(`bounties.${name}`)(as(u), { id: null, data: {}, meta: {} }, p);
const ok = async (u, name, p) => { const r = await call(u, name, p); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const no = async (re, u, name, p) => { const r = await call(u, name, p); assert.equal(r.ok, false, `${name} should be refused`); assert.match(r.error || r.message, re); return r; };
const bell = (u) => getNotifications(globalThis._concordSTATE, u, {}).notifications.map((n) => n.content);
const plus = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const raw = (id) => globalThis._concordSTATE.bountiesLens.commissions.get(id);
const post = async (extra = {}) => (await ok("ann", "board-create", { title: "Draw a poster", brief: "A poster for the spring fair, A3, two colours.", kind: "design", tz: "UTC", seenBy: "everyone", ...extra })).commission;
const file = (author, name = "sketch.png") => createMediaDTU(globalThis._concordSTATE, { authorId: author, title: name, mediaType: "image", mimeType: "image/png", fileSize: 10, originalFilename: name, privacy: "private" }).mediaDTU.id;
const sees = (u, id) => canAccessMediaDTU(globalThis._concordSTATE, getMediaDTU(globalThis._concordSTATE, id).mediaDTU, u).allowed;

before(() => { const put = (d, n, f, spec) => { ACTIONS.set(`${d}.${n}`, f); if (spec?.guestRead) GUEST.push(`${d}.${n}`); }; registerBountiesActions(put); registerProjectsActions(put); registerCalendarActions(put); });
beforeEach(() => { globalThis._concordSTATE = { db }; });

describe("the Commission Board", () => {
  it("shows a visitor without an account only what was posted for everyone", async () => {
    assert.deepEqual(GUEST.filter((n) => n.startsWith("bounties.")), ["bounties.board-state"]);
    const open = await post({ mediaIds: [file("ann")] });
    const hush = await post({ title: "Only for Ben", seenBy: "invited", invite: "ben" });
    const members = await post({ title: "For members", seenBy: undefined });
    await ok("ben", "board-claim", { id: open.id, note: "between us" });
    await ok("ben", "board-say", { id: open.id, body: "private words", private: true });
    for (const who of [null, "anon", "anonymous", "guest"]) {
      const seen = await ok(who, "board-state"), all = JSON.stringify(seen);
      assert.equal(seen.signedIn, false); assert.equal(seen.next, null);
      assert.deepEqual(seen.commissions.map((c) => c.id), [open.id]);
      assert.ok(!all.includes(hush.id) && !all.includes(members.id) && !/between us|private words|sketch\.png/.test(all));
    }
  });

  it("a new notice is seen by signed-in members unless the poster chooses the open web", async () => {
    const c = await post({ title: "No choice made", seenBy: undefined });
    assert.equal(c.seenBy, "members");
    assert.deepEqual((await ok("cat", "board-state")).commissions.map((x) => x.id), [c.id], "a signed-in member sees it");
    for (const who of [null, "anon", "guest"]) assert.deepEqual((await ok(who, "board-state")).commissions, [], "a visitor without an account does not");
    const open = await post({ title: "For anyone", seenBy: "everyone" });
    assert.equal(open.seenBy, "everyone");
    assert.deepEqual((await ok(null, "board-state")).commissions.map((x) => x.id), [open.id]);
  });

  it("runs from a notice to finished work, and tells each person", async () => {
    const c = await post({ steps: ["Two sketches", "Final file"], due: plus(5) });
    assert.equal(c.role, "poster"); assert.equal(c.steps.length, 2);
    await no(/posted this one/, "ann", "board-claim", { id: c.id });
    assert.equal((await ok("ben", "board-claim", { id: c.id, note: "I do posters" })).commission.role, "worker");
    assert.equal((await no(/first/, "cat", "board-claim", { id: c.id })).code, "already_claimed");
    assert.deepEqual(bell("ann"), ["picked up “Draw a poster”."]);

    await no(/poster confirms/, "ben", "board-milestone-set", { id: c.id, milestoneId: c.steps[0].id, status: "confirmed" });
    await ok("ben", "board-milestone-set", { id: c.id, milestoneId: c.steps[0].id, status: "ready" });
    assert.match((await ok("ann", "board-state")).next.label, /Check a milestone/);
    await ok("ann", "board-milestone-set", { id: c.id, milestoneId: c.steps[0].id, status: "confirmed" });
    await no(/stays on the record/, "ann", "board-milestone-delete", { id: c.id, milestoneId: c.steps[0].id });

    await no(/person doing this work/, "cat", "board-submit", { id: c.id, summary: "Not mine to hand in" });
    const one = (await ok("ben", "board-submit", { id: c.id, summary: "First version, green and gold", link: "https://example.com/p" })).commission;
    assert.match((await ok("ann", "board-state")).next.label, /Look at the work/);
    await no(/person who posted/, "ben", "board-review", { id: c.id, workId: one.work[0].id, decision: "accept" });
    await no(/what needs to change/, "ann", "board-review", { id: c.id, workId: one.work[0].id, decision: "changes" });
    await ok("ann", "board-review", { id: c.id, workId: one.work[0].id, decision: "changes", words: "Make the date bigger" });
    assert.match((await ok("ben", "board-state")).next.label, /Changes were asked for/);
    const two = (await ok("ben", "board-submit", { id: c.id, summary: "Second version, bigger date" })).commission;
    assert.deepEqual(two.work.map((w) => [w.version, w.status]), [[1, "changes"], [2, "waiting"]]);
    const end = (await ok("ann", "board-review", { id: c.id, workId: two.work[1].id, decision: "accept", words: "Lovely work" })).commission;
    assert.equal(end.status, "finished"); assert.equal(end.thanks, "Lovely work");
    assert.match(bell("ben")[0], /accepted your work.*Lovely work/);
    const shown = (await ok("cat", "board-state")).commissions[0];
    assert.equal(shown.status, "finished"); assert.equal(shown.workerFinished, 1);
  });

  it("keeps work, files, notes and disagreements between the two people", async () => {
    const brief = file("ann", "logo.png"), c = await post({ mediaIds: [brief] });
    assert.equal(sees("ben", brief), false);
    await ok("ben", "board-claim", { id: c.id });
    assert.equal(sees("ben", brief), true); assert.equal(sees("cat", brief), false);
    const art = file("ben", "poster.png");
    await ok("ben", "board-submit", { id: c.id, summary: "Private work summary", mediaIds: [art] });
    assert.equal(sees("ann", art), true); assert.equal(sees("cat", art), false);
    await no(/not found in your uploads/, "ben", "board-submit", { id: c.id, summary: "Someone else's file", mediaIds: [brief] });
    await ok("ben", "board-say", { id: c.id, body: "private words here", private: true });
    await ok("cat", "board-say", { id: c.id, body: "Is it landscape?" });
    await no(/between the poster/, "cat", "board-say", { id: c.id, body: "let me in", private: true });
    await ok("ben", "board-dispute-open", { id: c.id, reason: "We disagree about the size" });
    for (const u of ["cat", null]) {
      const seen = JSON.stringify((await ok(u, "board-state")).commissions);
      assert.match(seen, /Is it landscape/); assert.doesNotMatch(seen, /Private work summary|private words|disagree about|logo\.png|poster\.png|"userId"|"posterId"/);
    }
    assert.match(JSON.stringify((await ok("ann", "board-get", { id: c.id })).commission), /private words/);
  });

  it("takes file access away when the work is given back", async () => {
    const brief = file("ann"), c = await post({ mediaIds: [brief] });
    await ok("ben", "board-claim", { id: c.id });
    await no(/why/, "ann", "board-release", { id: c.id });
    const back = (await ok("ben", "board-release", { id: c.id, reason: "No time this week" })).commission;
    assert.equal(back.status, "open"); assert.equal(sees("ben", brief), false);
    assert.match(bell("ann")[0], /gave back.*No time/);
    await ok("cat", "board-claim", { id: c.id });
  });

  it("lets the poster choose who does it", async () => {
    const c = await post({ pick: "ask" });
    await no(/how you would do it/, "ben", "board-claim", { id: c.id });
    assert.equal((await ok("ben", "board-claim", { id: c.id, note: "I would use lino print" })).asked, true);
    await ok("cat", "board-claim", { id: c.id, note: "I would paint it by hand" });
    assert.equal((await ok("cat", "board-get", { id: c.id })).commission.asks.length, 0, "people asking cannot read each other's offers");
    const mine = (await ok("ann", "board-get", { id: c.id })).commission;
    assert.deepEqual(mine.asks.map((a) => a.name), ["Ben", "Cat"]);
    const set = (await ok("ann", "board-choose", { id: c.id, askId: mine.asks[1].id })).commission;
    assert.equal(set.worker, "Cat"); assert.equal(set.claimNote, "I would paint it by hand");
    assert.match(bell("ben")[0], /someone else/);
  });

  it("an invited commission is seen and picked up only by the people invited", async () => {
    await no(/who can see this/, "ann", "board-create", { title: "Quiet job", brief: "Only for people I know.", seenBy: "invited" });
    await no(/Nobody on Concord goes by zed/, "ann", "board-create", { title: "Quiet job", brief: "Only for people I know.", seenBy: "invited", invite: "zed" });
    const c = await post({ title: "Quiet job", seenBy: "invited", invite: "@ben" });
    assert.match(bell("ben")[0], /invited you/);
    assert.equal((await ok("cat", "board-state")).commissions.length, 0);
    await no(/not on the board/, "cat", "board-claim", { id: c.id });
    await ok("ben", "board-claim", { id: c.id });
    await no(/doing this work/, "ann", "board-uninvite", { id: c.id, name: "Ben" });
  });

  it("a date can move after pickup, but the agreed work cannot", async () => {
    const c = await post({ due: plus(1) });
    await ok("ben", "board-claim", { id: c.id });
    await no(/still move the date/, "ann", "board-update", { id: c.id, title: "Draw ten posters" });
    raw(c.id).due = plus(-3);
    assert.equal((await ok("ben", "board-submit", { id: c.id, summary: "Sorry this is late" })).commission.work[0].late, true, "late work can still be handed in");
    assert.equal((await ok("ann", "board-update", { id: c.id, due: plus(4) })).commission.late, false);
    assert.match(bell("ben")[0], /moved “Draw a poster”/);
    await no(/already passed/, "ann", "board-update", { id: c.id, due: "2020-01-01" });
    await no(/not a real date/, "ann", "board-update", { id: c.id, due: "2027-02-31" });
  });

  it("a notice past its date leaves the board, stays with its poster and can come back", async () => {
    const c = await post({ due: plus(1) }); raw(c.id).due = plus(-3);
    assert.equal((await ok("ben", "board-state")).commissions.length, 0);
    await no(/date for this one has passed/, "ben", "board-claim", { id: c.id });
    assert.match((await ok("ann", "board-state")).next.label, /new date/);
    await ok("ann", "board-update", { id: c.id, due: plus(2) });
    assert.equal((await ok("ben", "board-state")).commissions.length, 1);
  });

  it("settling a disagreement takes both people", async () => {
    const c = await post(); await ok("ben", "board-claim", { id: c.id });
    await ok("ann", "board-dispute-open", { id: c.id, reason: "Nothing has arrived for weeks" });
    await no(/Settle the disagreement/, "ann", "board-cancel", { id: c.id });
    await no(/Settle the disagreement/, "ben", "board-submit", { id: c.id, summary: "Work during the pause" });
    await no(/offered a way/, "ben", "board-dispute-agree", { id: c.id });
    await ok("ann", "board-dispute-offer", { id: c.id, words: "Ben hands it back, no hard feelings", then: "reopen" });
    await no(/other person has to agree/, "ann", "board-dispute-agree", { id: c.id });
    await no(/two people/, "cat", "board-dispute-agree", { id: c.id });
    assert.match((await ok("ben", "board-state")).next.label, /Answer the offer/);
    await ok("ben", "board-dispute-agree", { id: c.id });
    const after = (await ok("ann", "board-get", { id: c.id })).commission;
    assert.equal(after.status, "open"); assert.equal(after.worker, null); assert.equal(after.disputes[0].agreed.thenName, "Put it back on the board");
  });

  it("never stores an amount", async () => {
    const c = await post({ rewardCc: 500, price: 20, steps: [{ title: "One", rewardCc: 5 }] });
    assert.doesNotMatch(JSON.stringify(raw(c.id)), /reward|price|500/i);
    assert.equal((await ok("ann", "board-state")).rewardsOpen, false);
  });

  it("a projects task and a calendar day keep up with the commission", async () => {
    const c = await post({ due: plus(3) }); await ok("ben", "board-claim", { id: c.id });
    const sent = await ok("ben", "board-send-to-projects", { id: c.id });
    assert.equal((await ok("ben", "board-send-to-projects", { id: c.id })).again, true);
    await ok("ben", "board-to-calendar", { id: c.id });
    assert.equal((await ok("ann", "board-get", { id: c.id })).commission.task, null, "the poster has not sent it to their own Projects");
    const board = (await ACTIONS.get("projects.project-list")(as("ben"), {}, {})).result.projects.find((p) => p.name === "Commissions");
    const tasks = async () => (await ACTIONS.get("projects.task-list")(as("ben"), {}, { projectId: board.id })).result.tasks;
    const events = () => [...(globalThis._concordSTATE.calendarLens.events.get("ben") || [])].filter((e) => !e.deletedAt);
    assert.equal((await tasks()).length, 1); assert.equal((await tasks())[0].id, sent.task.id); assert.equal((await tasks())[0].status, "in_progress");
    assert.equal(events().length, 1);
    await ok("ann", "board-update", { id: c.id, due: plus(6) });
    assert.equal((await tasks())[0].dueDate, plus(6)); assert.equal(events()[0].start.slice(0, 10), plus(6));
    const w = (await ok("ben", "board-submit", { id: c.id, summary: "All done and sent" })).commission.work[0];
    await ok("ann", "board-review", { id: c.id, workId: w.id, decision: "accept" });
    assert.equal((await tasks())[0].status, "done"); assert.equal(events().length, 0);
  });

  it("three reports hide a notice until someone looks, and a moderator decides", async () => {
    const c = await post();
    await no(/your own notice/, "ann", "board-report", { id: c.id, category: "spam", reason: "just testing" });
    for (const u of ["ben", "cat"]) await ok(u, "board-report", { id: c.id, category: "spam", reason: "This is an advert" });
    await no(/already reported/, "ben", "board-report", { id: c.id, category: "spam", reason: "This is an advert" });
    assert.equal((await ok("dan", "board-state")).commissions.length, 1);
    await ok("dan", "board-report", { id: c.id, category: "spam", reason: "This is an advert" });
    assert.equal((await ok("ben", "board-state")).commissions.length, 0);
    assert.equal((await ok("ann", "board-get", { id: c.id })).commission.hidden, true);
    const S = globalThis._concordSTATE, queue = getModerationQueue(S, {});
    assert.equal((queue.items || queue.queue)[0].title, "Draw a poster");
    resolveReport(S, [...S._moderation.reports.keys()][0], "mod", { action: "approve" }); // one decision settles all three
    assert.equal((await ok("ben", "board-state")).commissions.length, 1);
    await ok("cat", "board-report", { id: c.id, category: "spam", reason: "It really is an advert" });
    resolveReport(S, [...S._moderation.reports.keys()].at(-1), "mod", { action: "remove", reason: "Advert" });
    assert.equal((await ok("ben", "board-state")).commissions.length, 0);
    restoreContent(S, c.id, "mod", "Looked again");
    assert.equal((await ok("ben", "board-state")).commissions.length, 1);
  });

  it("people who blocked each other do not meet here", async () => {
    const c = await post();
    globalThis._concordSTATE.socialLens = { moderation: { ann: { blocked: ["ben"] } } };
    assert.equal((await ok("ben", "board-state")).commissions.length, 0);
    await no(/not on the board/, "ben", "board-claim", { id: c.id });
    await no(/Nobody on Concord/, "ann", "board-invite", { id: c.id, invite: "ben" });
  });

  it("reminds once, and only about work that is waiting", async () => {
    const c = await post({ due: plus(1) }); await ok("ben", "board-claim", { id: c.id });
    assert.equal(sweepCommissions(), 1); assert.equal(sweepCommissions(), 0);
    assert.match(bell("ben")[0], /due tomorrow/);
    raw(c.id).due = null; raw(c.id).updatedAt = new Date(Date.now() - 8 * 86400000).toISOString();
    assert.equal(sweepCommissions(), 1); assert.match(bell("ben")[0], /How is/);
    raw(c.id).updatedAt = new Date(Date.now() - 15 * 86400000).toISOString();
    assert.equal(sweepCommissions(), 1); assert.match(bell("ann")[0], /quiet for two weeks/);
  });

  it("nobody can hoard work or flood a conversation", async () => {
    for (let i = 0; i < 5; i++) await ok("ben", "board-claim", { id: (await post({ title: `Poster number ${i}` })).id });
    const c = await post({ title: "One too many" });
    await no(/most at once/, "ben", "board-claim", { id: c.id });
    for (let i = 0; i < 6; i++) await ok("cat", "board-say", { id: c.id, body: `question ${i}` });
    await no(/Give people a minute/, "cat", "board-say", { id: c.id, body: "again" });
    assert.equal((await no(/already have/, "ann", "board-create", { title: "one too many", brief: "The same thing over again" })).code, "duplicate");
  });

  it("a visitor can look but not touch, and a bad link or advisory is refused", async () => {
    const c = await post();
    assert.equal((await ok(null, "board-state")).commissions.length, 1);
    assert.equal((await call(null, "board-claim", { id: c.id })).ok, false);
    await no(/web address/, "ann", "board-create", { title: "Bad link", brief: "This one has a bad link.", links: ["javascript:alert(1)"] });
    await no(/not a published GitHub advisory/, "ann", "board-create", { title: "Made up", brief: "An invented advisory here.", advisory: { id: "GHSA-1", url: "https://github.com/advisories/GHSA-1", publishedAt: "2026-01-01" } });
  });

  it("a taken-down notice can be deleted, with its files, unless someone worked on it", async () => {
    const f = file("ann"), c = await post({ mediaIds: [f] });
    await ok("ann", "board-cancel", { id: c.id });
    assert.equal((await ok("ann", "board-delete", { id: c.id })).commission, null);
    assert.equal(getMediaDTU(globalThis._concordSTATE, f).ok, false);
    const d = await post({ title: "Worked on" }); await ok("ben", "board-claim", { id: d.id }); await ok("ben", "board-submit", { id: d.id, summary: "Here is the work" });
    await ok("ann", "board-cancel", { id: d.id }); await no(/record stays/, "ann", "board-delete", { id: d.id });
  });

  it("an agent has to ask the person before speaking or agreeing for them", async () => {
    const src = readFileSync(new URL("../lib/commission-board.js", import.meta.url), "utf8");
    const all = [...src.matchAll(/register\("bounties", "(board-[a-z-]+)"/g)].map((m) => m[1]);
    const free = ["board-state", "board-find", "board-get", "board-uninvite", "board-update", "board-files", "board-delete", "board-unask", "board-milestone-add", "board-milestone-set", "board-milestone-delete", "board-unsay", "board-dispute-withdraw", "board-report", "board-send-to-projects", "board-to-calendar", "board-draft-save", "board-drafts", "board-draft-delete"];
    assert.deepEqual(all.filter((a) => !askFirst("bounties", a)).sort(), [...free].sort());
    const c = await post();
    assert.match((await ok("ben", "record-line", { input: { id: c.id, note: "I can do it" } })).text, /Draw a poster, posted by Ann: I can do it/);
  });
});

describe("drafts", () => {
  it("keeps a notice private to its writer until it is posted", async () => {
    assert.equal((await call(null, "board-draft-save", { title: "Secret job" })).ok, false, "a visitor without an account keeps no drafts");
    await no(/Write a title or a description/, "ann", "board-draft-save", {});
    const d = (await ok("ann", "board-draft-save", { title: "Sign for the shop", brief: "Still deciding who should see this.", seenBy: "invited" })).draft;
    assert.equal(d.form.title, "Sign for the shop");
    // nobody else sees it, and it is not on the board
    assert.deepEqual((await ok("ben", "board-drafts")).drafts, []);
    assert.deepEqual((await ok("ann", "board-state")).commissions, []);
    await no(/not yours/, "ben", "board-draft-save", { draftId: d.id, title: "Taken over" });
    await no(/not yours/, "ben", "board-draft-delete", { draftId: d.id });
    const again = (await ok("ann", "board-draft-save", { draftId: d.id, title: "Sign for the shop door", brief: "Still deciding." })).draft;
    assert.equal(again.id, d.id);
    assert.deepEqual((await ok("ann", "board-drafts")).drafts.map((x) => x.form.title), ["Sign for the shop door"]);
    await ok("ann", "board-draft-delete", { draftId: d.id });
    assert.deepEqual((await ok("ann", "board-drafts")).drafts, []);
  });
});
