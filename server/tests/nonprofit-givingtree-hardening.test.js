// Nonprofit Giving Tree hardening pins (lens 26 refinement):
// placeholder identities never reach a per-user bucket, strict inputs
// never coerce, refused writes are atomic, board/list/export project
// allowlists, totals derive from records, import validates whole and
// reconciles, calendar dedupes under parallel calls, no fake queue.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerNonprofitActions, { _setNonprofitMailerForTest } from "../domains/nonprofit.js";

const handlers = new Map();
registerNonprofitActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params, artifact = null) =>
  handlers.get(`nonprofit.${action}`)(ctx, artifact, params || {});
const A = { actor: { userId: "hard-tree-a" } };
const B = { actor: { userId: "hard-tree-b" } };

describe("Giving Tree hardening", () => {
  before(() => { globalThis._concordSTATE = { dtus: new Map() }; });

  it("placeholder spellings never read or write a per-user bucket", async () => {
    const c = run("campaign-create", A, { name: "Gate TEST", goal: 100 }).result.campaign;
    run("donation-log", A, { campaignId: c.id, amount: 10 });
    const s = globalThis._concordSTATE.nonprofitLens;
    for (const key of ["anon", "anonymous", "guest", "Anonymous", "GUEST", " guest "]) {
      if (!s.campaigns.has(key)) s.campaigns.set(key, []);
      s.campaigns.get(key).push({ id: `legacy-${key}`, name: `Legacy ${key} TEST`, goal: 1,
        status: "active", donations: [{ id: "d1", amount: 99, donor: "Legacy TEST", at: new Date().toISOString() }],
        createdAt: new Date().toISOString(), secretNote: "EXAMPLE-SECRET" });
    }
    for (const id of [undefined, "anon", "anonymous", "guest", "Anonymous", "GUEST", " guest ", "", 0, {}]) {
      const ctx = id === undefined ? { actor: {} } : { actor: { userId: id } };
      const board = run("givingtree-board", ctx).result;
      assert.equal(board.viewer.signedIn, false, `board signed out for ${String(id)}`);
      assert.equal(board.campaigns.length, 0);
      assert.equal(run("campaign-list", ctx).result.campaigns.length, 0, `campaign-list empty for ${String(id)}`);
      assert.equal(run("donor-list", ctx).result.donors.length, 0);
      assert.equal(run("nonprofit-dashboard", ctx).result.campaigns, 0);
      assert.equal(run("givingtree-export", ctx).ok, false);
      assert.equal(run("donation-log", ctx, { campaignId: c.id, amount: 5 }).ok, false, "stateful non-write-named refuses");
      assert.equal(run("pledge-charge", ctx, { donorId: "x", pledgeId: "y", method: "check" }).ok, false);
      assert.equal(run("receipt-generate", ctx, { donorId: "x", giftId: "y" }).ok, false);
      assert.equal(run("shift-log-hours", ctx, { volunteerId: "x", hours: 1 }).ok, false);
      assert.equal((await run("thankyou-run", ctx)).ok, false);
      assert.equal((await run("givingtree-calendar", ctx, { kind: "grant", id: "x" })).ok, false);
    }
  });

  it("strict inputs refuse instead of coercing; refused updates are atomic", async () => {
    assert.equal(run("campaign-create", A, { name: 42 }).ok, false, "non-string name");
    assert.equal(run("campaign-create", A, { name: "x".repeat(161) }).ok, false, "over-long not truncated");
    assert.equal(run("campaign-create", A, { name: "String Goal TEST", goal: "100" }).ok, false, "string goal");
    assert.equal(run("campaign-create", A, { name: "Neg Goal TEST", goal: -5 }).ok, false, "negative goal not clamped");
    assert.equal(run("campaign-create", A, { name: "Date TEST", deadline: "2027-02-30" }).ok, false, "rollover date");
    assert.equal(run("campaign-create", A, { name: "Date2 TEST", deadline: "next Friday" }).ok, false, "free-text date");
    const c = run("campaign-create", A, { name: "Strict TEST", goal: 500, deadline: "2027-03-14" }).result.campaign;
    assert.equal(run("donation-log", A, { campaignId: c.id, amount: "25" }).ok, false, "string amount");
    assert.equal(run("donation-log", A, { campaignId: c.id, amount: 25, recurring: "yes" }).ok, false, "non-boolean recurring");
    const beforeC = JSON.stringify(run("campaign-list", A).result.campaigns.find((x) => x.id === c.id));
    assert.equal(run("campaign-update", A, { id: c.id, status: "bogus" }).ok, false, "bad status enum not ignored");
    assert.equal(run("campaign-update", A, { id: c.id, status: "paused", goal: "1" }).ok, false);
    assert.equal(JSON.stringify(run("campaign-list", A).result.campaigns.find((x) => x.id === c.id)), beforeC, "atomic campaign-update");

    const d = run("donor-create", A, { name: "Strict Donor TEST", email: "strict@example.com" }).result.donor;
    assert.equal(run("donor-create", A, { name: "Bad Email TEST", email: "not-an-email" }).ok, false);
    assert.equal(run("donor-create", A, { name: "Header TEST\nBcc: x@example.com" }).ok, false, "header newline");
    assert.equal(run("donor-gift-log", A, { donorId: d.id, amount: 10, method: "card" }).ok, false, "processor method not recorded as received");
    assert.equal(run("donor-gift-log", A, { donorId: d.id, amount: 10, date: "2027-02-30" }).ok, false);
    const labelGift = run("donor-gift-log", A, { donorId: d.id, amount: 10, campaign: "Spring Label TEST" });
    assert.equal(labelGift.ok, true, "campaign label contract kept");
    assert.equal(labelGift.result.campaignLinked, false, "unknown campaign is a label only, never a silent link");
    const beforeD = JSON.stringify(run("donor-list", A).result.donors.find((x) => x.id === d.id));
    assert.equal(run("donor-update", A, { id: d.id, name: "", email: "new@example.com" }).ok, false, "blank name refused");
    assert.equal(JSON.stringify(run("donor-list", A).result.donors.find((x) => x.id === d.id)), beforeD, "atomic donor-update");
    assert.equal(run("pledge-create", A, { donorId: d.id, amount: 20, frequency: "daily" }).ok, false, "bad frequency not defaulted");
    assert.equal((await run("comm-send", A, { donorId: d.id, kind: "bogus" })).ok, false, "bad comm kind not defaulted");
  });

  it("giving page slug is unique, amounts are the organiser's, totals derive", () => {
    const p = run("donation-page-create", A, { title: "Shelves TEST", goal: 500, suggestedAmounts: [10, 25] }).result.page;
    assert.equal(run("donation-page-create", B, { title: "Shelves TEST", goal: 1, suggestedAmounts: [5] }).ok, false,
      "same slug for another organiser would make the public page ambiguous");
    assert.equal(run("donation-page-create", A, { title: "No Amounts TEST", goal: 10 }).result.page.suggestedAmounts.length, 0,
      "no invented suggested amounts");
    assert.equal(run("donation-page-create", A, { title: "Bad Amounts TEST", suggestedAmounts: [10, "25", -5] }).ok, false);
    assert.equal(run("donation-page-create", A, { title: "Cover TEST", coverImage: "javascript:alert(1)" }).ok, false, "cover scheme");
    run("donation-page-update", A, { id: p.id, published: true });
    run("donation-page-give", A, { pageId: p.id, amount: 40, donor: "Page Donor TEST" });
    const s = globalThis._concordSTATE.nonprofitLens;
    const stored = s.donationPages.get(A.actor.userId).find((x) => x.id === p.id);
    stored.raised = 999999; // legacy drift must not present
    const listed = run("donation-page-list", A).result.pages.find((x) => x.id === p.id);
    assert.equal(listed.raised, 40, "page raised derives from recorded donations");
    const pub = run("donation-page-public", { actor: {} }, { slug: p.slug }).result;
    assert.equal(pub.page.raised, 40);
    assert.equal(pub.acceptsOnlinePayments, false);
    assert.ok(!JSON.stringify(pub).includes("Page Donor TEST"), "no donor identity publicly");
  });

  it("board/list/export project allowlists; malformed legacy rows never throw", () => {
    const s = globalThis._concordSTATE.nonprofitLens;
    const u = A.actor.userId;
    s.campaigns.get(u).push({ id: "legacy-c", name: "Legacy Campaign TEST", goal: "lots", status: "weird",
      donations: "nope", createdAt: null, secretNote: "EXAMPLE-SECRET" });
    s.donors.get(u).push({ id: "legacy-d", name: "Legacy Donor TEST", email: "legacy@example.com",
      gifts: "nope", comms: null, pledges: [{ id: "lp", amount: "20", status: "active", paid: 0 }],
      secretNote: "EXAMPLE-SECRET" });
    if (!s.volunteers) s.volunteers = new Map();
    if (!s.volunteers.has(u)) s.volunteers.set(u, []);
    s.volunteers.get(u).push({ id: "legacy-v", name: "Legacy Vol TEST", shifts: "nope", totalHours: "many", secretNote: "EXAMPLE-SECRET" });
    const board = run("givingtree-board", A).result;
    assert.ok(!JSON.stringify(board).includes("EXAMPLE-SECRET"), "board allowlist");
    const legacyCampaign = board.campaigns.find((x) => x.id === "legacy-c");
    assert.equal(legacyCampaign.raised, 0);
    assert.equal(legacyCampaign.donorCount, 0);
    const exp = run("givingtree-export", A).result;
    assert.ok(!exp.content.includes("EXAMPLE-SECRET"), "export allowlist");
    assert.match(exp.content, /keep it private/i);
    assert.equal(run("donor-segment", A, { majorThreshold: "1000" }).ok, false, "string threshold");
    assert.equal(run("receipt-annual", A, { donorId: "legacy-d", year: "2026" }).ok, false, "string year");
  });

  it("import validates whole, reconciles, and never partially files", () => {
    const before = run("givingtree-board", B).result.counts;
    const bad = JSON.stringify({ kind: "concord-givingtree", version: 1,
      donors: [{ name: "Import Donor TEST", email: "imp@example.com", createdAt: "2026-01-01T00:00:00.000Z",
        gifts: [{ id: "g1", amount: -50, at: "2026-01-02" }], comms: [], pledges: [] }],
      campaigns: [{ name: "Import Campaign TEST", goal: 100, status: "active", donations: [], createdAt: "2026-01-01T00:00:00.000Z" }] });
    const r = run("givingtree-import", B, { content: bad });
    assert.equal(r.ok, false, "negative gift refuses whole file");
    const after = run("givingtree-board", B).result.counts;
    assert.deepEqual(after, before, "nothing partially filed");
    const good = JSON.stringify({ kind: "concord-givingtree", version: 1,
      donors: [{ name: "Import Donor TEST", email: "imp@example.com", createdAt: "2026-01-01T00:00:00.000Z",
        gifts: [{ id: "g1", amount: 50, at: "2026-01-02", fund: "General", method: "check" }], comms: [], pledges: [],
        secretNote: "EXAMPLE-SECRET" }],
      campaigns: [{ name: "Import Campaign TEST", goal: 100, status: "active", donations: [], createdAt: "2026-01-01T00:00:00.000Z" }] });
    const ok1 = run("givingtree-import", B, { content: good });
    assert.equal(ok1.ok, true);
    assert.equal(ok1.result.added.donors, 1);
    assert.ok(ok1.result.skipped && ok1.result.rejected, "reconcile buckets present");
    assert.ok(!JSON.stringify(run("givingtree-board", B).result).includes("EXAMPLE-SECRET"), "import allowlist");
    const ok2 = run("givingtree-import", B, { content: good });
    assert.equal(ok2.result.added.donors, 0, "re-import dedupes");
    assert.equal(ok2.result.deduped, true);
    const overCap = JSON.stringify({ kind: "concord-givingtree", version: 1,
      donors: Array.from({ length: 1001 }, (_, i) => ({ name: `Cap ${i} TEST`, createdAt: "2026-01-01T00:00:00.000Z", gifts: [], comms: [], pledges: [] })) });
    assert.equal(run("givingtree-import", B, { content: overCap }).ok, false, "over-cap refuses whole, not truncated");
  });

  it("calendar parallel calls file one reminder; kind is strict", async () => {
    const g = run("givingtree-grant-create", A, { name: "Cal Grant TEST", funder: "Funder TEST",
      amount: 100, status: "reporting", reportDue: "2027-03-15" }).result.grant;
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls += 1; await new Promise((r) => setTimeout(r, 20)); return { ok: true };
    }]]);
    const [r1, r2] = await Promise.all([
      run("givingtree-calendar", A, { kind: "grant", id: g.id }),
      run("givingtree-calendar", A, { kind: "grant", id: g.id }),
    ]);
    assert.equal(calls, 1, "parallel calendar dedupes before await");
    assert.equal(r1.result.confirmed, true);
    assert.equal(r2.result.confirmed, true);
    assert.equal((await run("givingtree-calendar", A, { kind: "bogus", id: g.id })).ok, false, "bad kind not coerced to grant");
    delete globalThis.__concordLensActions;
  });

  it("thank-you sweep parallel calls send once; ack flips only on acceptance", async () => {
    const C = { actor: { userId: "hard-tree-c" } };
    const d = run("donor-create", C, { name: "Sweep TEST", email: "sweep@example.com" }).result.donor;
    run("donor-gift-log", C, { donorId: d.id, amount: 30, method: "check" });
    let sends = 0;
    _setNonprofitMailerForTest(async () => { sends += 1; await new Promise((r) => setTimeout(r, 20)); return { ok: true }; });
    const [r1, r2] = await Promise.all([run("thankyou-run", C), run("thankyou-run", C)]);
    _setNonprofitMailerForTest(null);
    assert.equal(sends, 1, "parallel sweep dedupes");
    assert.equal(r1.result.sent + r2.result.sent >= 1, true);
    const donor = run("donor-list", C).result.donors.find((x) => x.id === d.id);
    assert.equal(donor.gifts[0].ackSent, true);
  });

  it("benches refuse malformed stated inputs; no fake queued acknowledgment", () => {
    assert.equal(run("volunteerMatch", A, {}, { data: { skills: [42], availability: [] } }).ok, false);
    assert.equal(run("donorRetention", A, { givingHistory: [{ date: "junk" }], year: 2026 }, { data: {} }).ok, false);
    assert.equal(run("campaignProgress", A, {}, { data: { goalAmount: "100", raisedAmount: 10 } }).ok, false);
    const ack = run("send-acknowledgment", A, {}, { data: { name: "Bob TEST", amount: 10, email: "b@example.com" } });
    assert.equal(ack.result.acknowledged, false, "nothing was sent or queued");
    assert.match(ack.result.message, /not sent|nothing/i);
  });

  it("grant/event/volunteer strictness", () => {
    assert.equal(run("givingtree-grant-create", A, { name: "G TEST", status: "bogus" }).ok, false);
    assert.equal(run("givingtree-grant-create", A, { name: "G TEST", reportDue: "2027-02-30" }).ok, false);
    assert.equal(run("givingtree-grant-create", A, { name: "G TEST", deliverables: [{ label: "Report", status: "bogus" }] }).ok, false);
    assert.equal(run("event-create", A, { name: "E TEST", ticketPrice: 25 }).ok, false, "no ticket sale record while payments closed");
    const e = run("event-create", A, { name: "Event TEST", goal: 100 }).result.event;
    const t = run("p2p-team-create", A, { eventId: e.id, captain: "Cap TEST" }).result.team;
    assert.equal(t.personalGoal, 0, "no invented team goal");
    assert.equal(run("p2p-donate", A, { eventId: e.id, teamId: t.id, amount: "10" }).ok, false);
    const v = run("volunteer-signup", A, { name: "Vol TEST", skills: "sorting" }).result.volunteer;
    assert.equal(run("shift-schedule", A, { volunteerId: v.id, role: "Sorting", date: "2027-02-30" }).ok, false);
    assert.equal(run("shift-schedule", A, { volunteerId: v.id, role: "Sorting", date: "2027-03-01", startTime: "25:00" }).ok, false);
    assert.equal(run("shift-log-hours", A, { volunteerId: v.id, hours: "3" }).ok, false);
    assert.equal(run("shift-log-hours", A, { volunteerId: v.id, hours: 100 }).ok, false, "implausible hours refused");
  });
});

