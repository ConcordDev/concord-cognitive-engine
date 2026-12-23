import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerActions from "../domains/marketing.js";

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
    contentType: "post", channel: "content", ...over,
  }).result.campaign;
}

describe("campaign board — money off, one state, valid transitions", () => {
  it("create invents nothing and strips money fields", () => {
    const r = call("board-campaign-create", A, {
      name: "TEST A", goal: "Share the update", budget: 5000, spend: 100, price: 9,
    });
    assert.equal(r.ok, true);
    const c = r.result.campaign;
    assert.equal(c.stage, "draft");
    assert.equal(c.contentType, "");
    assert.equal(c.channel, "");
    assert.equal(c.audienceGroupId, null);
    assert.equal(c.effortPlannedHours, null);
    assert.equal("budget" in c, false);
    assert.equal("spend" in c, false);
    assert.match(r.result.note, /No ad spend/);
  });
  it("goal is required plain language, dark-pattern copy refused by name", () => {
    assert.equal(call("board-campaign-create", A, { name: "TEST no goal" }).ok, false);
    const dark = call("board-campaign-create", A, { name: "TEST sale", goal: "Hurry, only 3 left — act now" });
    assert.equal(dark.ok, false);
    assert.match(dark.error, /dark pattern/i);
  });
  it("lanes reconcile to board total; invalid jumps refused", async () => {
    const c1 = campaign(); campaign(A, { name: "TEST B" });
    call("board-content-save", A, { campaignId: c1.id, title: "TEST draft", body: "Plain words." });
    assert.equal((await call("board-stage-move", A, { id: c1.id, to: "scheduled", scheduleDate: day(2) })).ok, false);
    assert.equal((await call("board-stage-move", A, { id: c1.id, to: "in_review" })).ok, true);
    const board = call("board-list", A, {}).result;
    assert.equal(board.total, 2);
    assert.equal(board.lanes.reduce((s, l) => s + l.count, 0), 2);
    assert.equal(board.lanes.length, 5);
    assert.equal(board.nextStep.campaignId, c1.id);
    assert.match(board.nextStep.label, /waiting in review/);
    // status line agrees with lane
    const shown = board.campaigns.find((c) => c.id === c1.id);
    assert.equal(shown.stage, "in_review");
    assert.match(shown.statusLine, /In review/);
    assert.equal(call("board-list", B, {}).result.total, 0); // isolation
  });
  it("in_review needs content; generated draft needs human approval to approve", async () => {
    const c = campaign();
    assert.equal((await call("board-stage-move", A, { id: c.id, to: "in_review" })).ok, false);
    call("board-content-save", A, { campaignId: c.id, title: "TEST gen", body: "Draft words.", origin: "generated_draft" });
    assert.equal((await call("board-stage-move", A, { id: c.id, to: "in_review" })).ok, true);
    const blocked = await call("board-stage-move", A, { id: c.id, to: "approved" });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /human/i);
    call("board-content-save", A, { campaignId: c.id, title: "TEST gen", body: "Draft words, checked.", origin: "generated_draft", humanApproved: true });
    assert.equal((await call("board-stage-move", A, { id: c.id, to: "approved" })).ok, true);
  });
  it("approve for scheduling is a labelled schedule record without Calendar; confirmed only with event id", async () => {
    const c = campaign();
    call("board-content-save", A, { campaignId: c.id, title: "T", body: "Words." });
    await call("board-stage-move", A, { id: c.id, to: "in_review" });
    await call("board-stage-move", A, { id: c.id, to: "approved" });
    const r = await call("board-stage-move", A, { id: c.id, to: "scheduled", scheduleDate: day(3), scheduleTime: "10:00" });
    assert.equal(r.ok, true);
    assert.equal(r.result.campaign.stage, "scheduled");
    assert.equal(r.result.campaign.schedule.state, "record_only");
    assert.equal(r.result.campaign.schedule.sent, false);
    assert.equal(r.result.campaign.schedule.published, false);
    assert.match(r.result.campaign.schedule.label, /not sent, not published/);
    // with a real calendar handler confirming, state flips
    const c2 = campaign(A, { name: "TEST Cal" });
    call("board-content-save", A, { campaignId: c2.id, title: "T", body: "Words." });
    await call("board-stage-move", A, { id: c2.id, to: "in_review" });
    await call("board-stage-move", A, { id: c2.id, to: "approved" });
    const ctxCal = { ...A, lensActions: new Map([["calendar.events-create", async () => ({ ok: true, result: { event: { id: "evt_1" } } })]]) };
    const r2 = await call("board-stage-move", ctxCal, { id: c2.id, to: "scheduled", scheduleDate: day(4) });
    assert.equal(r2.result.campaign.schedule.state, "calendar_confirmed");
    assert.equal(r2.result.campaign.schedule.calendarEventId, "evt_1");
    assert.equal(r2.result.campaign.schedule.sent, false); // calendar event is not a send
  });
});

