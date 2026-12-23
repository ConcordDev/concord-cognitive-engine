import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsuranceActions from "../domains/insurance.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
// domains/insurance.js now registers through the canonical `register`
// convention — handlers are invoked as (ctx, input), exactly as runMacro /
// /api/lens/run dispatch them. (The file's internal shim adapts this back to
// the legacy (ctx, artifact, params) handler bodies; for these CRUD/STATE
// macros `params === input`.)
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`insurance.${name}`);
  assert.ok(fn, `insurance.${name} not registered`);
  return fn(ctx, params);
}

before(() => { registerInsuranceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

describe("insurance.policy-* CRUD", () => {
  it("scoped per user", () => {
    const r = call("policy-add", ctxA, { carrier: "Geico", policyNumber: "ABC123", kind: "auto", annualPremium: 1800, deductible: 500 });
    assert.equal(r.ok, true);
    assert.equal(call("policy-list", ctxA, {}).result.policies.length, 1);
    assert.equal(call("policy-list", ctxB, {}).result.policies.length, 0);
  });
  it("rejects missing carrier or policy#", () => {
    assert.equal(call("policy-add", ctxA, { carrier: "Geico" }).ok, false);
  });
  it("refuses a policy kind outside the allowlist; omitted kind/dates stay unrecorded", () => {
    const bad = call("policy-add", ctxA, { carrier: "Geico", policyNumber: "Z", kind: "spaceship" });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "invalid kind");
    const omitted = call("policy-add", ctxA, { carrier: "Geico", policyNumber: "OK" });
    assert.equal(omitted.ok, true);
    // Policy Folder honesty: empty means unrecorded — no invented kind,
    // dates, amounts, or "active" status.
    assert.equal(omitted.result.policy.kind, null);
    assert.equal(omitted.result.policy.effectiveDate, null);
    assert.equal(omitted.result.policy.renewalDate, null);
    assert.equal(omitted.result.policy.annualPremium, null);
    assert.equal(omitted.result.policy.status, "dates_unrecorded");
    assert.equal(call("policy-list", ctxA, {}).result.policies.length, 1);
  });
});

describe("insurance.claim-* CRUD", () => {
  it("file + list scoped per user", () => {
    const r = call("claim-file", ctxA, { carrier: "Geico", description: "Rear-ended in parking lot", claimAmount: 4500, kind: "collision" });
    assert.equal(r.ok, true);
    const list = call("claim-list", ctxA, {});
    assert.equal(list.result.claims.length, 1);
    // Recorded only: creating a record does not file it with an insurer.
    assert.equal(list.result.claims[0].status, "recorded");
    assert.equal(list.result.claims[0].submittedDate, null);
    assert.equal(list.result.claims[0].daysSinceSubmit, null);
  });
  it("rejects empty description", () => {
    assert.equal(call("claim-file", ctxA, { carrier: "X", description: "" }).ok, false);
  });
  it("refuses a claim, reminder, or asset kind outside the allowlist", () => {
    assert.equal(call("claim-file", ctxA, { carrier: "Geico", description: "x", kind: "spaceship" }).error, "invalid kind");
    assert.equal(call("reminder-create", ctxA, { title: "Pay", kind: "spaceship" }).error, "invalid kind");
    assert.equal(call("asset-add", ctxA, { name: "Boat", kind: "spaceship" }).error, "invalid kind");
    assert.equal(call("claim-list", ctxA, {}).result.claims.length, 0);
  });
});

describe("insurance.quotes-compare (no synthetic carrier table)", () => {
  it("returns error pointing to broker API since no live integration is wired", () => {
    const r = call("quotes-compare", ctxA, { kind: "auto", zip: "94110", coverage: "standard" });
    assert.equal(r.ok, false);
    assert.match(r.error, /broker API|INSURIFY_API_KEY|ZEBRA_API_KEY/);
    assert.equal(r.meta.kind, "auto");
    assert.equal(r.meta.zip, "94110");
    assert.equal(r.meta.coverage, "standard");
  });
});

describe("insurance.coverage-analyze (refused: no advice/pricing)", () => {
  it("refuses to score coverage or recommend limits/prices", () => {
    const r = call("coverage-analyze", ctxA, {});
    assert.equal(r.ok, false);
    assert.equal(r.error, "coverage_advice_not_offered");
    assert.match(r.message, /not advice/);
    assert.equal(JSON.stringify(r).includes("monthlyCostToFix"), false);
  });
});

describe("regression: pre-existing analytical macros still work", () => {
  it("at least one registered", () => assert.ok(ACTIONS.size > 8));
});

// ─── Insurance policy-wallet 2026 parity ──────────────────────────────

function newPolicy(ctx = ctxA, over = {}) {
  // Recorded period covering today, so derived status is "active" from
  // the record — not from a hardcoded status.
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  return call("policy-add", ctx, {
    carrier: "Acme Insurance", policyNumber: "POL-123", kind: "auto",
    annualPremium: 1200, deductible: 500,
    effectiveDate: day(-30), renewalDate: day(335), ...over,
  }).result.policy;
}

describe("insurance.policy-update / detail / delete", () => {
  it("update changes premium and status", () => {
    const p = newPolicy();
    assert.equal(call("policy-update", ctxA, { id: p.id, annualPremium: 1400, status: "lapsed" }).result.policy.annualPremium, 1400);
    assert.equal(call("policy-detail", ctxA, { id: p.id }).result.policy.status, "lapsed");
    assert.equal(call("policy-delete", ctxA, { id: p.id }).ok, true);
    assert.equal(call("policy-detail", ctxA, { id: p.id }).ok, false);
  });
});

describe("insurance.documents + payments", () => {
  it("documents attach to a policy", () => {
    const p = newPolicy();
    call("policy-document-add", ctxA, { policyId: p.id, title: "Declarations page", kind: "declaration" });
    assert.equal(call("policy-document-list", ctxA, { policyId: p.id }).result.documents.length, 1);
    assert.equal(call("policy-document-add", ctxA, { policyId: p.id }).ok, false);
  });

  it("payments accumulate and premium-schedule computes installments", () => {
    const p = newPolicy(ctxA, { annualPremium: 1200 });
    call("payment-log", ctxA, { policyId: p.id, amount: 100, date: "2026-05-01" });
    call("payment-log", ctxA, { policyId: p.id, amount: 100, date: "2026-06-01" });
    assert.equal(call("payment-list", ctxA, { policyId: p.id }).result.totalPaid, 200);
    const sched = call("premium-schedule", ctxA, { policyId: p.id, frequency: "monthly" });
    assert.equal(sched.result.installment, 100);
    assert.equal(sched.result.perYear, 12);
  });
});

describe("insurance.claim-documents", () => {
  it("photos attach to a claim, maintain its documents count, and stay off other users' claims", () => {
    const claim = call("claim-file", ctxA, { carrier: "Acme", description: "Cracked bumper", claimAmount: 1200 }).result.claim;
    assert.equal(claim.documents, 0);
    const added = call("claim-document-add", ctxA, { claimId: claim.id, title: "Front bumper damage" });
    assert.equal(added.ok, true);
    assert.equal(added.result.document.kind, "photo");
    assert.equal(added.result.document.claimId, claim.id);
    call("claim-document-add", ctxA, { claimId: claim.id, title: "Repair estimate", kind: "estimate", url: "https://example.com/est.pdf" });
    const list = call("claim-document-list", ctxA, { claimId: claim.id });
    assert.equal(list.result.documents.length, 2);
    assert.equal(list.result.documents[0].title, "Repair estimate");
    assert.equal(call("claim-detail", ctxA, { id: claim.id }).result.claim.documents, 2);
    // Title is required; another user cannot see or extend the claim.
    assert.equal(call("claim-document-add", ctxA, { claimId: claim.id }).ok, false);
    assert.equal(call("claim-document-list", ctxB, { claimId: claim.id }).ok, false);
    assert.equal(call("claim-document-add", ctxB, { claimId: claim.id, title: "Not yours" }).ok, false);
    // Deleting the claim cascades its documents.
    assert.equal(call("claim-delete", ctxA, { id: claim.id }).ok, true);
    assert.equal(call("claim-document-list", ctxA, { claimId: claim.id }).ok, false);
  });
});

describe("insurance.claim-update / detail", () => {
  it("claim status flow and payout", () => {
    newPolicy();
    const claim = call("claim-file", ctxA, { carrier: "Acme", description: "Fender bender", claimAmount: 3000 }).result.claim;
    call("claim-update", ctxA, { id: claim.id, status: "approved", payoutAmount: 2500, note: "Approved by adjuster" });
    const d = call("claim-detail", ctxA, { id: claim.id });
    assert.equal(d.result.claim.status, "approved");
    assert.equal(d.result.claim.payoutAmount, 2500);
    assert.equal(call("claim-delete", ctxA, { id: claim.id }).ok, true);
  });
});

describe("insurance.agents + reminders", () => {
  it("agents add + list", () => {
    call("agent-add", ctxA, { name: "Jane Broker", agency: "Acme", phone: "555-1000" });
    assert.equal(call("agent-list", ctxA, {}).result.agents.length, 1);
    assert.equal(call("agent-add", ctxA, {}).ok, false);
  });

  it("reminders flag overdue and complete", () => {
    const past = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    const rem = call("reminder-create", ctxA, { title: "Renew auto", kind: "renewal", dueDate: past }).result.reminder;
    assert.equal(call("reminder-list", ctxA, {}).result.overdue, 1);
    call("reminder-complete", ctxA, { id: rem.id });
    assert.equal(call("reminder-list", ctxA, {}).result.overdue, 0);
  });
});

describe("insurance.beneficiaries + assets", () => {
  it("beneficiary shares track balance", () => {
    const p = newPolicy(ctxA, { kind: "life" });
    call("beneficiary-add", ctxA, { policyId: p.id, name: "Spouse", sharePct: 60 });
    call("beneficiary-add", ctxA, { policyId: p.id, name: "Child", sharePct: 40 });
    const b = call("beneficiary-list", ctxA, { policyId: p.id });
    assert.equal(b.result.totalShare, 100);
    assert.equal(b.result.balanced, true);
  });

  it("covered assets sum value", () => {
    call("asset-add", ctxA, { name: "Honda Civic", kind: "vehicle", value: 22000 });
    call("asset-add", ctxA, { name: "Engagement ring", kind: "jewelry", value: 8000 });
    assert.equal(call("asset-list", ctxA, {}).result.totalValue, 30000);
  });

  it("asset-add refuses a policy the caller does not own", () => {
    const missing = call("asset-add", ctxA, { name: "Ring", policyId: "pol_missing" });
    assert.equal(missing.ok, false);
    assert.equal(missing.error, "policy not found");
    assert.equal(call("asset-list", ctxA, {}).result.assets.length, 0);
    const theirs = newPolicy(ctxB);
    const foreign = call("asset-add", ctxA, { name: "Ring", policyId: theirs.id });
    assert.equal(foreign.ok, false);
    assert.equal(foreign.error, "policy not found");
    const mine = newPolicy(ctxA);
    const ok = call("asset-add", ctxA, { name: "Ring", policyId: mine.id });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.asset.policyId, mine.id);
    const loose = call("asset-add", ctxA, { name: "Watch" });
    assert.equal(loose.ok, true);
    assert.equal(loose.result.asset.policyId, null);
  });
});