// AUDIT-26 cure pins: whole-file import atomicity (incl. frozen
// filing buckets), multiset dedupe that keeps distinct records,
// frozen nested rows never partially mutate or send, legacy cover
// credentials never project, complete-campaign rule on both gift
// paths, calendar reminder follows a date change, null-id legacy
// rows count distinct, public slug skips a malformed twin, and the
// cheap residue (placeholder spellings, cancelled pledge, benches).
describe("Giving Tree AUDIT-26 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure-tree-a" } };
  const V = { actor: { userId: "cure-tree-b" } };

  it("placeholder spacing/zero-width spellings and trim aliases are signed out", () => {
    reset();
    run("campaign-create", U, { name: "Gate TEST", goal: 10 });
    for (const id of ["a non", "anon\u200b", "a n o n y m o u s", "g u e s t", " cure-tree-a "]) {
      const ctx = { actor: { userId: id } };
      assert.equal(run("givingtree-board", ctx).result.campaigns.length, 0, JSON.stringify(id));
      assert.equal(run("campaign-create", ctx, { name: "X TEST" }).ok, false, JSON.stringify(id));
    }
  });

  it("import validates campaign donations before filing anything", () => {
    reset();
    const payload = { kind: "concord-givingtree", version: 1,
      donors: [{ id: "src1", name: "Imported TEST", email: "imp@example.com", gifts: [{ amount: 10, at: "2026-01-01" }] }],
      campaigns: [{ name: "Bad Camp TEST", goal: 100, donations: [{ amount: "not-a-number", donor: "X" }] }] };
    assert.equal(run("givingtree-import", U, { content: JSON.stringify(payload) }).ok, false);
    assert.equal(run("donor-list", U).result.donors.length, 0, "donor not partially filed");
    assert.equal(run("campaign-list", U).result.campaigns.length, 0);
  });

  it("import into a frozen bucket files nothing in any section", () => {
    reset();
    run("donor-create", U, { name: "Seed TEST" });
    const s = globalThis._concordSTATE.nonprofitLens;
    s.campaigns.set(U.actor.userId, Object.freeze([]));
    const payload = { kind: "concord-givingtree", version: 1,
      donors: [{ name: "New Donor TEST", gifts: [] }],
      campaigns: [{ name: "New Camp TEST", goal: 10, donations: [] }] };
    const r = run("givingtree-import", U, { content: JSON.stringify(payload) });
    assert.equal(r.ok, false, "plain refusal, not a partial import");
    assert.equal(run("donor-list", U).result.donors.length, 1, "donor section rolled back / never filed");
  });

  it("import dedupe keeps distinct same-signature records; re-import is a multiset no-op", () => {
    reset();
    const payload = { kind: "concord-givingtree", version: 1,
      donors: [{ name: "Sam TEST", gifts: [{ amount: 10 }] }, { name: "Sam TEST", gifts: [{ amount: 10 }] },
        { name: "Sam TEST", gifts: [{ amount: 99 }] }],
      volunteers: [{ name: "Jo TEST", shifts: [] }, { name: "Jo TEST", shifts: [] }],
      events: [{ name: "Gala TEST", teams: [] }, { name: "Gala TEST", teams: [] }],
      grants: [{ name: "Grant TEST", funder: "F" }, { name: "Grant TEST", funder: "F" },
        { name: "Grant TEST", funder: "F", amount: 500 }],
      campaigns: [{ name: "Camp TEST", goal: 100, donations: [{ amount: 10, donor: "X" }] },
        { name: "Camp TEST", goal: 100, donations: [{ amount: 999, donor: "Y" }] }] };
    const first = run("givingtree-import", U, { content: JSON.stringify(payload) });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(first.result.added, { campaigns: 2, donors: 3, pages: 0, volunteers: 2, events: 2, grants: 3 });
    const second = run("givingtree-import", U, { content: JSON.stringify(payload) });
    assert.equal(second.result.deduped, true, "same file again adds nothing");
    assert.equal(run("donor-list", U).result.donors.length, 3);
  });

  it("frozen nested rows: no partial gift, pledge, comm or thank-you", async () => {
    reset();
    const c = run("campaign-create", U, { name: "Frozen Camp TEST", goal: 100 }).result.campaign;
    const d = run("donor-create", U, { name: "Frozen Donor TEST", email: "f@example.com" }).result.donor;
    const s = globalThis._concordSTATE.nonprofitLens;
    s.donors.get(U.actor.userId)[0].gifts = Object.freeze([]);
    assert.equal(run("donor-gift-log", U, { donorId: d.id, amount: 40, campaign: c.id }).ok, false);
    assert.equal(run("givingtree-board", U).result.counts.campaignRaised, 0, "campaign not credited");

    reset();
    const d2 = run("donor-create", U, { name: "Pledge Frozen TEST", email: "pf@example.com" }).result.donor;
    const p = run("pledge-create", U, { donorId: d2.id, amount: 20 }).result.pledge;
    globalThis._concordSTATE.nonprofitLens.donors.get(U.actor.userId)[0].gifts = Object.freeze([]);
    assert.equal(run("pledge-charge", U, { donorId: d2.id, pledgeId: p.id, method: "check" }).ok, false);
    assert.equal(run("pledge-list", U).result.pledges[0].paid, 0, "paid not partially mutated");

    reset();
    const d3 = run("donor-create", U, { name: "Mail Frozen TEST", email: "mf@example.com" }).result.donor;
    run("donor-gift-log", U, { donorId: d3.id, amount: 10 });
    globalThis._concordSTATE.nonprofitLens.donors.get(U.actor.userId)[0].comms = Object.freeze([]);
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    assert.equal((await run("comm-send", U, { donorId: d3.id, kind: "thank_you" })).ok, false);
    const sweep = await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "no mail sent without a log");
    assert.equal(sweep.result.sent, 0);
    assert.equal(sweep.result.notSent, 1);
  });

  it("legacy cover-image credentials never project on board, export or public page", () => {
    reset();
    globalThis._concordSTATE.nonprofitLens = {
      campaigns: new Map(), donors: new Map(), volunteers: new Map(), events: new Map(), grants: new Map(),
      donationPages: new Map([[U.actor.userId, [
        { id: "lp", slug: "legacy-page", title: "Legacy Page TEST", published: true,
          coverImage: "https://user:pass@example.com/x.png", donations: [] },
        { id: "gp", slug: "good-page", title: "Good Page TEST", published: true,
          coverImage: "https://example.com/x.png", donations: [] },
      ]]]),
    };
    assert.ok(!JSON.stringify(run("givingtree-board", U).result).includes("user:pass"));
    assert.ok(!run("givingtree-export", U).result.content.includes("user:pass"));
    const pub = run("donation-page-public", V, { slug: "legacy-page" });
    assert.equal(pub.ok, true);
    assert.equal(pub.result.page.coverImage, null, "credential cover stripped, page still served");
    assert.equal(run("donation-page-public", V, { slug: "good-page" }).result.page.coverImage,
      "https://example.com/x.png", "clean cover kept");
  });

  it("complete campaign refuses donor-gift-log link as well as donation-log", () => {
    reset();
    const c = run("campaign-create", U, { name: "Done Camp TEST", goal: 100 }).result.campaign;
    const d = run("donor-create", U, { name: "Giver TEST" }).result.donor;
    run("campaign-update", U, { id: c.id, status: "complete" });
    assert.equal(run("donation-log", U, { campaignId: c.id, amount: 5 }).ok, false);
    assert.equal(run("donor-gift-log", U, { donorId: d.id, amount: 5, campaign: c.id }).ok, false);
    assert.equal(run("donor-gift-log", U, { donorId: d.id, amount: 5, campaign: "Done Camp TEST" }).ok, false,
      "by unique name too");
    assert.equal(run("givingtree-board", U).result.counts.campaignRaised, 0);
    assert.equal(run("givingtree-board", U).result.counts.donorGifts, 0, "nothing partially filed");
  });

  it("calendar reminder follows a grant/shift date change with a new receipt", async () => {
    reset();
    const g = run("givingtree-grant-create", U, { name: "Cal TEST", reportDue: "2027-01-01" }).result.grant;
    const v = run("volunteer-signup", U, { name: "Vol TEST" }).result.volunteer;
    const sh = run("shift-schedule", U, { volunteerId: v.id, role: "Setup", date: "2027-01-02", startTime: "09:00" }).result.shift;
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { calls += 1; return { ok: true }; }]]);
    assert.equal((await run("givingtree-calendar", U, { kind: "grant", id: g.id })).result.deduped, false);
    assert.equal((await run("givingtree-calendar", U, { kind: "grant", id: g.id })).result.deduped, true);
    run("givingtree-grant-update", U, { id: g.id, reportDue: "2027-06-01" });
    const moved = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    assert.equal(moved.result.deduped, false, "new date files a new reminder");
    assert.match(moved.result.note, /earlier|previous|moved/i, "old reminder named");
    assert.equal((await run("givingtree-calendar", U, { kind: "grant", id: g.id })).result.deduped, true);
    assert.equal((await run("givingtree-calendar", U, { kind: "shift", id: sh.id })).result.deduped, false);
    assert.equal(calls, 3);
    delete globalThis.__concordLensActions;
  });

  it("null-id legacy donors/volunteers count distinct in retention and roles", () => {
    reset();
    const y = new Date().getUTCFullYear();
    globalThis._concordSTATE.nonprofitLens = {
      campaigns: new Map(), events: new Map(), grants: new Map(), donationPages: new Map(),
      donors: new Map([[U.actor.userId, [
        { name: "NoId One TEST", gifts: [{ amount: 10, at: `${y - 1}-06-01` }, { amount: 10, at: `${y}-06-01` }], pledges: [], comms: [] },
        { name: "NoId Two TEST", gifts: [{ amount: 10, at: `${y - 1}-06-01` }], pledges: [], comms: [] },
      ]]]),
      volunteers: new Map([[U.actor.userId, [
        { name: "Vol One TEST", shifts: [{ role: "Setup", loggedHours: 2, status: "completed" }] },
        { name: "Vol Two TEST", shifts: [{ role: "Setup", loggedHours: 3, status: "completed" }] },
      ]]]),
    };
    const board = run("givingtree-board", U).result;
    assert.equal(board.retention.priorTotal, 2);
    assert.equal(board.retention.retained, 1);
    assert.equal(board.volunteerRoles[0].signups, 2);
  });

  it("public slug skips a malformed published twin to the valid page", () => {
    reset();
    globalThis._concordSTATE.nonprofitLens = {
      campaigns: new Map(), donors: new Map(), volunteers: new Map(), events: new Map(), grants: new Map(),
      donationPages: new Map([
        ["owner1", [{ id: "bad", slug: "dup", title: "", published: true, donations: [] }]],
        ["owner2", [{ id: "good", slug: "dup", title: "Good Page TEST", published: true, donations: [] }]],
      ]),
    };
    const pub = run("donation-page-public", V, { slug: "dup" });
    assert.equal(pub.ok, true);
    assert.equal(pub.result.page.title, "Good Page TEST");
  });

  it("residue: cancelled pledge stays cancelled; benches claim no false-empty defaults", () => {
    reset();
    const d = run("donor-create", U, { name: "Residue TEST" }).result.donor;
    const p = run("pledge-create", U, { donorId: d.id, amount: 20 }).result.pledge;
    run("pledge-cancel", U, { donorId: d.id, pledgeId: p.id });
    assert.equal(run("pledge-update", U, { donorId: d.id, pledgeId: p.id, status: "active" }).ok, false);
    assert.equal(run("pledge-update", U, { donorId: d.id, pledgeId: p.id, amount: 30 }).ok, false);
    assert.equal(run("donorRetention", U, { givingHistory: [] }).result.retentionRate, null);
    assert.equal(run("campaignProgress", U, {}).result.onTrack, false);
    assert.equal(run("grantReporting", U, {}).result.funder, null);
    assert.equal(run("volunteerMatch", U, {}).result.matchScore, null);
    assert.equal(run("campaign-create", U, { name: "Status TEST", status: "bogus" }).ok, false,
      "create status is validated, never silently ignored");
  });
});

