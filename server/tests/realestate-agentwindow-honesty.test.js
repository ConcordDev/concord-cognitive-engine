import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerActions from "../domains/realestate.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`realestate.${name}`);
  if (!fn) throw new Error(`realestate.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const A = { actor: { userId: "u" }, userId: "u" };
const B = { actor: { userId: "v" }, userId: "v" };
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe("agent window — recorded places, no prices surfaced", () => {
  it("place-record invents nothing: empty facts stay unrecorded, price stripped", () => {
    const r = call("place-record", A, { title: "TEST Maple", address: "1 TEST Way", area: "North", price: 500000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.place.beds, null);
    assert.equal(r.result.place.baths, null);
    assert.equal(r.result.place.kind, "");
    assert.equal("price" in r.result.place, false);
    assert.equal(r.result.place.sourceType, "recorded");
    assert.equal(r.result.place.viewingOpen, false);
  });
  it("window-list strips legacy price fields and reconciles area counts", () => {
    call("listings-add", A, { address: "legacy", price: 400000, city: "North", beds: 3 });
    call("place-record", A, { title: "TEST B", address: "2 TEST Way", area: "North", beds: 2 });
    call("place-record", A, { title: "TEST C", address: "3 TEST Way", area: "East", sourceType: "imported", sourceName: "TEST import", sourceDate: day(-40) });
    const w = call("window-list", A, {});
    assert.equal(w.ok, true);
    assert.equal(w.result.total, 3);
    assert.equal(w.result.byArea.reduce((s, x) => s + x.count, 0), 3);
    for (const p of w.result.places) {
      assert.equal("price" in p, false, JSON.stringify(p));
      assert.equal("priceHistory" in p, false);
      assert.equal("assessedValue" in p, false);
    }
    const imported = w.result.places.find((p) => p.title === "TEST C");
    assert.equal(imported.sourceLabel, "Imported listing");
    assert.equal(imported.stale, true); // source date 40d ago, threshold stated
    assert.equal(w.result.staleAfterDays, 30);
    assert.equal(call("window-list", B, {}).result.total, 0); // isolation
  });
  it("import dedupes by source ref and reports rejected rows with reasons", () => {
    const rows = [
      { title: "TEST Imp 1", address: "9 TEST Rd", area: "West", sourceRef: "ext-1", price: 123 },
      { title: "TEST Imp dup", address: "9 TEST Rd", area: "West", sourceRef: "ext-1" },
      { title: "TEST Imp bad", area: "West" },
    ];
    const r = call("places-import", A, { sourceName: "TEST feed", rows });
    assert.equal(r.ok, true);
    assert.equal(r.result.added, 1);
    assert.equal(r.result.deduped, 1);
    assert.equal(r.result.rejected.length, 1);
    assert.match(r.result.rejected[0].reason, /address/);
    const again = call("places-import", A, { sourceName: "TEST feed", rows });
    assert.equal(again.result.added, 0);
    assert.equal(again.result.deduped, 2);
  });
});

describe("agent window — viewings one recorded state", () => {
  it("request is not booked; confirm books via Calendar; cancel recorded", async () => {
    const p = call("place-record", A, { title: "TEST View", address: "4 TEST Way", area: "North", viewingOpen: true }).result.place;
    const req = call("viewing-request", A, { listingId: p.id, date: day(3), time: "11:00" });
    assert.equal(req.ok, true);
    assert.equal(req.result.viewing.status, "requested");
    assert.equal(req.result.viewing.calendarEventId, null);
    // duplicate active request for same place/date/time refused
    assert.equal(call("viewing-request", A, { listingId: p.id, date: day(3), time: "11:00" }).ok, false);
    // confirm without calendar substrate fails honestly, stays requested
    const noCal = await call("viewing-confirm", A, { id: req.result.viewing.id });
    assert.equal(noCal.ok, false);
    let w = call("window-list", A, {});
    assert.equal(w.result.viewings[0].status, "requested");
    // with the Calendar lens action available (real dispatch shape:
    // LENS_ACTIONS registry, macro runner throws "macro not found"),
    // confirm books and stores the event id
    const ctxCal = { ...A,
      macro: { run: async () => { throw new Error("macro not found: calendar.events-create"); } },
      lensActions: new Map([["calendar.events-create", async (_ctx, _a, input) => {
        assert.match(input.title, /TEST View/);
        return { ok: true, result: { event: { id: "evt_test_1" } } };
      }]]),
    };
    const conf = await call("viewing-confirm", ctxCal, { id: req.result.viewing.id });
    assert.equal(conf.ok, true);
    assert.equal(conf.result.viewing.status, "booked");
    assert.equal(conf.result.viewing.calendarEventId, "evt_test_1");
    // re-confirm idempotent, no second event
    const again = await call("viewing-confirm", ctxCal, { id: req.result.viewing.id });
    assert.equal(again.result.viewing.calendarEventId, "evt_test_1");
    const cancel = call("viewing-cancel", A, { id: req.result.viewing.id });
    assert.equal(cancel.result.viewing.status, "cancelled");
    w = call("window-list", A, {});
    assert.equal(w.result.viewings[0].status, "cancelled");
    assert.equal(call("window-list", B, {}).result.viewings.length, 0);
  });
  it("viewing request validates place, date and time — nothing defaulted", () => {
    const p = call("place-record", A, { title: "TEST V2", address: "5 TEST Way" }).result.place;
    assert.equal(call("viewing-request", A, { listingId: "nope", date: day(1), time: "10:00" }).ok, false);
    assert.equal(call("viewing-request", A, { listingId: p.id, date: "2026-02-30", time: "10:00" }).ok, false);
    assert.equal(call("viewing-request", A, { listingId: p.id, date: day(1) }).ok, false);
    assert.equal(call("viewing-request", A, { listingId: p.id, date: day(-1), time: "10:00" }).ok, false);
  });
});

describe("agent window — offers recorded only, documents named", () => {
  it("offer draft carries no amount and is never sent; external fact needs source+date", () => {
    const p = call("place-record", A, { title: "TEST Offer", address: "6 TEST Way" }).result.place;
    const o = call("offer-record", A, { listingId: p.id, amount: 999999, checklist: ["documents gathered"] });
    assert.equal(o.ok, true);
    assert.equal("amount" in o.result.offer, false);
    assert.equal(o.result.offer.status, "draft_recorded");
    assert.equal(o.result.offer.sent, false);
    // claiming submitted without source/date refused
    assert.equal(call("offer-record", A, { id: o.result.offer.id, status: "submitted_recorded" }).ok, false);
    const ext = call("offer-record", A, { id: o.result.offer.id, status: "submitted_recorded", externalSource: "TEST agent email", externalDate: day(0) });
    assert.equal(ext.ok, true);
    assert.equal(ext.result.offer.sent, false); // Concord sent nothing; user recorded an external fact
    assert.equal(ext.result.offer.externalSource, "TEST agent email");
  });
  it("documents gathered/missing name their listing; presence only from records", () => {
    const p = call("place-record", A, { title: "TEST Docs", address: "7 TEST Way" }).result.place;
    let w = call("window-list", A, {});
    assert.ok(w.result.documentsMissing.some((d) => d.listingId === p.id && /TEST Docs/.test(d.listingTitle)));
    const doc = call("document-record", A, { listingId: p.id, title: "TEST survey", source: "On your computer", kind: "survey" });
    assert.equal(doc.ok, true);
    w = call("window-list", A, {});
    assert.ok(w.result.documents.some((d) => d.title === "TEST survey" && d.listingTitle === "TEST Docs"));
    assert.equal(call("document-record", A, { listingId: "nope", title: "x" }).ok, false);
    const del = call("document-delete", A, { id: doc.result.document.id });
    assert.equal(del.ok, true);
    assert.equal(call("window-list", B, {}).result.documents.length, 0);
  });
  it("favourite toggle validates the place exists", () => {
    assert.equal(call("favourites-toggle", A, { id: "nope" }).ok, false);
    const p = call("place-record", A, { title: "TEST Fav", address: "8 TEST Way" }).result.place;
    assert.equal(call("favourites-toggle", A, { id: p.id }).result.favourited, true);
    assert.deepEqual(call("window-list", A, {}).result.favouriteIds, [p.id]);
  });
});

describe("agent window — valuation / approval / advice honesty", () => {
  it("avm refuses without a stated $/sqft basis and never invents rent", () => {
    assert.equal(call("avm-estimate", A, { sqft: 2000 }).ok, false);
    const r = call("avm-estimate", A, { sqft: 2000, zipMedianPpsf: 200 });
    assert.equal(r.ok, true);
    assert.equal(r.result.estimateOnly, true);
    assert.equal(r.result.notAppraisal, true);
    assert.equal(r.result.rentEstimate, null);
    assert.ok(r.result.assumptions.length > 0);
  });
  it("preapproval is an estimate, never a lender decision; rate not assumed", () => {
    const ld = call("lenders-add", A, { name: "TEST Lender" });
    assert.equal(call("preapproval-request", A, { lenderId: ld.result.lender.id, annualIncome: 90000, creditScore: 760 }).ok, false);
    const ld2 = call("lenders-add", A, { name: "TEST Lender 2", quotedRate: 6.5 });
    const pa = call("preapproval-request", A, { lenderId: ld2.result.lender.id, annualIncome: 150000, creditScore: 760 });
    assert.equal(pa.ok, true);
    assert.equal(pa.result.preapproval.status, "estimate_only");
    assert.equal(pa.result.preapproval.isPreapproval, false);
    assert.equal(pa.result.preapproval.decision, null);
    assert.equal(pa.result.preapproval.expiresAt, null);
  });
  it("agent rating not invented; message recorded not delivered", () => {
    const ag = call("agents-add", A, { name: "TEST Agent" });
    assert.equal(ag.result.agent.rating, null);
    const msg = call("agent-message", A, { agentId: ag.result.agent.id, text: "TEST hello" });
    assert.equal(msg.result.message.delivered, false);
    assert.equal(msg.result.message.recordedOnly, true);
  });
  it("search parser carries no school-proxy or demographic tags", () => {
    const r = call("parse-search-query", A, { query: "3 bed house in Austin with good schools" });
    assert.equal(r.ok, true);
    assert.equal(r.result.tags.includes("good_schools"), false);
  });
  it("closing timeline needs a stated contract date and labels template dates", () => {
    const fn = ACTIONS.get("realestate.closingTimeline");
    const noDate = fn(A, { id: null, data: {}, meta: {} }, {});
    assert.equal(noDate.ok, false);
    const r = fn(A, { id: null, data: { contractDate: "2026-01-01" }, meta: {} }, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.estimateOnly, true);
    assert.equal(r.result.timeline[0].status, "recorded");
  });
  it("dashboard does not invent unread messages", () => {
    const ag = call("agents-add", A, { name: "TEST A" });
    call("agent-message", A, { agentId: ag.result.agent.id, text: "hi" });
    const r = call("dashboard-summary", A, {});
    assert.equal(r.result.unreadMessageCount, null);
    assert.equal(r.result.recordedMessageCount, 1);
  });
});