describe("insurance.id-card + summaries", () => {
  it("id-card returns policy essentials", () => {
    const p = newPolicy();
    const card = call("id-card", ctxA, { policyId: p.id });
    assert.equal(card.result.card.policyNumber, "POL-123");
    assert.equal(card.result.card.carrier, "Acme Insurance");
  });

  it("coverage-summary + dashboard aggregate", () => {
    newPolicy(ctxA, { annualPremium: 1200 });
    newPolicy(ctxA, { kind: "home", annualPremium: 800, policyNumber: "POL-999" });
    const cs = call("coverage-summary", ctxA, {});
    assert.equal(cs.result.activePolicies, 2);
    assert.equal(cs.result.totalAnnualPremium, 2000);
    const d = call("insurance-dashboard", ctxA, {});
    assert.equal(d.result.activePolicies, 2);
    assert.equal(d.result.annualPremium, 2000);
  });

  it("renewals-due flags soon-expiring policies", () => {
    const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    newPolicy(ctxA, { renewalDate: soon });
    assert.equal(call("renewals-due", ctxA, {}).result.count, 1);
  });
});

// ─── Inheritance-pact (death-insurance lens) parity backlog ────────────

describe("insurance.pact-write — multi-beneficiary split", () => {
  it("refuses a split that does not add to 100 instead of rewriting it", () => {
    const r = call("pact-write", ctxA, {
      beneficiaries: [
        { userId: "user_b", sharePct: 30 },
        { userId: "user_c", sharePct: 30 },
      ],
      payoutSparks: 1000,
      premiumSparks: 50,
      durationDays: 30,
    });
    assert.equal(r.ok, false);
    assert.match(r.message, /add up to 100/);
  });

  it("blocks self-pact (insured cannot be a beneficiary)", () => {
    const r = call("pact-write", ctxA, {
      beneficiaries: [{ userId: "user_a", sharePct: 100 }],
      payoutSparks: 500,
      premiumSparks: 50,
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /self_pact_blocked/);
  });

  it("rejects non-positive payout or premium", () => {
    assert.equal(
      call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 0, premiumSparks: 50 }).ok,
      false,
    );
    assert.equal(
      call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 0 }).ok,
      false,
    );
  });

  it("accepts single beneficiaryUserId fallback at 100%", () => {
    const r = call("pact-write", ctxA, {
      beneficiaryUserId: "user_b",
      payoutSparks: 200,
      premiumSparks: 20,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.pact.beneficiaries[0].sharePct, 100);
  });
});