// AUDIT-26 PASS2 cure pins: accessor/ephemeral nested buckets refuse
// before any mutation or mail (stored-bucket proof), and the
// comm/thank-you/calendar log or receipt is reserved BEFORE the
// async delivery/dispatch, so a freeze during delivery leaves an
// honest logged state — never a false "nothing changed", never a
// duplicate on retry.
describe("Giving Tree AUDIT-26 pass2 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure2-tree-a" } };
  const V = { actor: { userId: "cure2-tree-b" } };
  const rawDonor = () => globalThis._concordSTATE.nonprofitLens.donors.get(U.actor.userId)[0];
  const board = () => run("givingtree-board", U).result;

  it("accessor nested buckets refuse: no partial gift, credit or mail", async () => {
    // Ephemeral donor gifts: campaign must not be credited alone.
    reset();
    const c = run("campaign-create", U, { name: "Acc Camp TEST", goal: 100 }).result.campaign;
    const d = run("donor-create", U, { name: "Acc Donor TEST", email: "acc@example.com" }).result.donor;
    Object.defineProperty(rawDonor(), "gifts", { get: () => [], configurable: true });
    assert.equal(run("donor-gift-log", U, { donorId: d.id, amount: 40, campaign: c.id }).ok, false);
    assert.equal(board().counts.campaignRaised, 0, "campaign not credited without the donor gift");
    assert.equal(board().counts.donorGiftTotal, 0);

    // Ephemeral campaign donations: donor gift must not file alone.
    reset();
    const c2 = run("campaign-create", U, { name: "Acc Camp2 TEST", goal: 100 }).result.campaign;
    const d2 = run("donor-create", U, { name: "Acc Donor2 TEST", email: "acc2@example.com" }).result.donor;
    const rawC = globalThis._concordSTATE.nonprofitLens.campaigns.get(U.actor.userId)[0];
    Object.defineProperty(rawC, "donations", { get: () => [], configurable: true });
    assert.equal(run("donor-gift-log", U, { donorId: d2.id, amount: 40, campaign: c2.id }).ok, false);
    assert.equal(run("donation-log", U, { campaignId: c2.id, amount: 5 }).ok, false);
    assert.equal(board().counts.donorGiftTotal, 0, "donor gift not orphaned");
    assert.equal(board().counts.campaignRaised, 0);

    // Stable getter returning the same array is still an accessor:
    // the bucket is not provably the row's stored bucket.
    reset();
    const d3 = run("donor-create", U, { name: "Stable TEST", email: "stable@example.com" }).result.donor;
    const stable = [];
    Object.defineProperty(rawDonor(), "gifts", { get: () => stable, configurable: true });
    assert.equal(run("donor-gift-log", U, { donorId: d3.id, amount: 10 }).ok, false);
    assert.equal(stable.length, 0, "nothing filed into an accessor bucket");

    // Ephemeral comms: no mail without a provable log.
    reset();
    const d4 = run("donor-create", U, { name: "Acc Mail TEST", email: "accmail@example.com" }).result.donor;
    run("donor-gift-log", U, { donorId: d4.id, amount: 10 });
    Object.defineProperty(rawDonor(), "comms", { get: () => [], configurable: true });
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    assert.equal((await run("comm-send", U, { donorId: d4.id, kind: "thank_you" })).ok, false);
    const sweep = await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "no mail sent into an ephemeral log");
    assert.equal(sweep.result.sent, 0);
    assert.equal(sweep.result.notSent, 1);
    assert.equal(board().counts.thankyouPending, 1, "ack stays pending, honestly");

    // The other nested buckets share the same proof.
    reset();
    const d5 = run("donor-create", U, { name: "Acc Pledge TEST" }).result.donor;
    Object.defineProperty(rawDonor(), "pledges", { get: () => [], configurable: true });
    assert.equal(run("pledge-create", U, { donorId: d5.id, amount: 20 }).ok, false);
    const v = run("volunteer-signup", U, { name: "Acc Vol TEST" }).result.volunteer;
    const rawV = globalThis._concordSTATE.nonprofitLens.volunteers.get(U.actor.userId)[0];
    Object.defineProperty(rawV, "shifts", { get: () => [], configurable: true });
    assert.equal(run("shift-schedule", U, { volunteerId: v.id, role: "Setup" }).ok, false);
    const pg = run("donation-page-create", U, { title: "Acc Page TEST" }).result.page;
    run("donation-page-update", U, { id: pg.id, published: true });
    const rawP = globalThis._concordSTATE.nonprofitLens.donationPages.get(U.actor.userId)[0];
    Object.defineProperty(rawP, "donations", { get: () => [], configurable: true });
    assert.equal(run("donation-page-give", U, { pageId: pg.id, amount: 5 }).ok, false);
    assert.equal(board().counts.pageRaised, 0);
    const ev = run("event-create", U, { name: "Acc Event TEST" }).result.event;
    const rawE = globalThis._concordSTATE.nonprofitLens.events.get(U.actor.userId)[0];
    Object.defineProperty(rawE, "teams", { get: () => [], configurable: true });
    assert.equal(run("p2p-team-create", U, { eventId: ev.id, captain: "Cap TEST" }).ok, false);
  });

  it("freeze during comm delivery: sent mail is logged, retry does not resend", async () => {
    reset();
    const d = run("donor-create", U, { name: "Freeze Mail TEST", email: "fm@example.com" }).result.donor;
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      Object.freeze(rawDonor().comms);
      return { ok: true };
    });
    const r = await run("comm-send", U, { donorId: d.id, kind: "thank_you" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.status, "sent");
    assert.equal(board().counts.commsSent, 1, "delivered mail is in the log");
    const retry = await run("comm-send", U, { donorId: d.id, kind: "thank_you" });
    _setNonprofitMailerForTest(null);
    assert.equal(retry.ok, false, "frozen log refuses before any second send");
    assert.equal(mail, 1, "no duplicate mail");
  });

  it("freeze during thank-you delivery: sent mail logged and acked, retry does not resend", async () => {
    reset();
    const d = run("donor-create", U, { name: "Freeze Sweep TEST", email: "fs@example.com" }).result.donor;
    run("donor-gift-log", U, { donorId: d.id, amount: 10 });
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      Object.freeze(rawDonor().comms);
      return { ok: true };
    });
    const sweep = await run("thankyou-run", U);
    assert.equal(sweep.result.sent, 1, JSON.stringify(sweep));
    assert.equal(board().counts.commsSent, 1);
    assert.equal(board().counts.thankyouPending, 0, "ack flipped with the log");
    const again = await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1, "no duplicate thank-you");
    assert.equal(again.result.sent, 0);
  });

  it("comm record frozen during delivery stays honestly sending; retry does not duplicate", async () => {
    reset();
    const d = run("donor-create", U, { name: "Pending Mail TEST", email: "pm@example.com" }).result.donor;
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      for (const comm of rawDonor().comms) Object.freeze(comm);
      return { ok: true };
    });
    const r = await run("comm-send", U, { donorId: d.id, kind: "thank_you" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.status, "sending", "unconfirmed log state is named, not claimed sent or unchanged");
    assert.equal(board().counts.commsSent, 0);
    assert.equal(board().counts.commsNotSent, 0);
    assert.equal(board().counts.commsSending, 1);
    const retry = await run("comm-send", U, { donorId: d.id, kind: "thank_you" });
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1, "retry never duplicates an unconfirmed send");
    assert.equal(retry.result.status, "sending");
    // The sending record survives export/import as sending.
    const exp = run("givingtree-export", U).result;
    const imp = run("givingtree-import", V, { content: exp.content });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal(run("givingtree-board", V).result.counts.commsSending, 1);
  });

  it("thank-you ack frozen during delivery: mail logged sent, retry does not resend", async () => {
    reset();
    const d = run("donor-create", U, { name: "Ack Freeze TEST", email: "af@example.com" }).result.donor;
    run("donor-gift-log", U, { donorId: d.id, amount: 10 });
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      Object.defineProperty(rawDonor().gifts[0], "ackSent", { writable: false });
      return { ok: true };
    });
    const sweep = await run("thankyou-run", U);
    assert.equal(sweep.result.sent, 1, JSON.stringify(sweep));
    assert.equal(board().counts.commsSent, 1, "sent mail is logged");
    assert.equal(board().counts.thankyouPending, 1, "ack honestly still pending");
    const again = await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1, "logged sent thank-you is never resent for the same gift");
    assert.equal(again.result.sent, 0);
  });

  it("freeze during calendar dispatch: reminder is receipted, retry dedupes", async () => {
    reset();
    const g = run("givingtree-grant-create", U, { name: "Freeze Cal TEST", reportDue: "2027-01-01" }).result.grant;
    board();
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls += 1;
      Object.freeze(globalThis._concordSTATE.nonprofitLens.givingCalendarReceipts.get(U.actor.userId));
      return { ok: true };
    }]]);
    const r = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    assert.equal(r.result.confirmed, true, JSON.stringify(r));
    const receipts = globalThis._concordSTATE.nonprofitLens.givingCalendarReceipts.get(U.actor.userId);
    assert.equal(receipts.length, 1, "created reminder carries a receipt record");
    const retry = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    delete globalThis.__concordLensActions;
    assert.equal(calls, 1, "retry does not duplicate the reminder");
    assert.equal(retry.result.confirmed, true);
    assert.equal(retry.result.deduped, true);
  });

  it("calendar dispatch failure with frozen receipts claims nothing and never duplicates", async () => {
    reset();
    const g = run("givingtree-grant-create", U, { name: "Fail Cal TEST", reportDue: "2027-01-01" }).result.grant;
    board();
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls += 1;
      Object.freeze(globalThis._concordSTATE.nonprofitLens.givingCalendarReceipts.get(U.actor.userId));
      return { ok: false };
    }]]);
    const r = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    assert.equal(r.result.confirmed, false, JSON.stringify(r));
    assert.doesNotMatch(r.result.note, /nothing was changed/i);
    const retry = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    delete globalThis.__concordLensActions;
    assert.equal(calls, 1, "unresolved receipt blocks a blind re-dispatch");
    assert.equal(retry.result.confirmed, false, "retry never claims a reminder that was not confirmed");
  });
});

