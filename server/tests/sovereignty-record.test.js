// sovereignty-record.test.js
// Pair 2 Batch 1 — Lock F1 + F3 + F4 (the one-record repairs).
//
// F1: the sovereignty routes read/wrote AUTH.users, an in-memory map
// the DB-backed server never loads — setup/preferences 404'd for
// every pre-existing account and status served defaults forever. The
// record now lives on the persisted platform record (STATE.users),
// read/written through lib/sovereignty-record.js.
//
// F3: the audit ran a nonexistent macro and fell back to hardcoded
// environment probes, failing deterministically beside a monitor
// showing 9/9. The audit's checks now derive from the ethos
// invariant list itself — the monitor's own source.
//
// F4: lockStatusSummary is the payload of the new lock.status macro —
// the lens's displayed numbers (9 enforced, 70% threshold) in
// machine-readable form.
//
// Run: node --test server/tests/sovereignty-record.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  readSovereignty,
  writeSovereignty,
  auditChecksFromInvariants,
  lockStatusSummary,
  SOVEREIGNTY_LOCK_THRESHOLD_PCT,
} from "../lib/sovereignty-record.js";

const fakeState = () => ({ users: new Map() });
const ethos = (overrides = {}) => [
  { id: "local-first-default", name: "LOCAL_FIRST_DEFAULT", status: "enforced", description: "Local first" },
  { id: "no-telemetry", name: "NO_TELEMETRY", status: "enforced", description: "No telemetry" },
  { id: "cloud-llm-opt-in-only", name: "CLOUD_LLM_OPT_IN_ONLY", status: "enforced", description: "Opt-in only" },
].map((inv) => ({ ...inv, ...(overrides[inv.id] || {}) }));

describe("F1 — the record lives where the platform persists it", () => {
  it("an account absent from every map reads defaults, not an error", () => {
    const rec = readSovereignty(fakeState(), new Map(), "user-db-only");
    assert.equal(rec.globalAssistConsent, "ask");
    assert.equal(rec.setupCompleted, false);
  });

  it("a write for a DB-only account lands on STATE.users and reads back", () => {
    const state = fakeState();
    const auth = new Map(); // the F1 condition: not in AUTH.users at all
    writeSovereignty(state, auth, "user-db-only", {
      mode: "empty", selectedDomains: [], globalAssistConsent: "never", setupCompleted: true,
    });
    assert.equal(state.users.get("user-db-only").sovereignty.globalAssistConsent, "never");
    const back = readSovereignty(state, auth, "user-db-only");
    assert.equal(back.globalAssistConsent, "never");
    assert.equal(back.setupCompleted, true);
  });

  it("a preference change round-trips: write 'never', read 'never'", () => {
    const state = fakeState();
    const auth = new Map();
    const before = readSovereignty(state, auth, "u1");
    writeSovereignty(state, auth, "u1", { ...before, globalAssistConsent: "never" });
    assert.equal(readSovereignty(state, auth, "u1").globalAssistConsent, "never");
  });

  it("the persisted record wins over a stale legacy mirror; legacy alone still reads", () => {
    const state = fakeState();
    const auth = new Map([["u2", { sovereignty: { mode: null, selectedDomains: [], globalAssistConsent: "ask", setupCompleted: false } }]]);
    assert.equal(readSovereignty(state, auth, "u2").globalAssistConsent, "ask"); // legacy fallback
    writeSovereignty(state, auth, "u2", { mode: null, selectedDomains: [], globalAssistConsent: "always_temp", setupCompleted: false });
    assert.equal(readSovereignty(state, auth, "u2").globalAssistConsent, "always_temp"); // platform record
    assert.equal(auth.get("u2").sovereignty.globalAssistConsent, "always_temp"); // mirror kept in step
  });
});

describe("F3 — the audit derives from the monitor's own record", () => {
  it("a fully-enforced list passes whole", () => {
    const checks = auditChecksFromInvariants(ethos());
    assert.equal(checks.length, 3);
    assert.ok(checks.every((c) => c.passed));
  });

  it("a violated invariant fails BY ITS OWN NAME — the name the monitor shows", () => {
    const checks = auditChecksFromInvariants(ethos({ "no-telemetry": { status: "violated" } }));
    const failed = checks.filter((c) => !c.passed).map((c) => c.name);
    assert.deepEqual(failed, ["no_telemetry"]);
  });

  it("no environment-probe check names survive in the derivation", () => {
    const names = auditChecksFromInvariants(ethos()).map((c) => c.name);
    assert.ok(!names.includes("cloud_opt_in"));
    assert.ok(!names.includes("encryption_at_rest"));
  });
});

describe("F4 — lock.status states the lens's displayed numbers", () => {
  it("9/9 enforced reads enforced 9, rate 100, threshold 70", () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `inv-${i}`, name: `INV_${i}`, status: "enforced", description: "" }));
    const s = lockStatusSummary(nine, { mode: null, globalAssistConsent: "ask", setupCompleted: false });
    assert.equal(s.enforced, 9);
    assert.equal(s.totalInvariants, 9);
    assert.equal(s.enforcementRatePct, 100);
    assert.equal(s.lockThresholdPct, 70);
    assert.equal(SOVEREIGNTY_LOCK_THRESHOLD_PCT, 70);
    assert.equal(s.aboveThreshold, true);
  });
});

describe("wiring — server.js routes use the one record (source-level)", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "server.js"), "utf8");

  it("the audit route derives from ethosInvariantsList and carries no env-probe fallback", () => {
    assert.ok(src.includes("auditChecksFromInvariants(ethosInvariantsList())"));
    assert.ok(!src.includes('runMacro("audit", "run", input'));
    assert.ok(!src.includes('name: "encryption_at_rest", passed: Boolean(process.env.ENCRYPTION_KEY)'));
  });

  it("the preferences handler checks existence against AuthDB, not the unloaded map", () => {
    const at = src.indexOf('app.put("/api/sovereignty/preferences"');
    assert.ok(at > -1);
    const handler = src.slice(at, at + 1600);
    assert.ok(handler.includes("AuthDB.getUser(userId)"));
    assert.ok(!handler.includes("AUTH.users.get(userId)"));
  });

  it("lock.status is registered as a macro", () => {
    assert.ok(src.includes('register("lock", "status"'));
  });
});