describe("insurance.pact-list", () => {
  it("returns written and beneficiary-of buckets", () => {
    call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50 });
    const a = call("pact-list", ctxA, {});
    assert.equal(a.result.written.length, 1);
    assert.equal(a.result.beneficiaryOf.length, 0);
    const b = call("pact-list", ctxB, {});
    assert.equal(b.result.written.length, 0);
    assert.equal(b.result.beneficiaryOf.length, 1);
    assert.equal(b.result.beneficiaryOf[0].myShare.sharePct, 100);
  });
});

describe("insurance.pact-revoke", () => {
  it("revokes an active pact, rejects double revoke", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50 }).result.pact;
    assert.equal(call("pact-revoke", ctxA, { pactId: p.id }).ok, true);
    assert.equal(call("pact-revoke", ctxA, { pactId: p.id }).ok, false);
    assert.equal(call("pact-list", ctxA, {}).result.written[0].status, "revoked");
  });
});

describe("insurance.pact-renew + pact-set-auto-renew", () => {
  it("renew extends expiry and bumps renewCount", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50, durationDays: 10 }).result.pact;
    const beforeExpiry = p.expiresAt; // capture before renew mutates the shared object
    const r = call("pact-renew", ctxA, { pactId: p.id, durationDays: 20 });
    assert.equal(r.ok, true);
    assert.equal(r.result.pact.renewCount, 1);
    assert.ok(r.result.pact.expiresAt > beforeExpiry);
  });

  it("set-auto-renew toggles the flag", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50 }).result.pact;
    assert.equal(call("pact-set-auto-renew", ctxA, { pactId: p.id, autoRenew: true }).result.autoRenew, true);
    assert.equal(call("pact-set-auto-renew", ctxA, { pactId: p.id, autoRenew: false }).result.autoRenew, false);
  });
});