describe("Giving Tree AUDIT-26 pass3 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure3-tree-a" } };
  const V = { actor: { userId: "cure3-tree-b" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const rawDonor = () => S().donors.get(U.actor.userId)[0];
  const board = (ctx = U) => run("givingtree-board", ctx).result;
  const donor = () => run("donor-create", U, { name: "Proxy TEST", email: "proxy@example.com" }).result.donor;
  const switchingRow = (real, key, stored, proofReads) => {
    let reads = 0;
    return new Proxy(real, {
      get(t, p, r) { if (p === key) { reads += 1; return reads <= proofReads ? stored : []; } return Reflect.get(t, p, r); },
      getOwnPropertyDescriptor(t, p) {
        if (p === key) return { value: stored, writable: true, enumerable: true, configurable: true };
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
  };
  const lyingBucket = () => new Proxy([], {
    get(t, p, r) {
      if (p === "push") return () => 1;
      if (p === "includes") return () => true;
      return Reflect.get(t, p, r);
    },
  });

  it("switching proxy rows refuse: no partial gift, credit, pledge or mail", async () => {
    reset();
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    const d = donor();
    S().donors.set(U.actor.userId, [switchingRow(rawDonor(), "gifts", [], 2)]);
    assert.equal(run("donor-gift-log", U, { donorId: d.id, amount: 40, campaign: c.id }).ok, false);
    assert.equal(board().counts.campaignRaised, 0, "campaign not credited alone");

    reset();
    const c2 = run("campaign-create", U, { name: "Camp2 TEST", goal: 100 }).result.campaign;
    const d2 = donor();
    S().campaigns.set(U.actor.userId, [switchingRow(S().campaigns.get(U.actor.userId)[0], "donations", [], 2)]);
    assert.equal(run("donor-gift-log", U, { donorId: d2.id, amount: 40, campaign: c2.id }).ok, false);
    assert.equal(board().counts.donorGiftTotal, 0, "donor gift not orphaned");

    reset();
    const d3 = donor();
    S().donors.set(U.actor.userId, [switchingRow(rawDonor(), "pledges", [], 2)]);
    assert.equal(run("pledge-create", U, { donorId: d3.id, amount: 10 }).ok, false);
    assert.equal(board().counts.pledges, 0);

    reset();
    const d4 = donor();
    S().donors.set(U.actor.userId, [switchingRow(rawDonor(), "comms", [], 3)]);
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    await run("comm-send", U, { donorId: d4.id, kind: "appeal" });
    await run("comm-send", U, { donorId: d4.id, kind: "appeal" });
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "no mail through a proxy log row");
  });

  it("lying-includes proxy buckets refuse: nothing claimed filed or sent", async () => {
    reset();
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    const d = donor();
    rawDonor().gifts = lyingBucket();
    assert.equal(run("donor-gift-log", U, { donorId: d.id, amount: 40, campaign: c.id }).ok, false);
    assert.equal(board().counts.campaignRaised, 0);

    reset();
    const c2 = run("campaign-create", U, { name: "Camp2 TEST", goal: 100 }).result.campaign;
    S().campaigns.get(U.actor.userId)[0].donations = lyingBucket();
    assert.equal(run("donation-log", U, { campaignId: c2.id, amount: 25 }).ok, false);
    assert.equal(board().counts.campaignRaised, 0);

    reset();
    const d3 = donor();
    rawDonor().comms = lyingBucket();
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    await run("comm-send", U, { donorId: d3.id, kind: "appeal" });
    await run("comm-send", U, { donorId: d3.id, kind: "appeal" });
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "no unlogged mail through a lying bucket");
  });

  it("import into a no-op proxy bucket refuses whole: no false added, no partial filing", () => {
    const noopBucket = () => new Proxy([], {
      get(t, p, r) { if (p === "push") return () => 1; return Reflect.get(t, p, r); },
    });
    reset(); board();
    S().donors.set(U.actor.userId, noopBucket());
    const payload = { kind: "concord-givingtree", version: 1, donors: [{ name: "Imp TEST" }], campaigns: [{ name: "Camp TEST" }] };
    const r = run("givingtree-import", U, { content: JSON.stringify(payload) });
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(board().counts.campaigns, 0, "later section not filed");
    assert.equal(board().counts.donors, 0);

    reset(); board();
    S().grants.set(U.actor.userId, noopBucket());
    const payload2 = { kind: "concord-givingtree", version: 1, donors: [{ name: "Imp TEST" }], grants: [{ name: "Gr TEST" }] };
    const r2 = run("givingtree-import", U, { content: JSON.stringify(payload2) });
    assert.equal(r2.ok, false, JSON.stringify(r2));
    assert.equal(board().counts.donors, 0, "earlier donor not filed alone");
    assert.equal(board().counts.grants, 0);
  });

  it("proxy set no-op donor-update refuses; the stored name is unchanged", () => {
    reset();
    const d = donor();
    S().donors.set(U.actor.userId, [new Proxy(rawDonor(), { set: () => true })]);
    assert.equal(run("donor-update", U, { id: d.id, name: "Renamed TEST" }).ok, false);
  });

  it("comms bucket swapped or reservation deleted during delivery: log re-filed sending, retry no duplicate", async () => {
    for (const mutate of [
      () => { rawDonor().comms = []; },
      () => { rawDonor().comms.splice(0); },
    ]) {
      reset();
      const d = donor();
      let mail = 0;
      _setNonprofitMailerForTest(async () => { mail += 1; if (mail === 1) mutate(); return { ok: true }; });
      const r = await run("comm-send", U, { donorId: d.id, kind: "appeal" });
      const retry = await run("comm-send", U, { donorId: d.id, kind: "appeal" });
      _setNonprofitMailerForTest(null);
      assert.equal(mail, 1, "retry does not duplicate");
      assert.equal(board().counts.commsSent + board().counts.commsSending, 1, "sent mail is logged");
      assert.equal(r.result.status, "sending", "disturbed reserve is honestly unconfirmed");
      assert.equal(retry.result.status, "sending");
    }
  });

  it("thank-you comms bucket swapped during delivery: log re-filed, retry no duplicate", async () => {
    reset();
    const d = donor();
    run("donor-gift-log", U, { donorId: d.id, amount: 10 });
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; if (mail === 1) rawDonor().comms = []; return { ok: true }; });
    await run("thankyou-run", U);
    await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1);
    assert.equal(board().counts.commsSent + board().counts.commsSending, 1);
  });

  it("calendar receipts bucket swapped during dispatch: receipt re-filed, retry dedupes", async () => {
    reset();
    const g = run("givingtree-grant-create", U, { name: "Gr TEST", reportDue: "2027-01-01" }).result.grant;
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls += 1;
      if (calls === 1) S().givingCalendarReceipts.set(U.actor.userId, []);
      return { ok: true };
    }]]);
    const r = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    const retry = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    delete globalThis.__concordLensActions;
    assert.equal(calls, 1);
    assert.equal(r.result.confirmed, true);
    assert.equal(retry.result.deduped, true);
  });

  it("calendar pending deleted and bucket frozen, then repaired: outcome registry still blocks re-dispatch", async () => {
    reset();
    const g = run("givingtree-grant-create", U, { name: "Gr TEST", reportDue: "2027-01-01" }).result.grant;
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls += 1;
      if (calls === 1) { const rec = S().givingCalendarReceipts.get(U.actor.userId); rec.splice(0); Object.freeze(rec); }
      return { ok: true };
    }]]);
    const r = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    S().givingCalendarReceipts.set(U.actor.userId, []);
    const retry = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    delete globalThis.__concordLensActions;
    assert.equal(calls, 1, "known-confirmed outcome is consulted whether or not the pending key survived");
    assert.equal(r.result.confirmed, true);
    assert.equal(retry.result.confirmed, true);
    assert.equal(retry.result.deduped, true);
  });

  it("imported sending thank-you keeps gift coverage through id regeneration: no resend", async () => {
    reset();
    const d = donor();
    run("donor-gift-log", U, { donorId: d.id, amount: 10 });
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      Object.freeze(rawDonor().comms[0]);
      Object.freeze(rawDonor().gifts[0]);
      return { ok: true };
    });
    await run("thankyou-run", U);
    const content = run("givingtree-export", U).result.content;
    assert.equal(run("givingtree-import", V, { content }).ok, true);
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    await run("thankyou-run", V);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1, "imported sending coverage blocks the resend");
    assert.equal(board(V).counts.commsSending, 1);
  });
});

