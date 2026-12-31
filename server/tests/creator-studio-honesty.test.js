// Creator Studio honesty pins (v2 approved look 2026-12-22 17:41 ET).
// Record only: sales are records per currency, On Concord vs received
// elsewhere halves apart, never summed across currencies, no payout
// claim. Profile draft != published until publish confirmed. Feedback
// categories reconcile; reply recorded not sent. Audience entered /
// imported, nothing pulled live. Media kit numbers source+date.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCreatorActions from "../domains/creator.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, ctx, params = {}) => {
  const fn = ACTIONS.get(`creator.${name}`);
  assert.ok(fn, `creator.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
};
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

before(() => { registerCreatorActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

describe("creator studio honesty", () => {
  it("sales records: per-currency totals, halves apart, legacy unstated never merged", () => {
    call("studio-settings", ctxA, { currency: "USD" });
    call("studio-revenue-add", ctxA, { amount: 214, sourceKind: "concord", source: "merch", note: "Golden Hour Loops" });
    call("studio-revenue-add", ctxA, { amount: 96, sourceKind: "elsewhere", source: "tips", note: "Night Garden" });
    call("studio-revenue-add", ctxA, { amount: 50, currency: "EUR", sourceKind: "elsewhere", source: "sponsorship" });
    call("revenue-add", ctxA, { amount: 10, source: "other" }); // legacy, no currency
    const board = call("studio-board", ctxA, {}).result;
    const usd = board.sales.byCurrency.find((c) => c.currency === "USD");
    assert.equal(usd.concord, 214);
    assert.equal(usd.elsewhere, 96);
    assert.equal(usd.total, 310);
    assert.equal(board.sales.byCurrency.find((c) => c.currency === "EUR").total, 50);
    assert.equal(board.sales.byCurrency.find((c) => c.currency === "").total, 10);
    assert.equal(board.sales.grandTotal, undefined);
    assert.match(board.sales.note, /Payments are not open yet/);
    assert.equal(call("studio-revenue-add", ctxA, { amount: -5, sourceKind: "concord" }).ok, false);
    assert.equal(call("studio-revenue-add", ctxA, { amount: 5, sourceKind: "bank" }).ok, false);
    assert.equal(call("studio-board", ctxB, {}).result.sales.entries.length, 0);
  });

  it("profile draft is not published until publish confirmed; dirty after edit", () => {
    call("studio-profile-save", ctxA, { displayName: "Mara Ellis", bio: "Loops and prints", links: ["https://example.com/mara"] });
    let board = call("studio-board", ctxA, {}).result;
    assert.equal(board.profile.published, null);
    assert.equal(board.profile.dirty, true);
    const pub = call("studio-profile-publish", ctxA, {});
    assert.equal(pub.result.profile.published.displayName, "Mara Ellis");
    assert.ok(pub.result.profile.publishedAt);
    board = call("studio-board", ctxA, {}).result;
    assert.equal(board.profile.dirty, false);
    call("studio-profile-save", ctxA, { displayName: "Mara Ellis", bio: "New bio", links: [] });
    board = call("studio-board", ctxA, {}).result;
    assert.equal(board.profile.dirty, true);
    assert.equal(board.profile.published.bio, "Loops and prints");
    assert.equal(call("studio-profile-save", ctxA, { displayName: "X", links: ["javascript:alert(1)"] }).ok, false);
  });

  it("feedback categories reconcile, reply recorded not sent, exact +N basis", () => {
    const c1 = call("comment-add", ctxA, { author: "Maya R.", body: "Instant save" }).result.comment;
    call("studio-comment-category", ctxA, { id: c1.id, category: "praise" });
    const c2 = call("comment-add", ctxA, { author: "Jonas K.", body: "Breakdown please?" }).result.comment;
    call("studio-comment-category", ctxA, { id: c2.id, category: "request" });
    call("comment-add", ctxA, { author: "Sam", body: "When is the next drop?" });
    const board = call("studio-board", ctxA, {}).result;
    assert.equal(board.feedback.total, 3);
    assert.equal(board.feedback.byCategory.praise, 1);
    assert.equal(board.feedback.byCategory.request, 1);
    assert.equal(board.feedback.byCategory.other, 1);
    assert.equal(board.feedback.open, 3);
    const reply = call("studio-comment-reply", ctxA, { id: c1.id, reply: "Thank you!" });
    assert.equal(reply.result.comment.status, "replied");
    assert.match(reply.result.note, /recorded.*not sent/i);
    assert.equal(call("studio-comment-category", ctxA, { id: c1.id, category: "spam" }).ok, false);
  });

  it("audience entered snapshots: latest per platform, growth from first, nothing live", () => {
    const p = call("platform-add", ctxA, { name: "Instagram", handle: "@mara" }).result.platform;
    call("audience-log", ctxA, { platformId: p.id, followers: 3000, date: "2026-11-01" });
    call("audience-log", ctxA, { platformId: p.id, followers: 3410, date: "2026-12-01" });
    const board = call("studio-board", ctxA, {}).result;
    assert.equal(board.audience.outsideTotal, 3410);
    assert.equal(board.audience.platforms[0].growth, 410);
    assert.equal(board.audience.platforms[0].latestDate, "2026-12-01");
    assert.match(board.audience.note, /Nothing here is pulled live/);
  });

  it("media kit numbers carry source+date; export provenance; import dedupe/rejections", () => {
    call("content-add", ctxA, { title: "Golden Hour Loops", format: "other", stage: "published" });
    call("content-add", ctxA, { title: "Draft story", format: "article", stage: "idea" });
    const kit = call("studio-media-kit", ctxA, {}).result;
    assert.ok(kit.lines.every((l) => l.source && l.asOf));
    assert.match(kit.text, /Published creations: 1/);
    assert.match(kit.text, /Payments are not open yet|record/i);
    const exp = call("studio-export", ctxA, {}).result;
    const payload = JSON.parse(exp.content);
    assert.match(payload.provenance, /^Provenance: Creator \(Creator Studio\)/);
    const imp = call("studio-import", ctxA, { content: [
      { title: "Golden Hour Loops", format: "other" },
      { title: "New poster", format: "other", stage: "scheduled", scheduledDate: "2026-12-28" },
      { format: "video" },
    ] });
    assert.equal(imp.result.imported, 1);
    assert.equal(imp.result.deduped, 1);
    assert.equal(imp.result.rejected.length, 1);
    const board = call("studio-board", ctxA, {}).result;
    const poster = board.creations.find((c) => c.title === "New poster");
    assert.equal(poster.views, 0);
  });

  it("calendar scheduled post confirmed + deduped; impossible date refuses", async () => {
    const item = call("content-add", ctxA, { title: "Lisbon Light — Set", format: "post", stage: "scheduled", scheduledDate: "2026-12-28" }).result.item;
    assert.equal((await call("studio-calendar", ctxA, { contentId: item.id, date: "2026-02-30" })).ok, false);
    let created = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "ev1" } } }; }],
    ]);
    const r = await call("studio-calendar", ctxA, { contentId: item.id, date: "2026-12-28" });
    assert.equal(r.result.confirmed, true);
    const again = await call("studio-calendar", ctxA, { contentId: item.id, date: "2026-12-28" });
    assert.equal(again.result.confirmed, false);
    assert.equal(again.result.deduped, false);
    assert.match(again.result.note, /could not verify/i);
    assert.equal(created, 1);
  });
});

describe("creator standing checks (checkpoint10)", () => {
  it("strict/atomic: non-string/over-long/boolean refused, nothing changes", () => {
    assert.equal(call("content-add", ctxA, { title: { x: 1 } }).ok, false);
    assert.equal(call("content-add", ctxA, { title: "x".repeat(201) }).ok, false);
    const item = call("content-add", ctxA, { title: "Golden Hour Loops" }).result.item;
    assert.equal(call("content-update", ctxA, { id: item.id, title: "New", notes: { x: 1 } }).ok, false);
    assert.equal(call("studio-board", ctxA, {}).result.creations[0].title, "Golden Hour Loops");
    assert.equal(call("studio-settings", ctxA, { currency: { x: 1 } }).ok, false);
    assert.equal(call("studio-revenue-add", ctxA, { amount: true, sourceKind: "concord" }).ok, false);
    assert.equal(call("studio-revenue-add", ctxA, { amount: "", sourceKind: "concord" }).ok, false);
    assert.equal(call("studio-revenue-add", ctxA, { amount: 5, sourceKind: "concord", note: "x".repeat(201) }).ok, false);
    assert.equal(call("studio-profile-save", ctxA, { displayName: { x: 1 } }).ok, false);
    assert.equal(call("studio-profile-save", ctxA, { displayName: "Mara", bio: "x".repeat(501) }).ok, false);
    assert.equal(call("studio-profile-save", ctxA, { displayName: "Mara", links: [{ x: 1 }] }).ok, false);
    const board = call("studio-board", ctxA, {}).result;
    assert.equal(board.sales.entries.length, 0);
    assert.equal(board.profile.draft, null);
    assert.equal(board.settings.currency, "");
  });
  it("audience snapshot strict + identical deduped; import reconciles", () => {
    const plat = call("platform-add", ctxA, { name: "VideoSite" }).result.platform;
    assert.equal(call("audience-log", ctxA, { platformId: plat.id, followers: true, date: "2026-12-01" }).ok, false);
    const s1 = call("audience-log", ctxA, { platformId: plat.id, followers: 3000, date: "2026-12-01" });
    const s2 = call("audience-log", ctxA, { platformId: plat.id, followers: 3000, date: "2026-12-01" });
    assert.equal(s2.result.deduped, true);
    assert.equal(s2.result.snapshot.id, s1.result.snapshot.id);
    const rows = [{ title: { x: 1 } }, { title: "Good one" }, "nope", { title: "x".repeat(201) }];
    const r = call("studio-import", ctxA, { content: rows });
    assert.equal(r.result.imported + r.result.deduped + r.result.rejected.length, rows.length);
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.rejected.length, 3);
  });
  it("calendar stale receipt heals exactly one; generic export own rows once", async () => {
    const item = call("content-add", ctxA, { title: "Scheduled post" }).result.item;
    let events = []; let seq = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const r1 = await call("studio-calendar", ctxA, { contentId: item.id, date: "2027-01-15" });
    assert.equal(r1.result.confirmed, true); assert.equal(events.length, 1);
    events = [];
    const r2 = await call("studio-calendar", ctxA, { contentId: item.id, date: "2027-01-15" });
    assert.equal(r2.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("creator"), true);
    const exp = await collectLensExport({ domain: "creator", ctx: ctxA, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "creator-creation").length, 1);
  });
});

describe("creator audit 7-10 pass2", () => {
  it("media kit published only: draft name/bio never leak when nothing published", () => {
    call("studio-profile-save", ctxA, { displayName: "Draft Secret Name", bio: "Draft secret bio", links: [] });
    const kit = call("studio-media-kit", ctxA, {}).result;
    assert.ok(!kit.text.includes("Draft Secret Name"));
    assert.ok(!kit.text.includes("Draft secret bio"));
    assert.match(kit.text, /no published profile/i);
    call("studio-profile-publish", ctxA, {});
    call("studio-profile-save", ctxA, { displayName: "New Draft Name", bio: "new draft bio", links: [] });
    const kit2 = call("studio-media-kit", ctxA, {}).result;
    assert.ok(kit2.text.includes("Draft Secret Name"));
    assert.ok(!kit2.text.includes("New Draft Name"));
  });
  it("legacy strict: tier/payout/content/revenue coercion refused, currency+date preserved", () => {
    assert.equal(call("membership-tier-add", ctxA, { name: { x: 1 }, priceMonthly: 5 }).ok, false);
    assert.equal(call("membership-tier-add", ctxA, { name: "Fan", priceMonthly: true }).ok, false);
    assert.equal(call("membership-tier-add", ctxA, { name: "Fan", priceMonthly: "0x5" }).ok, false);
    assert.equal(call("membership-tier-add", ctxA, { name: "Fan", priceMonthly: 5, perks: [{ x: 1 }] }).ok, false);
    assert.equal(call("payout-record", ctxA, { amount: true, method: "bank" }).ok, false);
    assert.equal(call("payout-record", ctxA, { amount: 10, reference: { x: 1 } }).ok, false);
    assert.equal(call("payout-record", ctxA, { amount: 10, method: "carrier-pigeon" }).ok, false);
    assert.equal(call("payout-record", ctxA, { amount: 10, status: "paid-ish" }).ok, false);
    assert.equal(call("content-add", ctxA, { title: "T", scheduledDate: { x: 1 } }).ok, false);
    assert.equal(call("content-add", ctxA, { title: "T", scheduledDate: "2026-02-30" }).ok, false);
    assert.equal(call("content-add", ctxA, { title: "T", stage: "bogus" }).ok, false);
    assert.equal(call("content-add", ctxA, { title: "T", format: "bogus" }).ok, false);
    const rev = call("revenue-add", ctxA, { amount: 42, currency: "eur", source: "merch", date: "2026-12-01" });
    assert.equal(rev.ok, true);
    assert.equal(rev.result.entry.currency, "EUR");
    assert.equal(rev.result.entry.date, "2026-12-01");
    assert.equal(call("revenue-add", ctxA, { amount: 5, currency: "EUR", date: "2026-02-30" }).ok, false);
    assert.equal(call("revenue-add", ctxA, { amount: 5, currency: "EURO" }).ok, false);
    assert.equal(call("revenue-add", ctxA, { amount: 5, source: "bogus" }).ok, false);
    const board = call("studio-board", ctxA, {}).result;
    assert.equal(board.sales.byCurrency.find((c) => c.currency === "EUR").total, 42);
    assert.equal(board.tiers.length, 0);
    assert.equal(board.payouts.length, 0);
    assert.equal(board.creations.length, 0);
  });
  it("import nested strict + buckets imported/deduped/rejected named, never silently ignored", () => {
    const r = call("studio-import", ctxA, {
      content: [
        { title: "Obj platform", platform: { x: 1 } },
        { title: "Long notes", notes: "x".repeat(1500) },
        { title: "Bad date", scheduledDate: "2026-02-30" },
        { title: "Good one", format: "post", stage: "idea", platform: "Blog", notes: "ok" },
      ],
      platforms: [{ name: "Blog", handle: "@mara" }, { name: { x: 1 } }],
      audience: [{ platformName: "Blog", followers: 1200, date: "2026-12-01" }, { platformName: "Blog", followers: true, date: "2026-12-02" }],
      revenue: [{ amount: 30, currency: "EUR", source: "merch", sourceKind: "elsewhere", date: "2026-12-01", note: "Print" },
                { amount: "0x10", date: "2026-12-01" }],
      comments: [{ author: "Maya", body: "Lovely", category: "praise" }, { author: { x: 1 }, body: "x" }],
      tiers: [{ name: "Fan", priceMonthly: 5, perks: ["prints"] }],
      subscriptions: [{ supporter: "sam@example.com", tierName: "Fan", status: "active" },
                      { supporter: "sam@example.com", tierName: "Fan", status: "active" }],
      profile: { draft: { displayName: "Imported Draft", bio: "hi", links: [], featuredContentIds: [] } },
      settings: { currency: "EUR" },
    });
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.rejected.length, 3);
    const b = r.result.buckets;
    assert.ok(b, "buckets report present");
    assert.equal(b.platforms.imported, 1); assert.equal(b.platforms.rejected.length, 1);
    assert.equal(b.audience.imported, 1); assert.equal(b.audience.rejected.length, 1);
    assert.equal(b.revenue.imported, 1); assert.equal(b.revenue.rejected.length, 1);
    assert.equal(b.comments.imported, 1); assert.equal(b.comments.rejected.length, 1);
    assert.equal(b.tiers.imported, 1);
    assert.equal(b.subscriptions.imported, 1); assert.equal(b.subscriptions.deduped, 1);
    const board = call("studio-board", ctxA, {}).result;
    assert.equal(board.audience.outsideTotal, 1200);
    assert.equal(board.sales.byCurrency.find((c) => c.currency === "EUR").total, 30);
    assert.equal(board.profile.draft.displayName, "Imported Draft");
    assert.equal(board.profile.published, null);
    assert.equal(board.settings.currency, "EUR");
    assert.ok(!JSON.stringify(board).includes("[object Object]"));
    // Re-import same buckets dedupes, no double counts
    const r2 = call("studio-import", ctxA, {
      content: [{ title: "Good one" }],
      revenue: [{ amount: 30, currency: "EUR", source: "merch", sourceKind: "elsewhere", date: "2026-12-01", note: "Print" }],
      subscriptions: [{ supporter: "sam@example.com", tierName: "Fan", status: "active" }],
    });
    assert.equal(r2.result.buckets.revenue.deduped, 1);
    assert.equal(r2.result.buckets.subscriptions.deduped, 1);
    assert.equal(call("studio-board", ctxA, {}).result.sales.byCurrency.find((c) => c.currency === "EUR").total, 30);
  });
  it("duplicate supporter rows count once in active/MRR; same-date snapshot replaces, growth across dates", () => {
    const tier = call("membership-tier-add", ctxA, { name: "Fan", priceMonthly: 5 }).result.tier;
    const s1 = call("subscription-add", ctxA, { tierId: tier.id, supporter: "sam@example.com" });
    const s2 = call("subscription-add", ctxA, { tierId: tier.id, supporter: "sam@example.com" });
    assert.equal(s2.result.deduped, true);
    assert.equal(s2.result.subscription.id, s1.result.subscription.id);
    // Legacy duplicate row already in state counts once too
    globalThis._concordSTATE.creatorLens.subscriptions.get("user_a").push(
      { id: "sub_dup", tierId: tier.id, tierName: "Fan", supporter: "sam@example.com", priceMonthly: 5, status: "active", startedAt: new Date().toISOString(), cancelledAt: null });
    const summary = call("membership-summary", ctxA, {}).result;
    assert.equal(summary.activeSubscribers, 1);
    assert.equal(summary.mrr, 5);
    assert.equal(call("membership-tier-list", ctxA, {}).result.tiers[0].activeSubscribers, 1);
    const plat = call("platform-add", ctxA, { name: "Blog" }).result.platform;
    call("audience-log", ctxA, { platformId: plat.id, followers: 1000, date: "2026-12-01" });
    const replaced = call("audience-log", ctxA, { platformId: plat.id, followers: 1100, date: "2026-12-01" });
    assert.equal(replaced.result.replaced, true);
    let board = call("studio-board", ctxA, {}).result;
    assert.equal(board.audience.platforms[0].snapshots, 1);
    assert.equal(board.audience.platforms[0].growth, 0);
    call("audience-log", ctxA, { platformId: plat.id, followers: 1250, date: "2026-12-15" });
    board = call("studio-board", ctxA, {}).result;
    assert.equal(board.audience.platforms[0].growth, 150);
    assert.equal(call("audience-log", ctxA, { platformId: plat.id, followers: 10, date: "2026-02-30" }).ok, false);
  });
  it("profile featured ghost + bare https refused; generic export tier priceMonthly carried", async () => {
    assert.equal(call("studio-profile-save", ctxA, { displayName: "Mara", featuredContentIds: ["con_ghost"] }).ok, false);
    assert.equal(call("studio-profile-save", ctxA, { displayName: "Mara", links: ["https://"] }).ok, false);
    const item = call("content-add", ctxA, { title: "Real one" }).result.item;
    assert.equal(call("studio-profile-save", ctxA, { displayName: "Mara", links: ["https://example.com/mara"], featuredContentIds: [item.id] }).ok, true);
    call("membership-tier-add", ctxA, { name: "Fan", priceMonthly: 7 });
    const { collectLensExport } = await import("../lib/lens-export.js");
    const exp = await collectLensExport({ domain: "creator", ctx: ctxA, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const row = (exp.artifacts || []).find((r) => r.type === "creator-supporters-summary");
    assert.equal(row.data.tiers[0].priceMonthly, 7);
  });
});

describe("creator own-export round trip (walk-found)", () => {
  it("imported profile links follow the same https rule as a saved profile", () => {
    const bad = call("studio-import", ctxA, {
      profile: { draft: { displayName: "Imported", links: ["javascript:alert(1)"] } },
    });
    assert.equal(bad.result.buckets.profile.imported, 0);
    assert.match(bad.result.buckets.profile.rejected[0], /full https URLs/);
    assert.equal(call("studio-board", ctxA, {}).result.profile.draft, null);
    const good = call("studio-import", ctxA, {
      profile: { draft: { displayName: "Imported", links: ["https://example.com/mara"] } },
    });
    assert.equal(good.result.buckets.profile.imported, 1);
    assert.deepEqual(call("studio-board", ctxA, {}).result.profile.draft.links, ["https://example.com/mara"]);
  });
  it("null optional fields are absent; audience platform id remaps to imported platform", () => {
    const r = call("studio-import", ctxA, {
      content: [{ title: "No Platform Sketch", format: "short", stage: "idea", platform: null, notes: null, scheduledDate: null }],
      platforms: [{ id: "plt_old", name: "Instagram", handle: "@mara" }],
      audience: [{ platformId: "plt_old", followers: 3410, date: "2026-12-01" }],
      tiers: [{ id: "tier_old", name: "Front Row", priceMonthly: 8, perks: ["demos"], description: null }],
      subscriptions: [{ tierId: "tier_old", tierName: "Front Row", supporter: "Rae", status: "active", cancelledAt: null }],
    });
    assert.equal(r.result.imported, 1, JSON.stringify(r));
    assert.equal(r.result.rejected.length, 0);
    assert.equal(r.result.buckets.audience.imported, 1, JSON.stringify(r.result.buckets));
    assert.equal(r.result.buckets.tiers.imported, 1);
    assert.equal(r.result.buckets.subscriptions.imported, 1);
  });
});