describe("insurance.pact-pay-premium + pact-premium-schedule", () => {
  it("recurring premium accumulates installments", () => {
    const p = call("pact-write", ctxA, {
      beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 25,
      premiumFrequency: "monthly",
    }).result.pact;
    assert.equal(p.premiumFrequency, "monthly");
    const pay = call("pact-pay-premium", ctxA, { pactId: p.id });
    assert.equal(pay.ok, true);
    assert.equal(pay.result.premiumPaidSparks, 25);
    assert.equal(pay.result.installments, 1);
    const sched = call("pact-premium-schedule", ctxA, { pactId: p.id });
    assert.equal(sched.result.premiumFrequency, "monthly");
    assert.equal(sched.result.intervalDays, 30);
  });

  it("rejects pay-premium on an upfront pact", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50 }).result.pact;
    assert.equal(call("pact-pay-premium", ctxA, { pactId: p.id }).ok, false);
  });
});

describe("insurance.pact-respond — acceptance handshake", () => {
  it("beneficiary accepts; allAccepted reflects it", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50 }).result.pact;
    const r = call("pact-respond", ctxB, { pactId: p.id, accept: true });
    assert.equal(r.ok, true);
    assert.equal(r.result.accepted, true);
    assert.equal(r.result.allAccepted, true);
  });

  it("non-beneficiary cannot respond", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50 }).result.pact;
    assert.equal(call("pact-respond", ctxA, { pactId: p.id, accept: true }).ok, false);
  });
});