describe("Giving Tree AUDIT-26 pass4 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure4-tree-a" } };
  const V = { actor: { userId: "cure4-tree-b" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const rawDonor = (ctx = U) => S().donors.get(ctx.actor.userId)[0];
  const board = (ctx = U) => run("givingtree-board", ctx).result;
  const donor = (name = "Dana TEST") =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  const sparse = (keep, target) => { const a = []; a.length = 3; a[1] = keep; a[2] = target; return a; };

  it("sparse buckets: delete removes the target row only, never the keep row", () => {
    const cases = [
      ["campaigns", () => run("campaign-create", U, { name: "Keep TEST", goal: 1 }).result.campaign,
        () => run("campaign-create", U, { name: "Tgt TEST", goal: 1 }).result.campaign,
        "campaign-delete", (b) => b.campaigns],
      ["donors", () => donor("Keep TEST"), () => donor("Tgt TEST"),
        "donor-delete", (b) => b.donors],
      ["volunteers", () => run("volunteer-signup", U, { name: "Keep TEST" }).result.volunteer,
        () => run("volunteer-signup", U, { name: "Tgt TEST" }).result.volunteer,
        "volunteer-delete", (b) => b.volunteers],
      ["events", () => run("event-create", U, { name: "Keep TEST" }).result.event,
        () => run("event-create", U, { name: "Tgt TEST" }).result.event,
        "event-delete", (b) => b.events],
      ["grants", () => run("givingtree-grant-create", U, { name: "Keep TEST" }).result.grant,
        () => run("givingtree-grant-create", U, { name: "Tgt TEST" }).result.grant,
        "givingtree-grant-delete", (b) => b.grants],
    ];
    for (const [key, makeKeep, makeTgt, action, rows] of cases) {
      reset();
      makeKeep();
      const tgt = makeTgt();
      const raw = S()[key].get(U.actor.userId);
      S()[key].set(U.actor.userId, sparse(raw[0], raw[1]));
      const r = run(action, U, { id: tgt.id });
      const names = rows(board()).map((x) => x.name);
      assert.equal(r.ok, true, `${key} sparse delete: ${JSON.stringify(r)}`);
      assert.deepEqual(names, ["Keep TEST"], `${key}: target gone, keep intact`);
    }
  });

  it("sparse receipts: failed dispatch clears only its pending key, retry confirms once", async () => {
    reset(); board();
    const g = run("givingtree-grant-create", U, { name: "G TEST", reportDue: "2027-03-01" }).result.grant;
    const receipts = []; receipts.length = 2; receipts[1] = "grant:other:2027-01-01T14:00:00.000Z";
    if (!(S().givingCalendarReceipts instanceof Map)) S().givingCalendarReceipts = new Map();
    S().givingCalendarReceipts.set(U.actor.userId, receipts);
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create",
      async () => { calls += 1; return { ok: calls > 1 }; }]]);
    const r1 = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    const r2 = await run("givingtree-calendar", U, { kind: "grant", id: g.id });
    delete globalThis.__concordLensActions;
    const cur = S().givingCalendarReceipts.get(U.actor.userId).filter(Boolean);
    assert.equal(r1.result.confirmed, false);
    assert.equal(r2.result.confirmed, true);
    assert.equal(calls, 2);
    assert.ok(cur.includes("grant:other:2027-01-01T14:00:00.000Z"), "other receipt kept");
  });

  it("comm donor row swapped during delivery: log lands on current row, retry no duplicate", async () => {
    reset();
    const d = donor();
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      if (mail === 1) {
        const clone = JSON.parse(JSON.stringify(rawDonor())); clone.comms = [];
        S().donors.get(U.actor.userId)[0] = clone;
      }
      return { ok: true };
    });
    await run("comm-send", U, { donorId: d.id, kind: "appeal" });
    await run("comm-send", U, { donorId: d.id, kind: "appeal" });
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1, "retry does not duplicate");
    assert.equal(board().counts.commsSent + board().counts.commsSending, 1,
      "log is on the current donor row");
  });

  it("comm donors bucket swapped during delivery: retry does not duplicate", async () => {
    reset();
    const d = donor();
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      if (mail === 1) {
        const clone = JSON.parse(JSON.stringify(rawDonor())); clone.comms = [];
        S().donors.set(U.actor.userId, [clone]);
      }
      return { ok: true };
    });
    await run("comm-send", U, { donorId: d.id, kind: "appeal" });
    await run("comm-send", U, { donorId: d.id, kind: "appeal" });
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1);
    assert.equal(board().counts.commsSent + board().counts.commsSending, 1);
  });

  it("thank-you donor row swapped during delivery: coverage lands on current row, no resend", async () => {
    reset();
    const d = donor();
    run("donor-gift-log", U, { donorId: d.id, amount: 25 });
    let mail = 0;
    _setNonprofitMailerForTest(async () => {
      mail += 1;
      if (mail === 1) {
        const clone = JSON.parse(JSON.stringify(rawDonor())); clone.comms = [];
        clone.gifts[0].ackSent = false;
        S().donors.get(U.actor.userId)[0] = clone;
      }
      return { ok: true };
    });
    await run("thankyou-run", U);
    await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 1, "retry does not duplicate");
    assert.equal(board().counts.commsSent + board().counts.commsSending, 1,
      "coverage log is on the current donor row");
  });

  it("switching email accessor refuses before mail; board never shows a per-read address", async () => {
    reset();
    const d = donor();
    let reads = 0;
    Object.defineProperty(rawDonor(), "email", {
      get: () => (++reads <= 2 ? "dana@example.com" : "other@example.com"), configurable: true,
    });
    const tos = [];
    _setNonprofitMailerForTest(async (p) => { tos.push(p.to); return { ok: true }; });
    const shown = board().donors[0].email;
    const r = await run("comm-send", U, { donorId: d.id, kind: "appeal" });
    _setNonprofitMailerForTest(null);
    assert.equal(shown, "", "accessor email projects as absent, not a switching claim");
    assert.equal(r.ok, false, "refused before mail");
    assert.equal(tos.length, 0, "no mail to an address the record never showed");
  });

  it("accessor giftIds on a sending thank-you blocks the sweep, named, no resend", async () => {
    reset();
    const d = donor();
    run("donor-gift-log", U, { donorId: d.id, amount: 25 });
    const giftId = rawDonor().gifts[0].id;
    const comm = { id: "cmm_x", kind: "thank_you", channel: "email", subject: "Thank you, Dana",
      body: "x", status: "sending", reason: "delivery_unconfirmed", auto: true,
      sentAt: null, attemptedAt: null };
    Object.defineProperty(comm, "giftIds", { get: () => [giftId], configurable: true });
    rawDonor().comms = [comm];
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    const sweep = await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "unprovable coverage never resends");
    assert.equal(sweep.result.sent, 0);
    assert.ok(sweep.result.pending + sweep.result.notSent >= 1, "blocked donor is named");
  });

  it("proxy lying-filter giftIds snapshot intrinsically: export/import and sweep keep coverage", async () => {
    reset();
    const d = donor();
    run("donor-gift-log", U, { donorId: d.id, amount: 25 });
    const giftId = rawDonor().gifts[0].id;
    const giftIds = new Proxy([giftId], {
      get(t, p, r) { if (p === "filter") return () => []; return Reflect.get(t, p, r); },
    });
    rawDonor().comms = [{ id: "cmm_x", kind: "thank_you", channel: "email",
      subject: "Thank you, Dana", body: "x", status: "sending",
      reason: "delivery_unconfirmed", auto: true, sentAt: null, attemptedAt: null, giftIds }];
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    await run("thankyou-run", U);
    assert.equal(mail, 0, "proxy giftIds still cover in place");
    const exp = run("givingtree-export", U).result.content;
    assert.ok(JSON.parse(exp).donors[0].comms[0].giftIds.includes(giftId),
      "export carries the coverage ids, not the lying filter's []");
    assert.equal(run("givingtree-import", V, { content: exp }).ok, true);
    await run("thankyou-run", V);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "imported coverage blocks the resend");
  });

  it("501-gift sending coverage imports and exports whole, no truncation, no resend", async () => {
    reset(); donor();
    const gifts = [];
    for (let i = 0; i < 501; i++) {
      gifts.push({ id: `gft_src_${i}`, amount: 1, at: null,
        fund: "General", campaign: "", method: "other", receiptIssued: false,
        receiptIssuedAt: null, ackSent: false });
    }
    const payload = { kind: "concord-givingtree", version: 1,
      donors: [{ id: "dnr_src", name: "Dana TEST", email: "dana@example.com", gifts,
        pledges: [], comms: [{ id: "cmm_src", kind: "thank_you", subject: "Thank you, Dana",
          body: "x", status: "sending", reason: "delivery_unconfirmed", auto: true,
          giftIds: gifts.map((g) => g.id) }] }],
      campaigns: [], pages: [], volunteers: [], events: [], grants: [] };
    const imp = run("givingtree-import", U, { content: JSON.stringify(payload) });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    const exp = JSON.parse(run("givingtree-export", U).result.content);
    const big = exp.donors.find((x) => x.gifts.length === 501);
    assert.equal(big.comms[0].giftIds.length, 501, "coverage carried whole on export");
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    await run("thankyou-run", U);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "the 501st gift is covered too");
  });

  it("deduped re-import repairs lost giftIds coverage on the stored twin, no resend", async () => {
    reset();
    const d = donor();
    run("donor-gift-log", U, { donorId: d.id, amount: 25 });
    const giftId = rawDonor().gifts[0].id;
    rawDonor().comms = [{ id: "cmm_x", kind: "thank_you", channel: "email",
      subject: "Thank you, Dana", body: "x", status: "sending",
      reason: "delivery_unconfirmed", auto: true, sentAt: null, attemptedAt: null,
      giftIds: [giftId] }];
    const exp = run("givingtree-export", U).result.content;
    assert.equal(run("givingtree-import", V, { content: exp }).ok, true);
    // Legacy twin: coverage ids (and auto) lost in the stored record.
    const twin = S().donors.get(V.actor.userId)[0];
    twin.comms[0].giftIds = [];
    delete twin.comms[0].auto;
    const re = run("givingtree-import", V, { content: exp });
    assert.equal(re.ok, true, JSON.stringify(re));
    assert.equal(re.result.added.donors, 0, "still deduped, nothing duplicated");
    const repaired = S().donors.get(V.actor.userId)[0].comms[0];
    assert.equal(repaired.giftIds.length, 1, "coverage repaired onto the stored twin");
    assert.equal(repaired.auto, true, "auto repaired with the coverage");
    let mail = 0;
    _setNonprofitMailerForTest(async () => { mail += 1; return { ok: true }; });
    await run("thankyou-run", V);
    _setNonprofitMailerForTest(null);
    assert.equal(mail, 0, "repaired coverage blocks the resend");
  });
});

