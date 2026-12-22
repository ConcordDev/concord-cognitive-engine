/**
 * Chambers correctness: billable time rounds up to 0.1 h, trust reconciles in
 * whole cents, and deadlines cross years and observed holidays.
 * (dossier steps 3, 6, 7)
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLegalActions from "../domains/legal.js";
import { rollForward, federalHolidays } from "../lib/legal-holidays.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
const call = (name, ctx, params = {}) => ACTIONS.get(`legal.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const ctx = { actor: { userId: "user_a" }, userId: "user_a" };
before(() => registerLegalActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

function stopAfter(seconds) {
  const m = call("matters-create", ctx, { name: "M", hourlyRate: 100 }).result.matter;
  const t = call("timer-start", ctx, { matterId: m.id, description: "work" }).result.timer;
  const real = Date.now;
  const at = new Date(t.startedAt).getTime() + seconds * 1000;
  Date.now = () => at;
  try { return call("timer-stop", ctx, { id: t.id }).result.entry; } finally { Date.now = real; }
}

describe("timer rounds up to 0.1 h", () => {
  it("1:22 → 0.1 h ($10.00 at $100/h)", () => { const e = stopAfter(82); assert.equal(e.hours, 0.1); assert.equal(e.amount, 10); });
  it("exactly 6:00 → 0.1 h", () => assert.equal(stopAfter(360).hours, 0.1));
  it("6:01 → 0.2 h", () => assert.equal(stopAfter(361).hours, 0.2));
  it("7:00 → 0.2 h", () => assert.equal(stopAfter(420).hours, 0.2));
  it("an increment can be set (0.25 h): 7 min → 0.25 h", () => {
    const m = call("matters-create", ctx, { name: "M2", hourlyRate: 100 }).result.matter;
    const t = call("timer-start", ctx, { matterId: m.id }).result.timer;
    const real = Date.now; const at = new Date(t.startedAt).getTime() + 420_000; Date.now = () => at;
    try { assert.equal(call("timer-stop", ctx, { id: t.id, incrementHours: 0.25 }).result.entry.hours, 0.25); } finally { Date.now = real; }
  });
});

describe("trust reconciles in cents", () => {
  function acctWith(amount) {
    const acct = call("trust-account-create", ctx, { name: "IOLTA" }).result.account;
    const m = call("matters-create", ctx, { name: "M" }).result.matter;
    if (amount) call("trust-deposit", ctx, { accountId: acct.id, matterId: m.id, amount });
    return acct;
  }
  it("book 2500.00 vs bank 2499.99 → 'Bank is $0.01 short of book'", () => {
    const a = acctWith(2500);
    const r = call("trust-reconcile", ctx, { accountId: a.id, bankBalance: 2499.99 }).result;
    assert.equal(r.reconciled, false);
    assert.equal(r.cents.bookVsBank, 1);
    assert.match(r.warnings.join(" "), /Bank is \$0\.01 short of book/);
  });
  it("matching figures reconcile", () => {
    const a = acctWith(2500);
    assert.equal(call("trust-reconcile", ctx, { accountId: a.id, bankBalance: 2500 }).result.reconciled, true);
  });
  it("no bank figure yet → not reconciled yet, never green", () => {
    const a = acctWith(0);
    const r = call("trust-reconcile", ctx, { accountId: a.id }).result;
    assert.equal(r.state, "not_reconciled_yet");
    assert.equal(r.reconciled, false);
    assert.match(r.message, /Not reconciled yet/);
  });
  it("0.1 + 0.2 style float sums don't cause false differences", () => {
    const a = acctWith(0);
    const m = call("matters-create", ctx, { name: "N" }).result.matter;
    call("trust-deposit", ctx, { accountId: a.id, matterId: m.id, amount: 0.1 });
    call("trust-deposit", ctx, { accountId: a.id, matterId: m.id, amount: 0.2 });
    assert.equal(call("trust-reconcile", ctx, { accountId: a.id, bankBalance: 0.3 }).result.reconciled, true);
  });
});

describe("deadlines cross years and observed holidays", () => {
  const answer = (triggerDate) => call("court-rules-deadline", ctx, { rule: "frcp-12-answer", triggerDate }).result;
  it("regression: served 2026-12-04 → 2026-12-28 (Dec 25 rolled)", () => assert.equal(answer("2026-12-04").adjustedDeadline, "2026-12-28"));
  it("served 2026-12-11 + 21 days lands on Jan 1 2027 and rolls to Mon 2027-01-04", () => {
    const r = answer("2026-12-11");
    assert.equal(r.rawDeadline, "2027-01-01");
    assert.equal(r.adjustedDeadline, "2027-01-04");
    assert.match(r.howWeCounted, /2027-01-01 \(legal holiday\)/);
  });
  it("a deadline on Fri 2026-07-03 (Independence Day observed) rolls to Mon 2026-07-06", () => {
    assert.equal(rollForward("2026-07-03").date, "2026-07-06");
  });
  it("Sunday-holiday observed Monday (2027-07-05 is not a weekend; July 4 2027 is Sunday)", () => {
    assert.ok(federalHolidays([2027]).has("2027-07-05"));
  });
  it("a plain weekday is not rolled", () => assert.equal(rollForward("2026-05-14").date, "2026-05-14"));
});

describe("research says plainly when a source isn't set up (dossier step 4)", () => {
  it("patent search with no key returns a plain message and a setup flag, no setting name in `message`", async () => {
    const { default: registerLaw } = await import("../domains/law.js");
    const acts = new Map();
    registerLaw((d, n, fn) => acts.set(`${d}.${n}`, fn));
    const saved = process.env.PATENTSVIEW_API_KEY;
    delete process.env.PATENTSVIEW_API_KEY;
    try {
      const r = await acts.get("law.uspto-patent-search")(ctx, { id: null, data: {}, meta: {} }, { query: "battery" });
      assert.equal(r.ok, false);
      assert.equal(r.setupNeeded, true);
      assert.equal(r.message, "Patent search isn't set up yet.");
      assert.doesNotMatch(r.message, /_API_KEY|env/);
    } finally { if (saved) process.env.PATENTSVIEW_API_KEY = saved; }
  });
  it("research-status reports which sources are configured", async () => {
    const { default: registerLaw } = await import("../domains/law.js");
    const acts = new Map();
    registerLaw((d, n, fn) => acts.set(`${d}.${n}`, fn));
    const saved = process.env.COURTLISTENER_API_TOKEN;
    delete process.env.COURTLISTENER_API_TOKEN;
    try {
      const r = acts.get("law.research-status")(ctx, { id: null, data: {}, meta: {} }, {});
      assert.equal(r.result.caseLaw, false);
      process.env.COURTLISTENER_API_TOKEN = "x";
      assert.equal(acts.get("law.research-status")(ctx, { id: null, data: {}, meta: {} }, {}).result.caseLaw, true);
    } finally { if (saved) process.env.COURTLISTENER_API_TOKEN = saved; else delete process.env.COURTLISTENER_API_TOKEN; }
  });
});

describe("docket exports to .ics (dossier step 7; issue 21) and titles read like words (issue 20)", () => {
  const other = { actor: { userId: "user_b" }, userId: "user_b" };
  it("one event: VEVENT with an all-day DTSTART and the matter-led title", () => {
    const m = call("matters-create", ctx, { name: "Harbour Bakery v. Ridgeline" }).result.matter;
    const ev = call("calendar-create", ctx, { matterId: m.id, title: "frcp-12-answer", date: "2026-12-28" }).result.event;
    assert.equal(ev.title, "Harbour Bakery v. Ridgeline — frcp 12 answer");
    const r = call("calendar-export-ics", ctx, { id: ev.id }).result;
    assert.equal(r.mime, "text/calendar");
    assert.match(r.body, /BEGIN:VCALENDAR\r\n/);
    assert.match(r.body, /BEGIN:VEVENT/);
    assert.match(r.body, /DTSTART;VALUE=DATE:20261228/);
    assert.match(r.body, /DTEND;VALUE=DATE:20261229/);
    assert.match(r.body, /SUMMARY:Harbour Bakery v. Ridgeline — frcp 12 answer/);
    assert.match(r.body, /END:VCALENDAR\r\n$/);
  });
  it("whole docket: every event, commas and semicolons escaped, long lines folded", () => {
    call("calendar-create", ctx, { title: "Hearing, motion; part 1 " + "x".repeat(120), date: "2027-01-04", time: "09:30" });
    call("calendar-create", ctx, { title: "Second", date: "2027-01-05" });
    const r = call("calendar-export-ics", ctx, {}).result;
    assert.equal(r.count, 2);
    assert.match(r.body, /DTSTART:20270104T093000/);
    assert.match(r.body, /Hearing\\, motion\\; part 1/);
    for (const line of r.body.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  });
  it("nothing to export says so; another account's docket is never included", () => {
    assert.equal(call("calendar-export-ics", ctx, {}).error, "nothing_to_export");
    call("calendar-create", ctx, { title: "A's deadline", date: "2027-02-01" });
    assert.equal(call("calendar-export-ics", other, {}).error, "nothing_to_export");
  });
});

describe("invoice PDF (dossier step 8; issue 4)", () => {
  it("builds a PDF with the firm header, entries, total and due date; another account can't fetch it", async () => {
    call("firm-profile-set", ctx, { name: "Reyes Law", address: "1 Main St, New York, NY" });
    const c = call("contacts-create", ctx, { name: "Harbour Bakery LLC", address: "9 Dock Rd, Brooklyn, NY" });
    const m = call("matters-create", ctx, { name: "Harbour v. Ridgeline", hourlyRate: 275, clientId: c.result?.contact?.id, clientName: "Harbour Bakery LLC" }).result.matter;
    call("time-entries-create", ctx, { matterId: m.id, hours: 0.1, description: "Review served complaint" });
    const inv = call("invoices-from-time", ctx, { matterId: m.id }).result.invoice;
    const out = await call("invoices-pdf", ctx, { id: inv.id });
    assert.equal(out.ok, true);
    const buf = Buffer.from(out.result.body, "base64");
    assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
    assert.equal(out.result.fileName, `${inv.number}.pdf`);
    assert.equal(out.result.mime, "application/pdf");
    const denied = await call("invoices-pdf", { actor: { userId: "user_b" }, userId: "user_b" }, { id: inv.id });
    assert.equal(denied.ok, false);
  });
});

describe("contract fields, jurisdiction and clause library (dossier step 9; issues 26, 27)", () => {
  const callLaw = async (name, params) => {
    const { default: registerLaw } = await import("../domains/law.js");
    const acts = new Map();
    registerLaw((d, n, fn) => acts.set(`${d}.${n}`, fn));
    return acts.get(`law.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
  };
  it("jurisdiction fills the Governing Law blank, in existing and new clauses; review re-scores", async () => {
    const c = (await callLaw("contract-create", { title: "POS services", counterparty: "Tillwise", value: 12000, expiryDate: "2027-12-31" })).result.contract;
    await callLaw("clause-add", { contractId: c.id, title: "Governing Law", text: "Governed by the laws of the stated jurisdiction." });
    const before = (await callLaw("contract-review", { id: c.id })).result;
    assert.ok(before.findings.some((f) => /jurisdiction/i.test(f.message)));
    const upd = (await callLaw("contract-update", { id: c.id, jurisdiction: "New York", renewalDate: "2027-11-01" })).result.contract;
    assert.equal(upd.jurisdiction, "New York");
    assert.equal(upd.renewalDate, "2027-11-01");
    assert.match(upd.clauses[0].text, /laws of New York\./);
    const after = (await callLaw("contract-review", { id: c.id })).result;
    assert.ok(!after.findings.some((f) => /jurisdiction/i.test(f.message)));
    assert.ok(after.riskScore < before.riskScore);
    const added = (await callLaw("clause-add", { contractId: c.id, title: "Dispute Resolution", text: "Venue is the stated jurisdiction." })).result.clause;
    assert.equal(added.text, "Venue is New York.");
  });
  it("a clause already in the contract is refused and marked in the library", async () => {
    const c = (await callLaw("contract-create", { title: "NDA" })).result.contract;
    await callLaw("clause-add", { contractId: c.id, title: "Confidentiality", text: "x" });
    const dup = await callLaw("clause-add", { contractId: c.id, title: "confidentiality", text: "y" });
    assert.equal(dup.error, "already_in_contract");
    const lib = (await callLaw("clause-library", { contractId: c.id, category: "general" })).result.clauses;
    assert.equal(lib.find((x) => x.title === "Confidentiality").alreadyInContract, true);
    assert.equal(lib.find((x) => x.title === "Entire Agreement").alreadyInContract, false);
  });
});

describe("conflict search catches near misses and says why (dossier step 11; issue 14)", () => {
  const search = (name) => call("conflict-search", ctx, { name }).result;
  beforeEach(() => {
    call("contacts-create", ctx, { name: "Harbour Bakery LLC" });
    call("contacts-create", ctx, { name: "John Smith" });
    call("contacts-create", ctx, { name: "Ridgeline Supply Inc." });
  });
  it("Harbor finds Harbour Bakery LLC, with the reason", () => {
    const r = search("Harbor Bakery");
    assert.equal(r.hasConflict, true);
    assert.equal(r.matches[0].contact.name, "Harbour Bakery LLC");
    assert.match(r.matches[0].reason, /1 letter off/);
  });
  it("Inc vs LLC: same name, different company type", () => {
    assert.match(search("Ridgeline Supply LLC").matches[0].reason, /different company type/);
  });
  it("initials: J. Smith finds John Smith", () => {
    const r = search("J. Smith");
    assert.equal(r.matches[0].contact.name, "John Smith");
    assert.match(r.matches[0].reason, /initial/);
  });
  it("a different name is not a conflict", () => {
    assert.equal(search("Zephyr Holdings").hasConflict, false);
  });
  it("exact hits rank above near misses", () => {
    const r = search("Harbour Bakery LLC");
    assert.equal(r.matches[0].reason, "same name");
  });
});

describe("new matter: client becomes a contact, and the file carries who/when (dossier step 11; issue 15)", () => {
  it("a typed client creates a contact once and links it; adverse parties are searchable by conflict check", () => {
    const a = call("matters-create", ctx, { name: "Harbour v. Ridgeline", clientName: "Harbour Bakery LLC", adverseParties: "Ridgeline Supply Inc.; Dock Co", responsibleLawyer: "Reyes", statuteOfLimitations: "2029-03-01", openedAt: "2026-12-01" });
    const m = a.result.matter;
    assert.equal(a.result.clientContactCreated, true);
    assert.ok(m.clientId);
    assert.deepEqual(m.adverseParties, ["Ridgeline Supply Inc.", "Dock Co"]);
    assert.equal(m.responsibleLawyer, "Reyes");
    assert.equal(m.statuteOfLimitations, "2029-03-01");
    assert.equal(m.openedAt, "2026-12-01");
    const b = call("matters-create", ctx, { name: "Second matter", clientName: "harbour bakery llc" });
    assert.equal(b.result.clientContactCreated, false);
    assert.equal(b.result.matter.clientId, m.clientId);
    const contacts = call("contacts-list", ctx, {}).result.contacts;
    assert.equal(contacts.filter((c) => /harbour bakery/i.test(c.name)).length, 1);
    const hit = call("conflict-search", ctx, { name: "Ridgeline Supply LLC" }).result;
    assert.ok(hit.matches.some((x) => x.kind === "matter" && /different company type/.test(x.reason)));
  });
  it("a malformed date is ignored, not stored", () => {
    const m = call("matters-create", ctx, { name: "X", statuteOfLimitations: "next spring" }).result.matter;
    assert.equal(m.statuteOfLimitations, null);
  });
});

describe("Sample matter (dossier step 15)", () => {
  it("adds one sample matter with time, trust and a deadline, and removes exactly it", () => {
    const ctx = { actor: { userId: "sample_user" }, userId: "sample_user" };
    const own = call("matters-create", ctx, { name: "Real matter", clientName: "Real Client" });
    assert.ok(own.ok);
    const add = call("sample-matter-add", ctx, {});
    assert.ok(add.ok, JSON.stringify(add));
    assert.equal(call("sample-matter-add", ctx, {}).error, "already_added");
    const mid = add.result.matterId;
    assert.equal(call("time-entries-list", ctx, {}).result.entries.filter((e) => e.matterId === mid).length, 1);
    assert.ok(call("trust-accounts-list", ctx, {}).result.accounts.length >= 1);
    assert.ok(call("calendar-list", ctx, {}).result.events.some((e) => e.matterId === mid));
    const rm = call("sample-matter-remove", ctx, {});
    assert.ok(rm.ok && rm.result.removed >= 5);
    const left = call("matters-list", ctx, {}).result.matters;
    assert.deepEqual(left.map((m) => m.name), ["Real matter"]);
    assert.equal(call("time-entries-list", ctx, {}).result.entries.length, 0);
    assert.equal(call("trust-accounts-list", ctx, {}).result.accounts.length, 0);
  });

  it("removing the sample keeps a real client that shares the sample's name", () => {
    const ctx = { actor: { userId: "sample_reuse" }, userId: "sample_reuse" };
    const own = call("matters-create", ctx, { name: "Real lease", clientName: "Harbour Bakery LLC" });
    assert.equal(own.result.clientContactCreated, true);
    assert.ok(call("sample-matter-add", ctx, {}).ok);
    assert.ok(call("sample-matter-remove", ctx, {}).ok);
    const contacts = globalThis._concordSTATE.legalLens.contacts.get("sample_reuse");
    assert.deepEqual(contacts.map((c) => c.id), [own.result.matter.clientId]);
  });
});

describe("Intake to matter and Q&A save (dossier step 14)", () => {
  const c = { actor: { userId: "intake_user" }, userId: "intake_user" };
  it("a starter form is a draft: real submissions refused, test submissions allowed, publish opens it", () => {
    const form = call("intake-starter-create", c, {}).result.form;
    assert.equal(form.status, "draft");
    assert.ok(form.fields.length >= 4);
    const answers = { name: "Pat Roe", email: "pat@example.com", description: "Lease dispute", adverse_party: "Acme Corp" };
    assert.equal(call("intake-submit", c, { formId: form.id, answers }).error, "form_not_published");
    assert.ok(call("intake-submit", c, { formId: form.id, answers, test: true }).ok);
    assert.equal(call("intake-forms-publish", c, { id: form.id }).result.form.status, "published");
    assert.ok(call("intake-submit", c, { formId: form.id, answers }).ok);
  });

  it("convert runs the conflict check first and attaches the result to the matter", () => {
    call("matters-create", c, { name: "Old case", clientName: "Acme Corp" });
    const form = call("intake-starter-create", c, {}).result.form;
    call("intake-forms-publish", c, { id: form.id });
    const sub = call("intake-submit", c, { formId: form.id, answers: { name: "Pat Roe", email: "p@x.com", description: "Dispute", adverse_party: "Acme Corp" } }).result.submission;
    const first = call("intake-convert", c, { id: sub.id });
    assert.equal(first.ok, false);
    assert.equal(first.error, "conflicts_found");
    assert.ok(first.conflicts.some((h) => h.name === "Acme Corp" && h.reason));
    const done = call("intake-convert", c, { id: sub.id, acknowledgeConflicts: true });
    assert.ok(done.ok);
    assert.equal(done.result.matter.conflictCheck.acknowledged, true);
    assert.ok(done.result.matter.conflictCheck.hits.length >= 1);
    assert.deepEqual(done.result.matter.adverseParties, ["Acme Corp"]);
  });

  it("a clean submission converts with an empty conflict result", () => {
    const form = call("intake-starter-create", c, {}).result.form;
    call("intake-forms-publish", c, { id: form.id });
    const sub = call("intake-submit", c, { formId: form.id, answers: { name: "Zed Unique", email: "z@x.com", description: "Question" } }).result.submission;
    const r = call("intake-convert", c, { id: sub.id });
    assert.ok(r.ok);
    assert.deepEqual(r.result.matter.conflictCheck.hits, []);
  });

  it("Q&A answer saves to the matter with its jurisdiction and citations", () => {
    const m = call("matters-create", c, { name: "Research matter" }).result.matter;
    const r = call("matter-research-save", c, { matterId: m.id, question: "Answer deadline?", answer: "30 days.", jurisdiction: "US-CA", citations: [{ title: "CCP 412.20" }] });
    assert.ok(r.ok);
    assert.equal(call("matters-detail", c, { id: m.id }).result.matter.research[0].jurisdiction, "US-CA");
    assert.equal(call("matter-research-save", c, { matterId: "nope", question: "q", answer: "a" }).ok, false);
  });
});

describe("Disputes inside a matter (dossier step 13)", () => {
  const c = { actor: { userId: "dispute_user" }, userId: "dispute_user" };
  it("offers, counter, accept and a settlement record, with no money moved", () => {
    const m = call("matters-create", c, { name: "Bakery vs vendor", matterType: "dispute", clientName: "Harbour Bakery", adverseParties: "Flour Co" }).result.matter;
    assert.equal(m.matterType, "dispute");
    assert.ok(call("dispute-mediator-set", c, { matterId: m.id, mediator: "J. Mediator" }).ok);
    const o1 = call("dispute-offer-add", c, { matterId: m.id, from: "us", amount: 5000, terms: "Refund and walk away" }).result.offer;
    const o2 = call("dispute-offer-add", c, { matterId: m.id, from: "them", amount: 2000 }).result.offer;
    const d = call("matters-detail", c, { id: m.id }).result.matter.dispute;
    assert.equal(d.offers.find((o) => o.id === o1.id).status, "countered");
    assert.equal(d.mediator, "J. Mediator");
    assert.equal(call("dispute-offer-respond", c, { matterId: m.id, offerId: o2.id, response: "maybe" }).ok, false);
    assert.ok(call("dispute-offer-respond", c, { matterId: m.id, offerId: o2.id, response: "accepted" }).ok);
    assert.equal(call("dispute-offer-respond", c, { matterId: m.id, offerId: o2.id, response: "rejected" }).error, "offer_not_open");
    const s = call("dispute-settle", c, { matterId: m.id, terms: "Paid within 30 days" });
    assert.ok(s.ok);
    assert.equal(s.result.settlement.amount, 2000);
    assert.equal(s.result.settlement.moneyMoved, false);
    assert.equal(call("dispute-offer-add", c, { matterId: m.id, from: "us", amount: 1 }).error, "already_settled");
  });
  it("refuses dispute actions on a non-dispute matter and bad amounts", () => {
    const m = call("matters-create", c, { name: "Plain", matterType: "litigation" }).result.matter;
    assert.equal(call("dispute-offer-add", c, { matterId: m.id, amount: 5 }).error, "not_a_dispute");
    const dm = call("matters-create", c, { name: "D2", matterType: "dispute" }).result.matter;
    assert.equal(call("dispute-offer-add", c, { matterId: dm.id, amount: -3 }).ok, false);
    assert.equal(call("dispute-offer-add", c, { matterId: dm.id }).ok, false);
  });
});