describe("insurance.pact-record-payout + pact-payout-history", () => {
  it("fires only after the 24h arming window", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50, requireHandshake: false }).result.pact;
    // armsAt is 24h out — firing now must be blocked.
    assert.equal(call("pact-record-payout", ctxA, { pactId: p.id }).ok, false);
  });

  it("fires a past-armed pact and splits payout; history records it", () => {
    const p = call("pact-write", ctxA, {
      beneficiaries: [
        { userId: "user_b", sharePct: 60 },
        { userId: "user_c", sharePct: 40 },
      ],
      payoutSparks: 1000, premiumSparks: 50, requireHandshake: false,
    }).result.pact;
    // Backdate the arming guard so the payout can fire in-test.
    p.armsAt = Math.floor(Date.now() / 1000) - 10;
    const r = call("pact-record-payout", ctxA, { pactId: p.id, cause: "fell in raid" });
    assert.equal(r.ok, true);
    assert.equal(r.result.payout.splits.length, 2);
    assert.equal(r.result.payout.splits.reduce((a, s) => a + s.sparks, 0), 1000);
    const hist = call("pact-payout-history", ctxA, {});
    assert.equal(hist.result.paidOut.length, 1);
    assert.equal(hist.result.totalPaidOutSparks, 1000);
    const bHist = call("pact-payout-history", ctxB, {});
    assert.equal(bHist.result.received.length, 1);
    assert.equal(bHist.result.received[0].mySparks, 600);
  });

  it("blocks payout when handshake required and nobody accepted", () => {
    const p = call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50, requireHandshake: true }).result.pact;
    p.armsAt = Math.floor(Date.now() / 1000) - 10;
    assert.equal(call("pact-record-payout", ctxA, { pactId: p.id }).ok, false);
  });
});

describe("insurance.pact-notifications", () => {
  it("flags an expiring pact and a handshake request", () => {
    call("pact-write", ctxA, { beneficiaryUserId: "user_b", payoutSparks: 500, premiumSparks: 50, durationDays: 2 });
    const a = call("pact-notifications", ctxA, { windowDays: 7 });
    assert.equal(a.ok, true);
    assert.ok(a.result.notifications.some((n) => n.kind === "expiring"));
    const b = call("pact-notifications", ctxB, { windowDays: 7 });
    assert.ok(b.result.notifications.some((n) => n.kind === "handshake_request"));
  });
});

