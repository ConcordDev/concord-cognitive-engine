import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerActions from "../domains/marketing.js";
import { trackedLink } from "../lib/campaign-board.js";
import { askFirst } from "../lib/ask-first.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`marketing.${name}`);
  if (!fn) throw new Error(`marketing.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});
const A = { actor: { userId: "u" }, userId: "u" };
const B = { actor: { userId: "v" }, userId: "v" };
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

function audience(ctx = A, over = {}) {
  return call("board-audience-create", ctx, {
    name: "TEST subscribers", optedInCount: 120, consentSource: "Signup form on our site",
    consentDate: day(-30), ...over,
  }).result.group;
}
function campaign(ctx = A, over = {}) {
  return call("board-campaign-create", ctx, {
    name: "TEST Spring proof", goal: "Tell subscribers about the spring release",
    ...over,
  }).result.campaign;
}
const piece = (c, over = {}, ctx = A) => call("board-piece-save", ctx, { campaignId: c.id, channel: "instagram", title: "TEST post", body: "Plain words.", ...over });
async function toApproved(over = {}, pieceOver = {}) {
  const c = campaign(A, over);
  const { pieceId } = (await piece(c, pieceOver)).result;
  await call("board-stage-move", A, { id: c.id, to: "in_review" });
  assert.equal((await call("board-approve", A, { id: c.id })).ok, true);
  return { id: c.id, pieceId };
}
const read = (id, ctx = A) => call("board-list", ctx).result.campaigns.find((c) => c.id === id);
/** A stand-in Calendar that keeps what it was given. */
function withCalendar() {
  const events = new Map(); let n = 0;
  return { events, ctx: { ...A, lensActions: new Map([
    ["calendar.events-create", async (_c, _a, p) => { const id = `evt_${++n}`; events.set(id, p); return { ok: true, result: { event: { id } } }; }],
    ["calendar.events-delete", async (_c, _a, p) => ({ ok: events.delete(p.id) })],
  ]) } };
}

describe("campaign board: campaigns", () => {
  it("starts in draft, keeps no money, and belongs to one person", () => {
    const c = campaign(A, { budget: 5000, spend: 100, price: 9 });
    assert.equal(c.stage, "draft"); assert.deepEqual(c.pieces, []);
    for (const k of ["budget", "spend", "price"]) assert.equal(k in c, false);
    assert.equal(call("board-list", B).result.total, 0);
    assert.equal(call("board-campaign-delete", B, { id: c.id }).ok === true, false);
  });
  it("needs a name and a goal, and refuses words that rush people", () => {
    assert.match(call("board-campaign-create", A, { name: "x" }).error, /goal/);
    assert.match(call("board-campaign-create", A, { name: "Sale", goal: "Hurry, only 3 left" }).error, /rushes people/);
    assert.match(call("board-campaign-create", A, { name: "x", goal: "y", effortPlannedHours: "1e999" }).error, /hours/);
  });
  it("reads a campaign saved before pieces existed, without calling it out", () => {
    globalThis._concordSTATE.marketingLens = { campaigns: new Map([["u", [
      { id: "old", name: "Old", status: "active", boardGoal: "g", boardChannel: "email", boardContent: { title: "Hi", body: "Words" }, schedule: { date: day(3), time: "09:00" }, createdAt: "2026-01-01" },
    ]]]) };
    const c = read("old");
    assert.equal(c.stage, "scheduled"); assert.equal(c.pieces.length, 1);
    assert.equal(c.pieces[0].channel, "email"); assert.equal(c.pieces[0].approved, true); assert.equal(c.pieces[0].out, null);
  });
  it("exports what is on the board, and a cell cannot run as a formula", async () => {
    const c = campaign(A, { name: "=HYPERLINK(1)" }); await piece(c, { body: "Say \"hi\"" });
    const { csv } = call("board-export", A).result;
    assert.match(csv, /"'=HYPERLINK\(1\)"/); assert.match(csv, /"Say ""hi"""/); assert.doesNotMatch(csv, /budget|spend/i);
  });
  it("import adds rows once and says why a row was left out", () => {
    const rows = [{ name: "One", goal: "g" }, { name: "Two" }, { name: "One", goal: "g" }, null];
    const r = call("board-import", A, { sourceName: "sheet.csv", rows }).result;
    assert.equal(r.added, 1); assert.equal(r.deduped, 1); assert.equal(r.rejected.length, 2);
    assert.equal(call("board-import", A, { sourceName: "sheet.csv", rows }).result.added, 0);
  });
});

describe("campaign board: words, approval and going out", () => {
  it("only approving moves it on, and changed words must be read again", async () => {
    const c = campaign();
    assert.match((await call("board-stage-move", A, { id: c.id, to: "in_review" })).error, /piece/);
    const { pieceId } = (await piece(c)).result;
    assert.equal((await call("board-approve", A, { id: c.id })).ok, false);
    await call("board-stage-move", A, { id: c.id, to: "in_review" });
    assert.match((await call("board-stage-move", A, { id: c.id, to: "approved" })).error, /board-approve/);
    assert.equal((await call("board-approve", A, { id: c.id })).result.campaign.stage, "approved");
    assert.equal((await piece(c, { pieceId, date: day(2) })).result.readAgain, false, "a new date is not new words");
    const changed = await piece(c, { pieceId, body: "Other words." });
    assert.equal(changed.result.readAgain, true); assert.equal(changed.result.campaign.stage, "in_review");
    assert.equal(changed.result.campaign.pieces[0].approved, false);
  });
  it("an agent has to ask the person before approving", () => {
    assert.ok(askFirst("marketing", "board-approve"));
    assert.equal(askFirst("marketing", "board-piece-save"), null);
  });
  it("the approval card quotes the words", async () => {
    const c = campaign(); await piece(c);
    assert.match(call("record-line", A, { input: { id: c.id } }).result.text, /Instagram: TEST post\. Plain words\./);
    assert.equal(call("record-line", B, { input: { id: c.id } }).result.text, "");
  });
  it("checks channel, link, dates and time", async () => {
    const c = campaign();
    for (const [over, says] of [[{ channel: "__proto__" }, /channel/], [{ link: "javascript:alert(1)" }, /https/], [{ date: "2026-02-31" }, /real date/], [{ date: day(-5) }, /passed/], [{ time: "25:00" }, /time/], [{ title: "", body: "" }, /words/], [{ body: "Act now!" }, /rushes/]]) {
      assert.match((await piece(c, over)).error, says);
    }
  });
  it("puts the channel and campaign on a link and keeps the person's own tags", () => {
    assert.equal(trackedLink("https://a.test/x?id=1", "email", "Spring Fête!"), "https://a.test/x?id=1&utm_source=email&utm_medium=email&utm_campaign=spring-fete");
    assert.match(trackedLink("https://a.test/?utm_source=mine", "email", "S"), /utm_source=mine&/);
  });
  it("goes in Calendar once per piece, moves with the date, and leaves when taken back", async () => {
    const cal = withCalendar();
    const { id, pieceId } = await toApproved({}, { date: day(3), time: "14:30" });
    const s = (await call("board-stage-move", cal.ctx, { id, to: "scheduled" })).result.campaign;
    assert.equal(s.schedule.state, "calendar_confirmed"); assert.equal(s.schedule.sent, false); assert.equal(s.pieces[0].out, null);
    assert.equal([...cal.events.values()][0].start, `${day(3)}T14:30:00`);
    await call("board-piece-save", cal.ctx, { campaignId: id, pieceId, date: day(5) });
    assert.equal(cal.events.size, 1); assert.equal([...cal.events.values()][0].start, `${day(5)}T14:30:00`);
    await call("board-stage-move", cal.ctx, { id, to: "approved" });
    assert.equal(cal.events.size, 0);
  });
  it("without Calendar the plan is kept and says so; dates are required", async () => {
    const { id } = await toApproved();
    assert.match((await call("board-stage-move", A, { id, to: "scheduled" })).error, /date/);
    const r = await call("board-stage-move", A, { id, to: "scheduled", scheduleDate: day(2) });
    assert.equal(r.result.campaign.schedule.state, "record_only");
  });
  it("is out only when the person says so, and that can be taken back", async () => {
    const c = campaign(); const { pieceId } = (await piece(c)).result;
    assert.match(call("board-piece-out", A, { campaignId: c.id, pieceId }).error, /Approve/);
    const a = await toApproved();
    assert.match(call("board-piece-out", A, { campaignId: a.id, pieceId: a.pieceId, date: day(4) }).error, /not happened/);
    const r = call("board-piece-out", A, { campaignId: a.id, pieceId: a.pieceId, url: "https://social.test/p/1" });
    assert.equal(r.result.campaign.stage, "run_recorded");
    assert.match((await piece({ id: a.id }, { pieceId: a.pieceId })).error, /already went out/);
    assert.equal(call("board-piece-out", A, { campaignId: a.id, pieceId: a.pieceId, undo: true }).result.campaign.stage, "approved");
  });
  it("a draft from the AI is returned, not saved, and a rushing one is thrown away", async () => {
    const c = campaign();
    assert.match((await call("board-draft", A, { campaignId: c.id, channel: "email" })).error, /not running/);
    const llm = (text) => ({ ...A, llm: { chat: async () => ({ text }) } });
    assert.equal((await call("board-draft", llm("Come by on [day]."), { campaignId: c.id, channel: "email" })).result.words, "Come by on [day].");
    assert.match((await call("board-draft", llm("Hurry!"), { campaignId: c.id, channel: "email" })).error, /thrown away/);
    assert.equal(read(c.id).pieces.length, 0);
  });
});

describe("campaign board: audience", () => {
  it("needs consent, refuses bought lists and sensitive groups", () => {
    const make = (over) => call("board-audience-create", A, { name: "News", optedInCount: 5, consentSource: "Signup form", consentDate: day(-3), ...over });
    assert.match(make({ consentSource: "" }).error, /agreed/); assert.match(make({ consentDate: "2026-02-31" }).error, /date/);
    assert.match(make({ consentSource: "Purchased list" }).error, /Bought/); assert.match(make({ criteria: "by religion" }).error, /sensitive/);
    assert.match(make({ optedInCount: 2.5 }).error, /whole/); assert.equal(make({ optedInCount: 0 }).ok, true);
  });
  it("counts people leaving and joining, keeps the history, never goes below zero", () => {
    const g = audience();
    assert.match(call("board-audience-optout", A, { id: g.id, count: 500 }).error, /Only 120/);
    assert.match(call("board-audience-optout", A, { id: g.id, count: -4 }).error, /whole number/);
    assert.equal(call("board-audience-optout", A, { id: g.id, count: 20 }).result.group.optedInCount, 100);
    const r = call("board-audience-joined", A, { id: g.id, count: 5 }).result.group;
    assert.equal(r.optedInCount, 105); assert.equal(r.optOutCount, 20); assert.equal(r.history.at(-1).count, 105);
    assert.equal(call("board-audience-optout", B, { id: g.id }).ok, false);
  });
  it("deleting a group takes it off its campaigns", () => {
    const g = audience(); const c = campaign(A, { audienceGroupId: g.id });
    assert.equal(c.audienceCount, 120);
    call("board-audience-delete", A, { id: g.id });
    assert.equal(read(c.id).audienceGroupId, null);
  });
});

describe("campaign board: results and time", () => {
  it("results wait for the campaign to go out, unless they are from an earlier one", async () => {
    const c = campaign(); const row = { campaignId: c.id, date: day(-1), source: "analytics", views: 612, saves: 48 };
    assert.match(call("board-results-record", A, row).error, /goes out/);
    assert.equal(call("board-results-record", A, { ...row, priorCampaignName: "Winter" }).result.campaign.stage, "draft");
  });
  it("works out rates from the counts, and refuses counts that cannot be", async () => {
    const { id, pieceId } = await toApproved(); call("board-piece-out", A, { campaignId: id, pieceId });
    const rec = (over) => call("board-results-record", A, { campaignId: id, pieceId, date: day(0), source: "analytics", views: 200, saves: 10, clicks: 20, conversions: 4, ...over });
    assert.match(rec({ source: "__proto__" }).error, /source/); assert.match(rec({ date: day(3) }).error, /not happened/);
    assert.match(rec({ clicks: 300 }).error, /more clicks/); assert.match(rec({ views: -1 }).error, /whole numbers/);
    const r = rec().result;
    assert.deepEqual(r.result.rates, { saveRatePct: 5, clickRatePct: 10, conversionRatePct: 20 }); assert.equal(r.result.channel, "instagram");
    assert.equal(call("board-results-delete", A, { campaignId: id, entryId: r.result.id }).result.campaign.results.length, 0);
  });
  it("adds up time and lets an entry be removed", () => {
    const c = campaign(A, { effortPlannedHours: 6 });
    const e = call("board-effort-record", A, { campaignId: c.id, hours: 2.5, date: day(0) }).result.entry;
    call("board-effort-record", A, { campaignId: c.id, hours: 1, date: day(0) });
    for (const hours of [-1, 0, 25, "x"]) assert.equal(call("board-effort-record", A, { campaignId: c.id, hours }).ok, false);
    assert.deepEqual(call("board-list", A).result.hours, { planned: 6, used: 3.5 });
    call("board-effort-delete", A, { campaignId: c.id, entryId: e.id });
    assert.equal(call("board-list", A).result.hours.used, 1);
  });
  it("A/B verdict uses a real two-proportion test, not a visitor heuristic", () => {
    const fn = ACTIONS.get("marketing.abTestAnalysis");
    const o = fn(A, { data: { variants: [
      { name: "A", visitors: 100, conversions: 5 }, { name: "B", visitors: 120, conversions: 7 },
    ] } }, {}).result;
    assert.equal(o.statisticallySignificant, false);
    assert.equal(o.winner, null);
    assert.match(o.method, /two-proportion/);
    assert.match(o.recommendation, /not enough data/i);
    const t = call("abtest-create", A, { name: "TEST CTA" }).result.test;
    assert.equal(call("abtest-record", A, { id: t.id, variant: "a", visitors: 5, conversions: 9 }).ok, false);
    call("abtest-record", A, { id: t.id, variant: "a", visitors: 100, conversions: 5 });
    call("abtest-record", A, { id: t.id, variant: "b", visitors: 100, conversions: 9 });
    const view = call("abtest-list", A, {}).result.tests[0];
    assert.equal(view.verdict, "not_enough_data");
    assert.match(view.method, /two-proportion/);
    assert.ok(view.pValue > 0.05);
  });
  it("attribution is labelled a model, not causal fact", () => {
    const c = campaign();
    const lead = call("lead-add", A, { name: "TEST Lead", campaignId: c.id, value: 100 }).result.lead;
    call("lead-update-stage", A, { id: lead.id, stage: "won" });
    const attr = call("attribution-report", A, {}).result;
    assert.match(attr.model, /model/i);
    assert.match(attr.note, /not proof/i);
  });
});

