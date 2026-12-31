// Nonprofit — The Giving Tree honesty pins: leaves/counts derive from
// recorded donations on stated bases (campaign vs donor vs page vs
// event totals never silently summed), primary donor segments sum to
// the donor total, retention has no rate without a prior-year basis,
// grants carry report-due state, receipts make no tax claim, pledge
// processor charges refused, export/import dedupe with contact-data
// warning, Calendar dedupe, anon empty + isolation.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerNonprofitActions from "../domains/nonprofit.js";

const handlers = new Map();
function registerLensAction(domain, action, fn) { handlers.set(`${domain}.${action}`, fn); }
registerNonprofitActions(registerLensAction);
const run = (action, ctx, params) => handlers.get(`nonprofit.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "tree-a" } };
const B = { actor: { userId: "tree-b" } };
const ANON = { actor: {} };
let campaignId, donorId, pageId, grantId, volunteerId, shiftId;

describe("Giving Tree board honesty", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map() };
    const campaign = run("campaign-create", A, {
      name: "Community Food Pantry TEST", goal: 1000, deadline: "2027-03-14",
    }).result.campaign;
    campaignId = campaign.id;
    run("donation-log", A, { campaignId, amount: 250, donor: "Ana TEST" });
    run("donation-log", A, { campaignId, amount: 50 }); // anonymous
    const donor = run("donor-create", A, {
      name: "Ana TEST", email: "ana-test@example.com", type: "Individual",
    }).result.donor;
    donorId = donor.id;
    // Donor gift linked to the same campaign: donor basis and campaign
    // basis both include it; the board must not sum the bases.
    run("donor-gift-log", A, {
      donorId, amount: 100, campaign: campaignId, method: "check",
      date: new Date().toISOString().slice(0, 10),
    });
    run("donor-create", A, { name: "Prospect TEST" });
    const page = run("donation-page-create", A, {
      title: "Help our shelves TEST", goal: 500, suggestedAmounts: [10, 25, 50],
    }).result.page;
    pageId = page.id;
    const vol = run("volunteer-signup", A, {
      name: "Sam TEST", skills: ["sorting"], availability: "Saturday",
    }).result.volunteer;
    volunteerId = vol.id;
    const shift = run("shift-schedule", A, {
      volunteerId, role: "Food pantry sorting", date: "2027-01-09",
      startTime: "09:00", endTime: "12:00", hours: 3,
    }).result.shift;
    shiftId = shift.id;
    run("shift-log-hours", A, { volunteerId, shiftId, hours: 3 });
  });

  it("board counts reconcile on stated bases; segments sum; retention basis honest", () => {
    const b = run("givingtree-board", A).result;
    assert.equal(b.viewer.signedIn, true);
    assert.equal(b.counts.campaigns, 1);
    assert.equal(b.counts.campaignRaised, 400, "250 + 50 anonymous + 100 donor-linked");
    assert.equal(b.counts.campaignDonations, 3);
    assert.equal(b.counts.anonymousCampaignGifts, 1);
    assert.equal(b.counts.donors, 2);
    assert.equal(b.counts.donorGiftTotal, 100, "donor basis separate from campaign basis");
    assert.equal(b.counts.donorGifts, 1);
    const segSum = Object.values(b.counts.primarySegments).reduce((n, x) => n + x, 0);
    assert.equal(segSum, b.counts.donors, "primary segments are mutually exclusive");
    assert.equal(b.counts.primarySegments.firstTime, 1);
    assert.equal(b.counts.primarySegments.prospect, 1);
    assert.equal(b.retention.rate, null, "no prior-year donors -> no invented 0% rate");
    assert.equal(b.retention.priorTotal, 0);
    assert.equal(b.counts.receiptsReady + b.counts.receiptsIssued, b.counts.donorGifts);
    assert.equal(b.counts.thankyouPending + b.counts.thankyouAcknowledged, b.counts.donorGifts);
    assert.equal(b.counts.volunteers, 1);
    assert.equal(b.counts.volunteerHours, 3);
    assert.equal(b.counts.pagesDraft, 1);
    assert.equal(b.counts.pagesPublished, 0);
    assert.match(b.basisNote, /may overlap|never summed/i);
    const other = run("givingtree-board", B).result;
    assert.equal(other.counts.campaigns, 0, "isolation");
    const anon = run("givingtree-board", ANON).result;
    assert.equal(anon.viewer.signedIn, false);
    assert.equal(anon.campaigns.length, 0);
    assert.equal(anon.donors.length, 0);
  });

  it("grant records carry report-due state and deliverable progress", () => {
    const grant = run("givingtree-grant-create", A, {
      name: "General operating TEST", funder: "Marigold Foundation TEST",
      amount: 5000, status: "reporting", reportDue: "2020-01-01",
      deliverables: [
        { label: "Q1 report TEST", status: "completed" },
        { label: "Final report TEST", status: "pending" },
      ],
      metrics: [{ name: "Meals TEST", target: 1000, actual: 750 }],
    });
    assert.equal(grant.ok, true, JSON.stringify(grant));
    grantId = grant.result.grant.id;
    const b = run("givingtree-board", A).result;
    const g = b.grants.find((x) => x.id === grantId);
    assert.equal(g.dueState, "overdue");
    assert.ok(g.daysRemaining < 0);
    assert.equal(g.deliverableProgress, 50);
    assert.equal(b.counts.grantsOverdue, 1);
    const upd = run("givingtree-grant-update", A, {
      id: grantId, status: "closed", reportDue: "2027-03-15",
    });
    assert.equal(upd.ok, true, JSON.stringify(upd));
    const b2 = run("givingtree-board", A).result;
    assert.equal(b2.counts.grantsOverdue, 0);
    assert.equal(run("givingtree-grant-create", A, { name: "" }).ok, false);
  });

  it("money stays off: unpublished page refuses, processor pledge refused, receipt no tax claim", async () => {
    const unpublished = run("donation-page-give", A, { pageId, amount: 25, donor: "Ana TEST" });
    assert.equal(unpublished.ok, false);
    assert.match(unpublished.error, /not published/);
    run("donation-page-update", A, { id: pageId, published: true });
    const recorded = run("donation-page-give", A, { pageId, amount: 25, donor: "Ana TEST" });
    assert.equal(recorded.ok, true, JSON.stringify(recorded));
    const pub = run("donation-page-public", ANON, { slug: recorded.result.page?.slug || "help-our-shelves-test" });
    if (pub.ok) {
      assert.equal(pub.result.acceptsOnlinePayments, false);
      assert.equal(JSON.stringify(pub.result).includes("Ana TEST"), false, "public page carries no donor identity");
    }
    const pledge = run("pledge-create", A, { donorId, amount: 20, frequency: "monthly" }).result.pledge;
    const card = run("pledge-charge", A, { donorId, pledgeId: pledge.id, method: "card" });
    assert.equal(card.ok, false);
    assert.match(card.error, /not taken here|already received/);
    const offline = run("pledge-charge", A, { donorId, pledgeId: pledge.id, method: "check" });
    assert.equal(offline.ok, true, JSON.stringify(offline));
    assert.equal(offline.result.recordedManually, true);
    const donor = run("donor-list", A).result.donors.find((d) => d.id === donorId);
    const receipt = run("receipt-generate", A, { donorId, giftId: donor.gifts[0].id }).result.receipt;
    assert.match(receipt.statement, /no representation about.*tax/i);
    assert.doesNotMatch(receipt.statement, /tax-deductible/i);
  });

  it("export/import dedupes with contact warning; calendar dedupes; anon refused", async () => {
    const ex = run("givingtree-export", A).result;
    const payload = JSON.parse(ex.content);
    assert.equal(payload.kind, "concord-givingtree");
    assert.match(payload.provenance, /contact|private/i);
    const first = run("givingtree-import", B, { content: ex.content }).result;
    assert.ok(first.added.campaigns >= 1 && first.added.donors >= 1 && first.added.grants >= 1, JSON.stringify(first));
    const second = run("givingtree-import", B, { content: ex.content }).result;
    assert.equal(second.deduped, true);
    assert.equal(run("givingtree-import", B, { content: "{\"kind\":\"nope\"}" }).ok, false);
    assert.equal(run("givingtree-export", ANON).ok, false);

    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create",
      async (_ctx, artifact, params) => {
        calls++;
        assert.equal(artifact.data.title, params.title, "real dispatch shape");
        return { ok: true, result: { event: { id: "ev1" } } };
      },
    ]]);
    const c1 = await run("givingtree-calendar", A, { kind: "grant", id: grantId });
    const c2 = await run("givingtree-calendar", A, { kind: "grant", id: grantId });
    assert.equal(c1.result.confirmed, true, JSON.stringify(c1));
    assert.equal(c2.result.deduped, true);
    assert.equal(calls, 1);
    assert.equal((await run("givingtree-calendar", A, { kind: "grant", id: "nope" })).ok, false);
    const v1 = await run("givingtree-calendar", A, { kind: "shift", id: shiftId });
    assert.equal(v1.result.confirmed, true, JSON.stringify(v1));
    assert.equal(calls, 2);
  });
});