// ─── Agency-management feature-parity backlog ──────────────────────────

describe("insurance.carrier-* (#1 carrier rating / quote bridge)", () => {
  it("adds, lists, and deletes carriers scoped per user", () => {
    const c = call("carrier-add", ctxA, {
      name: "Acme Mutual", amBestRating: "A+", lines: ["auto", "home"],
      baseCommissionPct: 12, rateIndex: 0.9, claimsServiceScore: 8,
    });
    assert.equal(c.ok, true);
    assert.equal(call("carrier-list", ctxA, {}).result.carriers.length, 1);
    assert.equal(call("carrier-list", ctxB, {}).result.carriers.length, 0);
    assert.equal(call("carrier-delete", ctxA, { id: c.result.carrier.id }).ok, true);
    assert.equal(call("carrier-list", ctxA, {}).result.carriers.length, 0);
  });
  it("rejects carrier-add without a name", () => {
    assert.equal(call("carrier-add", ctxA, {}).ok, false);
  });
  it("carrier-rate ranks appointed carriers by computed premium", () => {
    call("carrier-add", ctxA, { name: "Cheap Co", lines: ["auto"], rateIndex: 0.8, baseCommissionPct: 10, claimsServiceScore: 6 });
    call("carrier-add", ctxA, { name: "Premium Co", lines: ["auto"], rateIndex: 1.3, baseCommissionPct: 15, amBestRating: "A", claimsServiceScore: 9 });
    const r = call("carrier-rate", ctxA, { line: "auto", basePremium: 1000, riskFactor: 1 });
    assert.equal(r.ok, true);
    assert.equal(r.result.quotes.length, 2);
    assert.equal(r.result.bestPrice.carrier, "Cheap Co");
    assert.ok(r.result.spread > 0);
    assert.ok(r.result.bestFit);
  });
  it("carrier-rate errors when no appointed carrier writes the line", () => {
    assert.equal(call("carrier-rate", ctxA, { line: "marine", basePremium: 500 }).ok, false);
    assert.equal(call("carrier-rate", ctxA, { line: "auto" }).ok, false);
  });
});

describe("insurance.renewal-pipeline-* (#2 renewal automation)", () => {
  it("builds a pipeline from soon-expiring active policies", () => {
    const soon = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    newPolicy(ctxA, { renewalDate: soon, annualPremium: 1200 });
    const r = call("renewal-pipeline-build", ctxA, { horizonDays: 90, defaultRateChangePct: 5 });
    assert.equal(r.ok, true);
    assert.equal(r.result.count, 1);
    assert.equal(r.result.pipeline[0].proposedPremium, 1260);
    assert.equal(call("renewal-pipeline-list", ctxA, {}).result.count, 1);
  });
  it("renewal-advance moves an item through stages", () => {
    const soon = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
    newPolicy(ctxA, { renewalDate: soon });
    const built = call("renewal-pipeline-build", ctxA, {});
    const id = built.result.pipeline[0].id;
    const adv = call("renewal-advance", ctxA, { id, stage: "quoted", proposedPremium: 1500 });
    assert.equal(adv.result.renewal.stage, "quoted");
    assert.equal(adv.result.renewal.proposedPremium, 1500);
    assert.equal(call("renewal-advance", ctxA, { id: "missing" }).ok, false);
  });
});