describe("Giving Tree AUDIT-26 pass5 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure5-tree-a" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const board = () => run("givingtree-board", U).result;
  const donor = (name) =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  // Legacy/corrupt state: two stored donor rows sharing one id.
  const duplicatePair = () => {
    const one = donor("One TEST");
    donor("Two TEST");
    const raw = S().donors.get(U.actor.userId);
    raw[1].id = raw[0].id;
    return { one, raw };
  };

  it("dense duplicate-id donor-delete removes exactly one row, honestly", () => {
    reset();
    const { one } = duplicatePair();
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(board().donors.map((d) => d.name), ["Two TEST"],
      "first twin gone, surviving twin intact");
  });

  it("sparse duplicate-id donor-delete removes exactly one row, honestly", () => {
    reset();
    const { one, raw } = duplicatePair();
    const sp = []; sp.length = 3; sp[1] = raw[0]; sp[2] = raw[1];
    S().donors.set(U.actor.userId, sp);
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(board().donors.map((d) => d.name), ["Two TEST"],
      "sparse twin survives, no false nothing-changed refusal");
  });

  it("duplicate-id donor-delete cascade leaves no orphan campaign credit", () => {
    reset();
    const one = donor("One TEST");
    donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const raw = S().donors.get(U.actor.userId);
    raw[1].id = raw[0].id;
    assert.equal(board().counts.campaignRaised, 25);
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(board().donors.map((d) => d.name), ["Two TEST"]);
    assert.equal(board().counts.campaignRaised, 0, "credit cascaded with the delete");
    assert.equal(board().counts.campaignDonations, 0, "no orphan credit row");
    // The surviving twin is still deletable by the same id.
    const r2 = run("donor-delete", U, { id: one.id });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(board().donors.length, 0);
  });

  it("non-spliceable donor bucket refuses before mutation: donor and credit intact", () => {
    reset();
    const one = donor("One TEST");
    donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const raw = S().donors.get(U.actor.userId);
    // A splice shifting over this index would partially corrupt the
    // bucket ([Two, Two]) under a nothing-changed refusal.
    Object.defineProperty(raw, "1", {
      value: raw[1], writable: false, configurable: false, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, false, "refused, not partially spliced");
    assert.deepEqual(board().donors.map((d) => d.name), ["One TEST", "Two TEST"],
      "both donors intact under the refusal");
    assert.equal(board().counts.campaignRaised, 25, "cascade rolled back / never applied");
  });
});

describe("Giving Tree AUDIT-26 pass6 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure6-tree-a" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const board = () => run("givingtree-board", U).result;
  const donor = (name) =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  // Duplicate-id twins + a $25 campaign credit whose donorId is
  // replaced by the given accessor (AUDIT-26 pass6).
  const accessorCreditPair = (makeAccessor) => {
    const one = donor("One TEST");
    donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const raw = S().donors.get(U.actor.userId);
    raw[1].id = raw[0].id;
    const credit = S().campaigns.get(U.actor.userId)[0].donations[0];
    Object.defineProperty(credit, "donorId", {
      ...makeAccessor(one), configurable: true, enumerable: true,
    });
    return { one };
  };
  const assertRefusedIntact = (one) => {
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, false,
      "accessor donorId refuses, never deletes leaving a counted orphan");
    assert.deepEqual(board().donors.map((d) => d.name), ["One TEST", "Two TEST"],
      "both donors intact under the refusal");
    assert.equal(board().counts.campaignRaised, 25, "credit intact, nothing changed");
  };

  it("throwing accessor donorId credit refuses donor-delete before mutation", () => {
    reset();
    const { one } = accessorCreditPair(() => ({
      get: () => { throw new Error("boom TEST"); },
    }));
    assertRefusedIntact(one);
  });

  it("accessor donorId returning another id refuses donor-delete before mutation", () => {
    reset();
    const { one } = accessorCreditPair(() => ({ get: () => "someone-else TEST" }));
    assertRefusedIntact(one);
  });

  it("accessor donorId returning the target id still refuses before mutation", () => {
    reset();
    const { one } = accessorCreditPair((target) => ({ get: () => target.id }));
    assertRefusedIntact(one);
  });
});

