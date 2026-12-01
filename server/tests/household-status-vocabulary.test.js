// NT-household-instant_create-050 — the household lens writes artifacts with
// its own status vocabulary (planned/active/overdue/completed), but the
// household domain rule admitted only draft/pending/in-progress/completed/
// archived, so every create from the lens failed with 422
// 'Invalid status "planned" for domain "household"'. The rule now admits the
// lens vocabulary alongside the legacy one, with free transitions.
//
// Run: node --test server/tests/household-status-vocabulary.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN_RULES, validateArtifact, getValidTransitions } from "../lib/domain-logic.js";
import { EXTENDED_DOMAIN_RULES } from "../lib/domain-logic-extended.js";

// Mirror the server.js startup merge.
for (const [k, v] of EXTENDED_DOMAIN_RULES) {
  if (!DOMAIN_RULES.has(k)) DOMAIN_RULES.set(k, v);
}

const LENS_STATUSES = ["planned", "active", "overdue", "completed"];
const LEGACY_STATUSES = ["draft", "pending", "in-progress", "archived"];

test("every status the household lens can send validates", () => {
  for (const status of LENS_STATUSES) {
    const r = validateArtifact("household", "task", { title: "x" }, { status });
    assert.equal(r.ok, true, `status ${status} should validate, got: ${r.errors.join("; ")}`);
  }
});

test("the lens's default create status 'planned' validates (the live 422 case)", () => {
  const r = validateArtifact("household", "task", { title: "CB1451 Walker Member" }, { status: "planned" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
});

test("legacy generic statuses still validate (no regression for stored artifacts)", () => {
  for (const status of LEGACY_STATUSES) {
    const r = validateArtifact("household", "task", { title: "x" }, { status });
    assert.equal(r.ok, true, `legacy status ${status} should still validate`);
  }
});

test("a nonsense status is still refused", () => {
  const r = validateArtifact("household", "task", { title: "x" }, { status: "bogus-state" });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /Invalid status "bogus-state" for domain "household"/);
});

test("the lens's status toggles are valid transitions", () => {
  // HouseholdHome toggles completed -> active and active -> completed, and
  // its dropdown can move an item to any other lens status.
  for (const from of LENS_STATUSES) {
    const next = getValidTransitions("household", from);
    for (const to of LENS_STATUSES) {
      if (to !== from) assert.ok(next.includes(to), `${from} -> ${to} should be a valid transition`);
    }
  }
});

test("other domains' rules are untouched (spot check: import)", () => {
  const r = validateArtifact("import", "import-job", {}, { status: "planned" });
  assert.equal(r.ok, false, "the import domain must still refuse 'planned'");
});
