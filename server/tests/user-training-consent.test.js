// Per-user training consent: default no, explicit yes only, policy-versioned,
// scoped to the repair brain and coding work. Migration 528.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up528 } from "../migrations/528_user_training_consent.js";
import {
  CONSENT_QUESTION, CONSENT_POLICY_VERSION, getTrainingConsent, hasTrainingConsent,
  setTrainingConsent, inConsentScope,
} from "../lib/brain-training/user-consent.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up528(db); });

describe("training consent", () => {
  it("defaults to no and not asked", () => {
    assert.deepEqual(getTrainingConsent(db, "u1"), { asked: false, choice: "no", version: CONSENT_POLICY_VERSION });
    assert.equal(hasTrainingConsent(db, "u1"), false);
    assert.equal(CONSENT_QUESTION.defaultChoice, "no");
  });

  it("the question states never sold and repair/coding only", () => {
    assert.match(CONSENT_QUESTION.body, /never sold/i);
    assert.match(CONSENT_QUESTION.body, /repair brain/i);
    assert.match(CONSENT_QUESTION.body, /coding/i);
    assert.match(CONSENT_QUESTION.body, /redacted/i);
  });

  it("records yes and no; no is asked", () => {
    assert.equal(setTrainingConsent(db, "u1", "yes").ok, true);
    assert.equal(hasTrainingConsent(db, "u1"), true);
    assert.equal(setTrainingConsent(db, "u1", "no").ok, true);
    assert.deepEqual(getTrainingConsent(db, "u1"), { asked: true, choice: "no", version: CONSENT_POLICY_VERSION });
  });

  it("refuses bad choices and anonymous users", () => {
    assert.deepEqual(setTrainingConsent(db, "u1", "maybe"), { ok: false, reason: "invalid_choice" });
    assert.deepEqual(setTrainingConsent(db, "anonymous", "yes"), { ok: false, reason: "requires_account" });
    assert.deepEqual(setTrainingConsent(db, null, "yes"), { ok: false, reason: "requires_account" });
    assert.equal(db.prepare("SELECT COUNT(*) c FROM user_training_consent").get().c, 0);
  });

  it("a yes to an older policy version counts as not asked", () => {
    db.prepare("INSERT INTO user_training_consent (user_id, choice, policy_version) VALUES ('u1','yes',?)").run(CONSENT_POLICY_VERSION - 1);
    assert.equal(hasTrainingConsent(db, "u1"), false);
    assert.equal(getTrainingConsent(db, "u1").asked, false);
  });

  it("without the table it fails closed to no", () => {
    const bare = new Database(":memory:");
    assert.equal(hasTrainingConsent(bare, "u1"), false);
    assert.deepEqual(setTrainingConsent(bare, "u1", "yes"), { ok: false, reason: "consent_unavailable" });
  });

  it("scope: repair brain and coding domains only", () => {
    assert.equal(inConsentScope("repair", null), true);
    for (const d of ["code", "coding", "concord-code", "code.run", "repair", "debug"]) assert.equal(inConsentScope("conscious", d), true, d);
    for (const d of ["chat", "healthcare", "codex-lore", "music", "", null]) assert.equal(inConsentScope("conscious", d), false, String(d));
  });
});

describe("settings.trainingConsent / settings.setTrainingConsent", () => {
  async function macros() {
    const { default: registerSettingsActions } = await import("../domains/settings.js");
    const m = new Map();
    registerSettingsActions((d, n, fn) => m.set(`${d}.${n}`, fn));
    return (name, ctx, params = {}) => m.get(`settings.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
  }
  const ctx = (userId) => ({ db, actor: { userId }, userId });

  it("shows the question with default no, then records the answer per user", async () => {
    const call = await macros();
    const r0 = call("trainingConsent", ctx("u1"));
    assert.equal(r0.ok, true);
    assert.equal(r0.result.asked, false);
    assert.equal(r0.result.choice, "no");
    assert.equal(r0.result.question.defaultChoice, "no");
    assert.equal(r0.result.account, true);
    assert.equal(call("trainingConsent", { db }).result.account, false, "anonymous: do not ask");
    assert.deepEqual(call("setTrainingConsent", ctx("u1"), { choice: "yes" }), { ok: true, result: { choice: "yes", removed: 0 } });
    assert.equal(call("trainingConsent", ctx("u1")).result.choice, "yes");
    assert.equal(call("trainingConsent", ctx("u2")).result.choice, "no", "one user's yes is not another's");
  });

  it("anonymous callers and bad choices are refused", async () => {
    const call = await macros();
    assert.deepEqual(call("setTrainingConsent", { db }, { choice: "yes" }), { ok: false, error: "requires_account" });
    assert.deepEqual(call("setTrainingConsent", ctx("u1"), { choice: "sure" }), { ok: false, error: "invalid_choice" });
  });
});