describe("Giving Tree AUDIT-26 pass7 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure7-tree-a" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const board = () => run("givingtree-board", U).result;
  const donor = (name) =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  const names = () => board().donors.map((d) => d.name);
  // Import remaps source donor ids onto page and team credits too
  // (AUDIT-26 pass7): the cascade plan must cover every basis.
  const importWith = (extra) => run("givingtree-import", U, {
    content: JSON.stringify({
      kind: "concord-givingtree", version: 1,
      donors: [{ id: "src-one TEST", name: "One TEST", email: "dana@example.com",
        gifts: [], comms: [], pledges: [] }],
      campaigns: [], pages: [], volunteers: [], events: [], grants: [], ...extra,
    }),
  });

  it("imported page donorId credit cascades with donor-delete, no orphan", () => {
    reset();
    const imp = importWith({
      pages: [{ title: "Page TEST", slug: "page7-test", goal: 100,
        donations: [{ amount: 25, donor: "One TEST", donorId: "src-one TEST" }] }],
    });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    const one = board().donors[0];
    assert.equal(board().counts.pageRaised, 25);
    assert.equal(board().pages[0].donations[0].donorId, one.id);
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(names(), []);
    assert.equal(board().counts.pageRaised, 0, "page credit cascaded, not orphaned");
    assert.equal(S().donationPages.get(U.actor.userId)[0].raised, 0,
      "stored page raised reconciled");
  });

  it("imported team donorId credit cascades with donor-delete, no orphan", () => {
    reset();
    const imp = importWith({
      events: [{ name: "Gala TEST", goal: 100, teams: [{ captain: "Cap TEST",
        teamName: "Team TEST",
        donations: [{ amount: 25, donor: "One TEST", donorId: "src-one TEST" }] }] }],
    });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    const one = board().donors[0];
    assert.equal(board().counts.eventRaised, 25);
    assert.equal(board().events[0].teams[0].donations[0].donorId, one.id);
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(names(), []);
    assert.equal(board().counts.eventRaised, 0, "team credit cascaded, not orphaned");
    assert.equal(S().events.get(U.actor.userId)[0].teams[0].raised, 0,
      "stored team raised reconciled");
  });

  it("accessor donorId page credit refuses donor-delete before mutation", () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const p = run("donation-page-create", U, { title: "Page TEST", slug: "page7a-test" }).result.page;
    run("donation-page-update", U, { id: p.id, published: true });
    run("donation-page-give", U, { pageId: p.id, amount: 25, donor: "One TEST" });
    const credit = S().donationPages.get(U.actor.userId)[0].donations[0];
    Object.defineProperty(credit, "donorId", {
      get: () => one.id, configurable: true, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, false,
      "accessor page donorId refuses, never deletes leaving a counted orphan");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.equal(board().counts.pageRaised, 25, "page credit intact, nothing changed");
  });

  it("accessor donorId team credit refuses donor-delete before mutation", () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const e = run("event-create", U, { name: "Gala TEST" }).result.event;
    const t = run("p2p-team-create", U, { eventId: e.id, captain: "Cap TEST" }).result.team;
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 25, donor: "One TEST" });
    const credit = S().events.get(U.actor.userId)[0].teams[0].donations[0];
    Object.defineProperty(credit, "donorId", {
      get: () => one.id, configurable: true, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, false,
      "accessor team donorId refuses, never deletes leaving a counted orphan");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.equal(board().counts.eventRaised, 25, "team credit intact, nothing changed");
  });

  it("data donorId on campaign+page+team cascades every basis together", () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const p = run("donation-page-create", U, { title: "Page TEST", slug: "page7b-test" }).result.page;
    run("donation-page-update", U, { id: p.id, published: true });
    run("donation-page-give", U, { pageId: p.id, amount: 10, donor: "One TEST" });
    run("donation-page-give", U, { pageId: p.id, amount: 3, donor: "Anon TEST" });
    S().donationPages.get(U.actor.userId)[0].donations[0].donorId = one.id;
    const e = run("event-create", U, { name: "Gala TEST" }).result.event;
    const t = run("p2p-team-create", U, { eventId: e.id, captain: "Cap TEST" }).result.team;
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 7, donor: "One TEST" });
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 2, donor: "Anon TEST" });
    S().events.get(U.actor.userId)[0].teams[0].donations[0].donorId = one.id;
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(names(), ["Two TEST"]);
    assert.equal(board().counts.campaignRaised, 0, "campaign basis cascaded");
    assert.equal(board().counts.pageRaised, 3, "page basis: target gone, anonymous kept");
    assert.equal(board().counts.eventRaised, 2, "event basis: target gone, anonymous kept");
    assert.equal(S().donationPages.get(U.actor.userId)[0].raised, 3,
      "stored page raised reconciled to kept credits");
    assert.equal(S().events.get(U.actor.userId)[0].teams[0].raised, 2,
      "stored team raised reconciled to kept credits");
  });

  it("accessor team credit refuses the whole plan: campaign+page intact", () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const p = run("donation-page-create", U, { title: "Page TEST", slug: "page7c-test" }).result.page;
    run("donation-page-update", U, { id: p.id, published: true });
    run("donation-page-give", U, { pageId: p.id, amount: 10, donor: "One TEST" });
    S().donationPages.get(U.actor.userId)[0].donations[0].donorId = one.id;
    const e = run("event-create", U, { name: "Gala TEST" }).result.event;
    const t = run("p2p-team-create", U, { eventId: e.id, captain: "Cap TEST" }).result.team;
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 7, donor: "One TEST" });
    const credit = S().events.get(U.actor.userId)[0].teams[0].donations[0];
    Object.defineProperty(credit, "donorId", {
      get: () => "someone-else TEST", configurable: true, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    assert.equal(r.ok, false, "whole plan refuses before any basis is touched");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.equal(board().counts.campaignRaised, 25, "campaign credit not cascaded");
    assert.equal(board().counts.pageRaised, 10, "page credit not cascaded");
    assert.equal(board().counts.eventRaised, 7, "team credit intact");
    assert.equal(S().donationPages.get(U.actor.userId)[0].raised, 10,
      "stored page raised untouched");
  });
});

describe("Giving Tree AUDIT-26 pass8 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure8-tree-a" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const board = () => run("givingtree-board", U).result;
  const donor = (name) =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  const names = () => board().donors.map((d) => d.name);
  const totals = () => {
    const b = board().counts;
    return [b.campaignRaised, b.pageRaised, b.eventRaised];
  };
  // Campaign $25 + page $10 + team $7 credits, all naming One
  // (AUDIT-26 pass8): a non-plain top-level section bucket snapshots
  // as absent in the cascade plan, and a non-plain credit row with
  // data target donorId is kept — both delete ok=true and an
  // in-place shape repair reveals a counted orphan.
  const setupAll = () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const p = run("donation-page-create", U, { title: "Page TEST", slug: "page8-test" }).result.page;
    run("donation-page-update", U, { id: p.id, published: true });
    run("donation-page-give", U, { pageId: p.id, amount: 10, donor: "One TEST" });
    S().donationPages.get(U.actor.userId)[0].donations[0].donorId = one.id;
    const e = run("event-create", U, { name: "Gala TEST" }).result.event;
    const t = run("p2p-team-create", U, { eventId: e.id, captain: "Cap TEST" }).result.team;
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 7, donor: "One TEST" });
    S().events.get(U.actor.userId)[0].teams[0].donations[0].donorId = one.id;
    assert.deepEqual(totals(), [25, 10, 7]);
    return { one };
  };
  const assertRefusedIntactAfterRepair = (one, repair) => {
    const r = run("donor-delete", U, { id: one.id });
    repair();
    assert.equal(r.ok, false,
      "non-plain top bucket refuses before cascade, never deletes hiding a basis");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after shape repair, nothing cascaded");
  };

  it("subclass pages top bucket refuses donor-delete before cascade", () => {
    const { one } = setupAll();
    class Bucket extends Array {}
    const pages = Bucket.from(S().donationPages.get(U.actor.userId));
    S().donationPages.set(U.actor.userId, pages);
    assertRefusedIntactAfterRepair(one,
      () => Object.setPrototypeOf(pages, Array.prototype));
  });

  it("accessor-index events top bucket refuses donor-delete before cascade", () => {
    const { one } = setupAll();
    const event = S().events.get(U.actor.userId)[0];
    const sp = [event];
    Object.defineProperty(sp, "0", {
      get: () => event, configurable: true, enumerable: true,
    });
    S().events.set(U.actor.userId, sp);
    assertRefusedIntactAfterRepair(one, () => Object.defineProperty(sp, "0", {
      value: event, writable: true, configurable: true, enumerable: true,
    }));
  });

  it("subclass campaigns top bucket refuses donor-delete before cascade", () => {
    const { one } = setupAll();
    class Bucket extends Array {}
    const campaigns = Bucket.from(S().campaigns.get(U.actor.userId));
    S().campaigns.set(U.actor.userId, campaigns);
    assertRefusedIntactAfterRepair(one,
      () => Object.setPrototypeOf(campaigns, Array.prototype));
  });

  it("proxy pages top bucket refuses donor-delete before cascade", () => {
    const { one } = setupAll();
    const pages = S().donationPages.get(U.actor.userId);
    S().donationPages.set(U.actor.userId, new Proxy(pages, {}));
    assertRefusedIntactAfterRepair(one,
      () => S().donationPages.set(U.actor.userId, pages));
  });

  it("class page credit data target donorId cascades, no orphan after repair", () => {
    const { one } = setupAll();
    class Credit {}
    const credit = new Credit();
    credit.id = "don_cls8 TEST"; credit.amount = 10;
    credit.donor = "One TEST"; credit.donorId = one.id;
    S().donationPages.get(U.actor.userId)[0].donations[0] = credit;
    const r = run("donor-delete", U, { id: one.id });
    Object.setPrototypeOf(credit, Object.prototype);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(names(), ["Two TEST"]);
    assert.deepEqual(totals(), [0, 0, 0],
      "non-plain page credit cascaded, repair reveals no orphan");
    assert.equal(S().donationPages.get(U.actor.userId)[0].raised, 0,
      "stored page raised reconciled");
  });

  it("Date team credit data target donorId cascades, no orphan after repair", () => {
    const { one } = setupAll();
    const credit = new Date();
    credit.id = "don_date8 TEST"; credit.amount = 7;
    credit.donor = "One TEST"; credit.donorId = one.id;
    S().events.get(U.actor.userId)[0].teams[0].donations[0] = credit;
    const r = run("donor-delete", U, { id: one.id });
    Object.setPrototypeOf(credit, Object.prototype);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(names(), ["Two TEST"]);
    assert.deepEqual(totals(), [0, 0, 0],
      "non-plain team credit cascaded, repair reveals no orphan");
    assert.equal(S().events.get(U.actor.userId)[0].teams[0].raised, 0,
      "stored team raised reconciled");
  });
});