describe("campaign board — audience consent and opt-outs", () => {
  it("consent source and date required; purchased/scraped and sensitive targeting refused", () => {
    assert.equal(call("board-audience-create", A, { name: "X", optedInCount: 10 }).ok, false);
    assert.equal(call("board-audience-create", A, { name: "X", optedInCount: 10, consentSource: "Purchased list", consentDate: day(-1) }).ok, false);
    assert.equal(call("board-audience-create", A, { name: "X", optedInCount: 10, consentSource: "Scraped emails", consentDate: day(-1) }).ok, false);
    const sens = call("board-audience-create", A, { name: "By religion", optedInCount: 10, consentSource: "Signup form", consentDate: day(-1), criteria: "target by religion" });
    assert.equal(sens.ok, false);
    assert.match(sens.error, /sensitive/i);
  });
  it("opt-out honoured immediately in counts; groups overlap note, no unique-people sum", () => {
    const g = audience();
    audience(A, { name: "TEST customers", optedInCount: 80 });
    const r = call("board-audience-optout", A, { id: g.id, count: 5 });
    assert.equal(r.ok, true);
    assert.equal(r.result.group.optedInCount, 115);
    assert.equal(r.result.group.optOutCount, 5);
    const board = call("board-list", A, {}).result;
    assert.match(board.audienceNote, /may overlap/);
    assert.match(board.audienceNote, /no per-person targeting/i);
    assert.equal("totalReach" in board, false);
    assert.equal(call("board-audience-optout", B, { id: g.id, count: 1 }).ok, false); // isolation
  });
});

describe("campaign board — results only from recorded runs, with source and basis", () => {
  it("results refused before a run unless labelled prior campaign", async () => {
    const c = campaign();
    const early = call("board-results-record", A, { campaignId: c.id, date: day(-1), source: "analytics", views: 612, saves: 48 });
    assert.equal(early.ok, false);
    assert.match(early.error, /recorded live run|prior campaign/i);
    const prior = call("board-results-record", A, {
      campaignId: c.id, date: day(-20), source: "manual_import", views: 612, saves: 48,
      priorCampaignName: "TEST Winter proof",
    });
    assert.equal(prior.ok, true);
    assert.equal(prior.result.result.priorCampaignName, "TEST Winter proof");
    assert.equal(call("board-list", A, {}).result.campaigns[0].stage, "draft"); // prior results don't move stage
  });
  it("scheduled campaign records results, moves to run_recorded, rates carry denominators", async () => {
    const c = campaign();
    call("board-content-save", A, { campaignId: c.id, title: "T", body: "Words." });
    await call("board-stage-move", A, { id: c.id, to: "in_review" });
    await call("board-stage-move", A, { id: c.id, to: "approved" });
    await call("board-stage-move", A, { id: c.id, to: "scheduled", scheduleDate: day(1) });
    assert.equal(call("board-results-record", A, { campaignId: c.id, date: day(2), source: "analytics", views: 10 }).ok, false); // future
    assert.equal(call("board-results-record", A, { campaignId: c.id, date: day(0), views: 10 }).ok, false); // no source
    const r = call("board-results-record", A, { campaignId: c.id, date: day(0), source: "analytics", views: 200, saves: 10, clicks: 20, conversions: 4 });
    assert.equal(r.ok, true);
    assert.equal(r.result.campaign.stage, "run_recorded");
    assert.equal(r.result.result.sourceLabel, "Analytics");
    assert.equal(r.result.result.rates.saveRatePct, 5); // 10/200
    assert.match(r.result.result.rates.basis, /of 200 recorded views/);
    assert.ok(r.result.result.recordedAt);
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

describe("campaign board — effort, import, export", () => {
  it("effort is planned/recorded hours only, totals reconcile", () => {
    const c = campaign(A, { effortPlannedHours: 6 });
    assert.equal(call("board-effort-record", A, { campaignId: c.id, hours: 2.5, date: day(0), note: "Drafting" }).ok, true);
    assert.equal(call("board-effort-record", A, { campaignId: c.id, hours: -1 }).ok, false);
    const board = call("board-list", A, {}).result;
    assert.equal(board.effort.plannedHours, 6);
    assert.equal(board.effort.recordedHours, 2.5);
    assert.match(board.effort.label, /planned effort only/i);
  });
  it("import dedupes by source ref, rejects with reasons, strips money", () => {
    const r = call("board-import", A, { sourceName: "TEST sheet", rows: [
      { name: "TEST Imp 1", goal: "Share news", sourceRef: "r1", budget: 999 },
      { name: "TEST Imp dup", goal: "Share news", sourceRef: "r1" },
      { name: "TEST Imp bad" },
    ] });
    assert.equal(r.ok, true);
    assert.equal(r.result.added, 1);
    assert.equal(r.result.deduped, 1);
    assert.equal(r.result.rejected.length, 1);
    assert.match(r.result.rejected[0].reason, /goal/);
    const board = call("board-list", A, {}).result;
    assert.equal("budget" in board.campaigns[0], false);
    assert.equal(board.campaigns[0].provenance.sourceName, "TEST sheet");
  });
  it("export carries provenance and no money fields", () => {
    campaign(); audience();
    const r = call("board-export", A, {}).result;
    assert.match(r.csv, /TEST Spring proof/);
    assert.doesNotMatch(r.csv, /budget|spend/i);
    assert.equal(r.export.provenance.moneyOff, true);
    assert.equal(r.export.campaigns.length, 1);
    assert.equal(r.export.audienceGroups.length, 1);
  });
});
