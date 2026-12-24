/**
 * The Policy Folder keeps its records whole: deleting takes everything that
 * belonged to a policy, a refused edit changes nothing, files stay private to
 * their owner, reminders arrive, and Calendar gets one entry per policy.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsurance from "../domains/insurance.js";
import registerCalendar from "../domains/calendar.js";
import registerAutomotive from "../domains/automotive.js";
import { addMonths, sweepReminders } from "../lib/insurance-folder.js";
import { createMediaDTU, getMediaDTU } from "../lib/media-dtu.js";
import { getNotifications } from "../emergent/social-layer.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
registerInsurance(register); registerCalendar(register); registerAutomotive(register);
const A = { actor: { userId: "ann" }, userId: "ann" };
const B = { actor: { userId: "bob" }, userId: "bob" };
const run = (name, params = {}, ctx = A) => ACTIONS.get(name)(ctx, { data: {} }, params);
const ins = (name, params, ctx) => run(`insurance.${name}`, params, ctx);
const good = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const policy = (extra = {}) => good(ins("policy-add", { carrier: "Acme", policyNumber: "P-1", kind: "home", effectiveDate: day(-355), renewalDate: day(10), annualPremium: 900, ...extra })).policy;
const folder = (ctx) => good(ins("folder-summary", {}, ctx));
const file = (author = "ann", privacy = "private") => createMediaDTU(globalThis._concordSTATE, { authorId: author, title: "Policy", mediaType: "document", mimeType: "application/pdf", fileSize: 1200, originalFilename: "policy.pdf", privacy }).mediaDTU;

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.__concordLensActions = ACTIONS;
});

describe("deleting a policy", () => {
  it("takes its files, payments, people and reminders, and keeps claims and belongings without the link", () => {
    const p = policy(); const m = file();
    good(ins("policy-document-add", { policyId: p.id, title: "Schedule", mediaId: m.id }));
    good(ins("payment-log", { policyId: p.id, amount: 75, date: day(-3) }));
    good(ins("beneficiary-add", { policyId: p.id, name: "Kit", sharePct: 100 }));
    good(ins("reminder-create", { policyId: p.id, title: "Renew", dueDate: day(5), kind: "renewal" }));
    good(ins("reminder-create", { title: "Unrelated", dueDate: day(5) }));
    good(ins("claim-file", { policyId: p.id, carrier: "Acme", description: "Leak" }));
    good(ins("asset-add", { name: "Laptop", policyId: p.id, value: 1200 }));
    const r = good(ins("policy-delete", { id: p.id }));
    assert.equal(r.filesRemoved, 1); assert.equal(r.remindersRemoved, 1);
    assert.equal(getMediaDTU(globalThis._concordSTATE, m.id).ok, false);
    const f = folder();
    assert.deepEqual([f.policies.length, f.documents.length, f.payments.length, f.beneficiaries.length], [0, 0, 0, 0]);
    assert.deepEqual(f.reminders.map((x) => x.title), ["Unrelated"]);
    assert.equal(f.claims[0].policyId, ""); assert.equal(f.claims[0].policyNumber, "P-1");
    assert.equal(f.assets[0].policyId, null);
    assert.equal(globalThis._concordSTATE.insLens.beneficiaries.size, 0);
  });
});

describe("a refused edit changes nothing", () => {
  it("policy: a good kind with a bad link is refused whole", () => {
    const p = policy();
    assert.equal(ins("policy-update", { id: p.id, kind: "auto", carrier: "New", website: "javascript:alert(1)" }).ok, false);
    const now = folder().policies[0];
    assert.equal(now.kind, "home"); assert.equal(now.carrier, "Acme");
  });
  it("claim: a new status with an empty description is refused whole", () => {
    const c = good(ins("claim-file", { carrier: "Acme", description: "Leak" })).claim;
    assert.equal(ins("claim-update", { id: c.id, status: "paid", description: " " }).ok, false);
    assert.equal(folder().claims[0].status, "recorded");
  });
});

describe("who to call and what is covered", () => {
  it("keeps the claims phone, agent, covers and how often you pay", () => {
    const p = policy({ claimsPhone: "0800 111", agentName: "Sam", website: "https://acme.example/claims", premiumEvery: "monthly", covers: [{ label: "Buildings", limit: 300000, deductible: 250 }, { label: "Contents" }] });
    assert.equal(p.claimsPhone, "0800 111"); assert.equal(p.website, "https://acme.example/claims");
    assert.deepEqual(p.covers, [{ label: "Buildings", limit: 300000, deductible: 250 }, { label: "Contents", limit: null, deductible: null }]);
    assert.equal(good(ins("id-card", { policyId: p.id })).card.claimsPhone, "0800 111");
    assert.equal(good(ins("policy-update", { id: p.id, claimsPhone: "" })).policy.claimsPhone, null);
  });
  it("refuses a bad payment rhythm, a cover without a name and a negative limit", () => {
    for (const bad of [{ premiumEvery: "weekly" }, { covers: [{ limit: 5 }] }, { covers: [{ label: "x", limit: -1 }] }, { covers: "all" }]) {
      assert.equal(ins("policy-add", { carrier: "A", policyNumber: "1", ...bad }).ok, false);
    }
  });
});

describe("documents", () => {
  it("only web addresses are kept as links", () => {
    const p = policy();
    for (const url of ["javascript:alert(1)", "data:text/html,x", "my drive"]) assert.equal(ins("policy-document-add", { policyId: p.id, title: "x", url }).ok, false);
    assert.equal(good(ins("policy-document-add", { policyId: p.id, title: "x", url: "https://a.example/p.pdf" })).document.source, "linked");
  });
  it("a file must be the caller's own and private", () => {
    const p = policy();
    assert.equal(ins("policy-document-add", { policyId: p.id, title: "x", mediaId: file("bob").id }).ok, false);
    assert.equal(ins("policy-document-add", { policyId: p.id, title: "x", mediaId: file("ann", "public").id }).ok, false);
    const d = good(ins("policy-document-add", { policyId: p.id, title: "x", mediaId: file().id })).document;
    assert.deepEqual([d.source, d.file.name, d.file.mime], ["uploaded_record", "policy.pdf", "application/pdf"]);
  });
  it("removing the record removes the file, on policies, claims and belongings", () => {
    const p = policy();
    const c = good(ins("claim-file", { carrier: "Acme", description: "Leak" })).claim;
    const a = good(ins("asset-add", { name: "Bike" })).asset;
    for (const [what, key, id] of [["policy", "policyId", p.id], ["claim", "claimId", c.id], ["asset", "assetId", a.id]]) {
      const m = file();
      const d = good(ins(`${what}-document-add`, { [key]: id, title: "x", mediaId: m.id })).document;
      good(ins(`${what}-document-delete`, { [key]: id, id: d.id }));
      assert.equal(getMediaDTU(globalThis._concordSTATE, m.id).ok, false, what);
    }
  });
});

describe("renewing", () => {
  it("keeps the term that ended, says how the premium moved, and closes its reminder", () => {
    const p = policy();
    good(ins("reminder-create", { policyId: p.id, title: "Renew", dueDate: day(5), kind: "renewal" }));
    const r = good(ins("policy-renew", { id: p.id, renewalDate: day(375), annualPremium: 990, policyNumber: "P-2" }));
    assert.deepEqual([r.premiumChange, r.premiumChangePct, r.remindersDone], [90, 10, 1]);
    assert.equal(r.policy.effectiveDate, day(10)); assert.equal(r.policy.policyNumber, "P-2");
    assert.deepEqual(r.policy.terms, [{ effectiveDate: day(-355), renewalDate: day(10), annualPremium: 900, policyNumber: "P-1" }]);
  });
  it("refuses a term that ends before it starts and says nothing about change when a price is missing", () => {
    const p = policy({ annualPremium: "" });
    assert.equal(ins("policy-renew", { id: p.id, renewalDate: day(9) }).ok, false);
    assert.equal(ins("policy-renew", { id: p.id }).ok, false);
    assert.equal(good(ins("policy-renew", { id: p.id, renewalDate: day(375), annualPremium: 100 })).premiumChange, null);
  });
});

describe("reminders arrive", () => {
  it("rings once on its day, not before, not when done", () => {
    const due = good(ins("reminder-create", { title: "Renew Acme", dueDate: day(2) })).reminder;
    const done = good(ins("reminder-create", { title: "Old", dueDate: day(0) })).reminder;
    good(ins("reminder-complete", { id: done.id }));
    assert.equal(sweepReminders(), 0);
    assert.equal(sweepReminders(due.dueDate), 1);
    assert.equal(sweepReminders(due.dueDate), 0);
    const bell = getNotifications(globalThis._concordSTATE, "ann").notifications;
    assert.deepEqual(bell.map((n) => n.content), ["Insurance: Renew Acme"]);
  });
});

describe("Calendar", () => {
  const events = (ctx) => good(run("calendar.events-list", { rangeStart: day(-1), rangeEnd: day(800) }, ctx)).events;
  it("makes one entry, moves it when the date changes, and takes it away with the policy", async () => {
    const p = policy();
    const first = good(await ins("renewal-to-calendar", { id: p.id }));
    assert.equal(first.already, false);
    assert.equal(good(await ins("renewal-to-calendar", { id: p.id })).already, true);
    assert.equal(events().length, 1);
    good(ins("policy-renew", { id: p.id, renewalDate: day(375) }));
    good(await ins("renewal-to-calendar", { id: p.id }));
    assert.deepEqual(events().map((e) => e.start.slice(0, 10)), [day(375)]);
    good(ins("policy-delete", { id: p.id }));
    assert.equal(events().length, 0);
  });
  it("needs a renewal date", async () => {
    assert.equal((await ins("renewal-to-calendar", { id: policy({ renewalDate: "" }).id })).ok, false);
  });
});

describe("the next payment", () => {
  it("amounts are shown in the currency the person sets", () => {
    assert.equal(folder().currency, null);
    assert.equal(good(ins("folder-settings-update", { currency: "gbp" })).currency, "GBP");
    for (const bad of ["pounds", "ZZZ"]) assert.equal(ins("folder-settings-update", { currency: bad }).ok, false);
    assert.deepEqual([folder().currency, folder(B).currency], ["GBP", null]);
  });
  it("steps by calendar months, and only from a payment that was made", () => {
    assert.equal(addMonths("2026-01-31", 1), "2026-02-28"); assert.equal(addMonths("2026-11-30", 3), "2027-02-28"); assert.equal(addMonths("2026-05-15", 12), "2027-05-15");
    const p = policy({ premiumEvery: "monthly" });
    assert.equal(folder().policies[0].nextPayment, null);
    good(ins("payment-log", { policyId: p.id, amount: 75, date: day(-3) }));
    assert.equal(folder().policies[0].nextPayment, addMonths(day(-3), 1));
    assert.equal(good(ins("premium-schedule", { policyId: p.id })).installment, 75);
  });
});

describe("belongings", () => {
  it("brings vehicles over from Automotive once", async () => {
    good(run("automotive.vehicles-create", { name: "Blue van", make: "Ford", model: "Transit", year: 2020, vin: "VIN1" }));
    assert.equal(good(await ins("belongings-from-automotive")).waiting, 1);
    assert.equal(folder().assets.length, 0);
    assert.equal(good(await ins("belongings-from-automotive", { bring: true })).added, 1);
    assert.equal(good(await ins("belongings-from-automotive", { bring: true })).added, 0);
    const [v] = folder().assets;
    assert.deepEqual([v.name, v.kind, v.serialNumber, v.value], ["Blue van", "vehicle", "VIN1", null]);
  });
  it("edits, links to a policy, lists on a claim and goes", () => {
    const p = policy();
    const a = good(ins("asset-add", { name: "Laptop", value: 1000, room: "Study", boughtOn: day(-90) })).asset;
    assert.equal(good(ins("asset-update", { id: a.id, value: 800, policyId: p.id })).asset.value, 800);
    assert.equal(ins("asset-update", { id: a.id, value: "lots" }).ok, false);
    assert.equal(ins("asset-add", { name: "x", value: -5 }).ok, false);
    const c = good(ins("claim-file", { policyId: p.id, carrier: "Acme", description: "Theft", items: [{ assetId: a.id, amount: 800 }, { name: "Case", amount: 40 }] })).claim;
    assert.deepEqual(c.items.map((i) => [i.name, i.amount]), [["Laptop", 800], ["Case", 40]]);
    assert.equal(ins("claim-update", { id: c.id, items: [{ assetId: "nope" }] }).ok, false);
    assert.equal(folder().totals.belongings, 800);
    good(ins("asset-delete", { id: a.id }));
    assert.equal(folder().assets.length, 0);
  });
});

describe("mistakes can be taken back, and bad figures are refused", () => {
  it("payment and beneficiary", () => {
    const p = policy();
    assert.equal(ins("payment-log", { policyId: p.id, amount: 5, date: "2026-02-30" }).ok, false);
    assert.equal(ins("payment-log", { policyId: p.id, amount: 5, date: day(9) }).ok, false);
    assert.equal(ins("beneficiary-add", { policyId: p.id, name: "K", sharePct: 140 }).ok, false);
    assert.equal(ins("beneficiary-add", { policyId: p.id, name: "K", sharePct: "half" }).ok, false);
    const pay = good(ins("payment-log", { policyId: p.id, amount: 5, date: day(-1) })).payment;
    const ben = good(ins("beneficiary-add", { policyId: p.id, name: "K", sharePct: 33.34 })).beneficiary;
    good(ins("payment-delete", { policyId: p.id, id: pay.id }));
    good(ins("beneficiary-delete", { policyId: p.id, id: ben.id }));
    assert.deepEqual([folder().payments.length, folder().beneficiaries.length], [0, 0]);
  });
});

describe("one person's folder is closed to everyone else", () => {
  it("another account can reach nothing, and nobody signed out can write", async () => {
    const p = policy(); const a = good(ins("asset-add", { name: "Bike" })).asset;
    const d = good(ins("policy-document-add", { policyId: p.id, title: "x" })).document;
    for (const [name, params] of [["policy-renew", { id: p.id, renewalDate: day(400) }], ["renewal-to-calendar", { id: p.id }], ["asset-update", { id: a.id, name: "Mine" }], ["asset-delete", { id: a.id }], ["policy-document-delete", { policyId: p.id, id: d.id }], ["policy-delete", { id: p.id }]]) {
      assert.equal((await ins(name, params, B)).ok, false, name);
    }
    assert.equal(folder(B).policies.length, 0);
    for (const name of ["policy-renew", "renewal-to-calendar", "belongings-from-automotive"]) {
      assert.equal((await ins(name, { id: p.id }, { actor: { userId: "anon" } })).error, "auth_required", name);
    }
    assert.equal(folder().policies.length, 1);
  });
});