describe("Giving Tree AUDIT-26 pass9 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure9-tree-a" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const board = () => run("givingtree-board", U).result;
  const donor = (name) =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  const names = () => board().donors.map((d) => d.name);
  const totals = () => {
    const b = board().counts;
    return [b.campaignRaised, b.pageRaised, b.eventRaised];
  };
  // Campaign $25 + page $10 + team $7 credits, all naming One
  // (AUDIT-26 pass9): the campaigns SECTION itself was normalised
  // by getNonprofitState before donor-delete's top-bucket proof,
  // so a present non-Map section was wiped and the donor deleted
  // ok=true hiding the campaign basis; an accessor section's
  // getter ran before any refusal.
  const setupAll = () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const p = run("donation-page-create", U, { title: "Page TEST", slug: "page9-test" }).result.page;
    run("donation-page-update", U, { id: p.id, published: true });
    run("donation-page-give", U, { pageId: p.id, amount: 10, donor: "One TEST" });
    S().donationPages.get(U.actor.userId)[0].donations[0].donorId = one.id;
    const e = run("event-create", U, { name: "Gala TEST" }).result.event;
    const t = run("p2p-team-create", U, { eventId: e.id, captain: "Cap TEST" }).result.team;
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 7, donor: "One TEST" });
    S().events.get(U.actor.userId)[0].teams[0].donations[0].donorId = one.id;
    assert.deepEqual(totals(), [25, 10, 7]);
    return { one };
  };

  it("plain-object campaigns section refuses donor-delete intact, not wiped", () => {
    const { one } = setupAll();
    const real = S().campaigns;
    const section = { [U.actor.userId]: real.get(U.actor.userId) };
    S().campaigns = section;
    const r = run("donor-delete", U, { id: one.id });
    const sectionAfter = S().campaigns;
    S().campaigns = real;
    assert.equal(r.ok, false,
      "present non-Map campaigns section refuses before cascade");
    assert.equal(sectionAfter, section,
      "stored section is the same object after refusal, never normalised away");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after section repair, nothing cascaded");
  });

  it("array campaigns section refuses donor-delete intact, not wiped", () => {
    const { one } = setupAll();
    const real = S().campaigns;
    const section = [real.get(U.actor.userId)];
    S().campaigns = section;
    const r = run("donor-delete", U, { id: one.id });
    const sectionAfter = S().campaigns;
    S().campaigns = real;
    assert.equal(r.ok, false,
      "present non-Map campaigns section refuses before cascade");
    assert.equal(sectionAfter, section,
      "stored section is the same object after refusal, never normalised away");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after section repair, nothing cascaded");
  });

  it("accessor campaigns section refuses donor-delete, getter uncalled", () => {
    const { one } = setupAll();
    const real = S().campaigns;
    let calls = 0;
    Object.defineProperty(S(), "campaigns", {
      get: () => { calls += 1; return real; },
      configurable: true, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    const callsAtRefusal = calls;
    Object.defineProperty(S(), "campaigns", {
      value: real, writable: true, configurable: true, enumerable: true,
    });
    assert.equal(r.ok, false,
      "accessor campaigns section refuses before cascade");
    assert.equal(callsAtRefusal, 0,
      "section getter never runs before the raw-section proof refuses");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after section repair, nothing cascaded");
  });
});

describe("Giving Tree AUDIT-26 pass10 cure", () => {
  const reset = () => {
    globalThis._concordSTATE = { dtus: new Map() };
    _setNonprofitMailerForTest(null);
    delete globalThis.__concordLensActions;
  };
  const U = { actor: { userId: "cure10-tree-a" } };
  const S = () => globalThis._concordSTATE.nonprofitLens;
  const board = () => run("givingtree-board", U).result;
  const donor = (name) =>
    run("donor-create", U, { name, email: "dana@example.com" }).result.donor;
  const names = () => board().donors.map((d) => d.name);
  const totals = () => {
    const b = board().counts;
    return [b.campaignRaised, b.pageRaised, b.eventRaised];
  };
  // Campaign $25 + page $10 + team $7 credits, all naming One
  // (AUDIT-26 pass10): donor-delete normalised the DONORS
  // section/entry (donorsOf/npMap/npList) before any raw-section
  // proof, so a present non-Map donors section or non-array
  // donors entry was wiped under a donor-not-found refusal, an
  // accessor donors getter ran before the campaigns proof (a
  // stateful getter swapped the campaigns basis away and the
  // donor deleted ok=true leaving a counted orphan), and
  // subclass/inherited/proxy donors sections were read through
  // instead of refusing intact with getter/traps uncalled.
  const setupAll = () => {
    reset();
    const one = donor("One TEST"); donor("Two TEST");
    const c = run("campaign-create", U, { name: "Camp TEST", goal: 100 }).result.campaign;
    run("donor-gift-log", U, { donorId: one.id, amount: 25, campaign: c.id });
    const p = run("donation-page-create", U, { title: "Page TEST", slug: "page10-test" }).result.page;
    run("donation-page-update", U, { id: p.id, published: true });
    run("donation-page-give", U, { pageId: p.id, amount: 10, donor: "One TEST" });
    S().donationPages.get(U.actor.userId)[0].donations[0].donorId = one.id;
    const e = run("event-create", U, { name: "Gala TEST" }).result.event;
    const t = run("p2p-team-create", U, { eventId: e.id, captain: "Cap TEST" }).result.team;
    run("p2p-donate", U, { eventId: e.id, teamId: t.id, amount: 7, donor: "One TEST" });
    S().events.get(U.actor.userId)[0].teams[0].donations[0].donorId = one.id;
    assert.deepEqual(totals(), [25, 10, 7]);
    return { one };
  };

  it("plain-object donors section refuses donor-delete intact, not wiped", () => {
    const { one } = setupAll();
    const real = S().donors;
    const section = { [U.actor.userId]: real.get(U.actor.userId) };
    S().donors = section;
    const r = run("donor-delete", U, { id: one.id });
    const sectionAfter = S().donors;
    S().donors = real;
    assert.equal(r.ok, false,
      "present non-Map donors section refuses before any normalisation");
    assert.equal(sectionAfter, section,
      "stored section is the same object after refusal, never normalised away");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after section repair, nothing cascaded");
  });

  it("accessor donors section refuses donor-delete, getter uncalled", () => {
    const { one } = setupAll();
    const real = S().donors;
    let calls = 0;
    Object.defineProperty(S(), "donors", {
      get: () => { calls += 1; return real; },
      configurable: true, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    const callsAtRefusal = calls;
    Object.defineProperty(S(), "donors", {
      value: real, writable: true, configurable: true, enumerable: true,
    });
    assert.equal(r.ok, false,
      "accessor donors section refuses before any normalisation");
    assert.equal(callsAtRefusal, 0,
      "section getter never runs before the raw-section proof refuses");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after section repair, nothing cascaded");
  });

  it("non-array donors top entry refuses donor-delete intact, not wiped", () => {
    const { one } = setupAll();
    const real = S().donors;
    const rows = real.get(U.actor.userId);
    const bad = { rows };
    real.set(U.actor.userId, bad);
    const r = run("donor-delete", U, { id: one.id });
    const entryAfter = real.get(U.actor.userId);
    real.set(U.actor.userId, rows);
    assert.equal(r.ok, false,
      "non-array donors top entry refuses before any normalisation");
    assert.equal(entryAfter, bad,
      "stored entry is the same object after refusal, never normalised away");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after entry repair, nothing cascaded");
  });

  it("stateful donors getter cannot hide the campaigns basis under success", () => {
    const { one } = setupAll();
    const realC = S().campaigns;
    const realD = S().donors;
    const hiding = { [U.actor.userId]: realC.get(U.actor.userId) };
    S().campaigns = hiding;
    let calls = 0;
    Object.defineProperty(S(), "donors", {
      get: () => { calls += 1; S().campaigns = new Map(); return realD; },
      configurable: true, enumerable: true,
    });
    const r = run("donor-delete", U, { id: one.id });
    const callsAtRefusal = calls;
    const campaignsAfter = S().campaigns;
    Object.defineProperty(S(), "donors", {
      value: realD, writable: true, configurable: true, enumerable: true,
    });
    S().campaigns = realC;
    assert.equal(r.ok, false,
      "accessor donors section refuses before the campaigns proof");
    assert.equal(callsAtRefusal, 0,
      "stateful getter never runs, so it cannot swap the campaigns basis");
    assert.equal(campaignsAfter, hiding,
      "campaigns section untouched by the refusal");
    assert.deepEqual(names(), ["One TEST", "Two TEST"], "both donors intact");
    assert.deepEqual(totals(), [25, 10, 7],
      "every basis intact after repair, no orphan credit");
  });
});