describe("insurance.fnol-* (#3 FNOL intake + adjuster routing)", () => {
  it("intakes a loss and routes by severity", () => {
    const r = call("fnol-intake", ctxA, {
      description: "Tree fell on insured roof during storm",
      lossType: "property", estimatedLoss: 40000, adjusters: ["Pat Adjuster", "Sam Adjuster"],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.fnol.severity, "large_loss");
    assert.equal(r.result.fnol.routedTo, "complex_claims");
    assert.ok(r.result.fnol.assignedAdjuster);
  });
  it("catastrophic routing when injuries reported", () => {
    const r = call("fnol-intake", ctxA, { description: "Multi-car collision with injuries", injuries: true });
    assert.equal(r.result.fnol.severity, "catastrophic");
    assert.equal(r.result.fnol.routedTo, "major_loss_unit");
  });
  it("fnol-list aggregates and fnol-update changes status", () => {
    const f = call("fnol-intake", ctxA, { description: "Minor windshield chip", estimatedLoss: 300 }).result.fnol;
    assert.equal(f.severity, "fast_track");
    const list = call("fnol-list", ctxA, {});
    assert.ok(list.result.count >= 1);
    const upd = call("fnol-update", ctxA, { id: f.id, status: "settled", reservesSet: 280 });
    assert.equal(upd.result.fnol.status, "settled");
    assert.equal(upd.result.fnol.reservesSet, 280);
    assert.equal(call("fnol-intake", ctxA, { description: "" }).ok, false);
  });
});

describe("insurance.statement-* (#4 commission reconciliation)", () => {
  it("imports a statement and reconciles against expected commission", () => {
    newPolicy(ctxA, { policyNumber: "POL-RC1", annualPremium: 1000 });
    const imp = call("statement-import", ctxA, {
      carrier: "Acme Mutual", period: "2026-05",
      lines: [
        { policyNumber: "POL-RC1", premium: 1000, commission: 100 },
        { policyNumber: "POL-UNKNOWN", premium: 500, commission: 50 },
      ],
    });
    assert.equal(imp.ok, true);
    assert.equal(imp.result.statement.lines.length, 2);
    const rec = call("statement-reconcile", ctxA, { statementId: imp.result.statement.id, expectedRatePct: 12 });
    assert.equal(rec.ok, true);
    // count fields and detail-row arrays are distinct keys (no collision)
    assert.equal(rec.result.matched, 1);
    assert.equal(rec.result.unmatched, 1);
    assert.equal(rec.result.matchedRows.length, 1);
    assert.equal(rec.result.unmatchedRows.length, 1);
    // expected = 1000 * 0.12 = 120; stated 100 => variance -20 (discrepancy)
    assert.equal(rec.result.discrepancies, 1);
    assert.equal(rec.result.discrepancyRows.length, 1);
    assert.equal(rec.result.matchedRows[0].variance, -20);
    // netVariance compares only matched lines (stated 100 vs expected 120)
    assert.equal(rec.result.netVariance, -20);
  });
  it("rejects empty statement and missing statement id", () => {
    assert.equal(call("statement-import", ctxA, { carrier: "X", lines: [] }).ok, false);
    assert.equal(call("statement-reconcile", ctxA, { statementId: "nope" }).ok, false);
    assert.equal(Array.isArray(call("statement-list", ctxA, {}).result.statements), true);
  });
});

describe("insurance.certificate-* (#5 ACORD / COI export)", () => {
  it("issues, lists, exports, and revokes a certificate", () => {
    const p = newPolicy(ctxA, { policyNumber: "POL-COI", kind: "umbrella", liabilityLimit: 1000000 });
    const c = call("certificate-issue", ctxA, {
      policyId: p.id, certificateHolder: "City of Concord", insuredName: "Acme LLC",
      formType: "ACORD_25", additionalInsured: true,
    });
    assert.equal(c.ok, true);
    assert.equal(c.result.certificate.formType, "ACORD_25");
    assert.equal(call("certificate-list", ctxA, {}).result.certificates.length, 1);
    const exp = call("certificate-export", ctxA, { id: c.result.certificate.id });
    assert.equal(exp.ok, true);
    assert.match(exp.result.text, /CERTIFICATE OF LIABILITY INSURANCE/);
    assert.match(exp.result.text, /City of Concord/);
    assert.equal(call("certificate-revoke", ctxA, { id: c.result.certificate.id }).result.revoked, true);
  });
  it("rejects issue without policy or holder", () => {
    assert.equal(call("certificate-issue", ctxA, { policyId: "missing", certificateHolder: "X" }).ok, false);
    const p = newPolicy();
    assert.equal(call("certificate-issue", ctxA, { policyId: p.id }).ok, false);
  });
});

describe("insurance.book-of-business + producer-leaderboard (#6)", () => {
  it("book-of-business computes line mix and metrics", () => {
    newPolicy(ctxA, { kind: "auto", annualPremium: 1200 });
    newPolicy(ctxA, { kind: "home", annualPremium: 800, policyNumber: "POL-BOB2" });
    const r = call("book-of-business", ctxA, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.activePolicies, 2);
    assert.equal(r.result.writtenPremium, 2000);
    assert.equal(r.result.topLine.kind, "auto");
    assert.equal(r.result.lineMix.length, 2);
  });
  it("producer-leaderboard ranks carriers by premium", () => {
    newPolicy(ctxA, { carrier: "Big Carrier", annualPremium: 3000 });
    newPolicy(ctxA, { carrier: "Small Carrier", annualPremium: 500, policyNumber: "POL-LB2" });
    const r = call("producer-leaderboard", ctxA, { dimension: "carrier", commissionRatePct: 10 });
    assert.equal(r.ok, true);
    assert.equal(r.result.leaderboard[0].name, "Big Carrier");
    assert.equal(r.result.leaderboard[0].rank, 1);
    assert.equal(r.result.totalEstCommission, 350);
  });
});

describe("insurance.esign-* + binder (#7 e-signature + binder)", () => {
  it("creates an envelope, collects signatures, and completes", () => {
    const e = call("esign-create", ctxA, {
      title: "Auto application", docType: "application",
      signers: [{ name: "Insured One", role: "applicant" }, { name: "Agent Two", role: "producer" }],
    });
    assert.equal(e.ok, true);
    assert.equal(e.result.envelope.status, "awaiting_signatures");
    assert.equal(e.result.envelope.delivered, false);
    // FIX-insurance-011 (contract change, disclosed): signing requires
    // each signer's own token from the create response — the displayed
    // name alone no longer signs.
    const tok = (name) => e.result.envelope.signers.find((s) => s.name === name).signToken;
    call("esign-sign", ctxA, { id: e.result.envelope.id, signerName: "Insured One", token: tok("Insured One") });
    const final = call("esign-sign", ctxA, { id: e.result.envelope.id, signerName: "Agent Two", token: tok("Agent Two") });
    assert.equal(final.result.status, "completed");
    assert.equal(call("esign-list", ctxA, {}).result.envelopes.length, 1);
  });
  it("binder issues only after the envelope is fully signed", () => {
    const e = call("esign-create", ctxA, {
      title: "Home application",
      signers: [{ name: "Solo Signer", role: "applicant" }],
    }).result.envelope;
    assert.equal(call("binder-issue", ctxA, { envelopeId: e.id }).ok, false);
    // FIX-insurance-011 (contract change, disclosed): signing requires
    // the signer's own token from the create response.
    call("esign-sign", ctxA, { id: e.id, signerName: "Solo Signer", token: e.signers[0].signToken });
    const b = call("binder-issue", ctxA, { envelopeId: e.id, termDays: 30, carrier: "Acme Mutual" });
    assert.equal(b.ok, true);
    assert.equal(b.result.binder.termDays, 30);
    // double issue is blocked
    assert.equal(call("binder-issue", ctxA, { envelopeId: e.id }).ok, false);
  });
  it("rejects esign-create without signers", () => {
    assert.equal(call("esign-create", ctxA, { title: "No signers" }).ok, false);
  });
});
