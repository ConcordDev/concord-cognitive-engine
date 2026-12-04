// The owner-only switch: CONCORD_CODE_OWNER_PREVIEW + FOUNDER_USER_ID turn Concord Code
// on for that one account and nobody else. Fails on main (codeFlagFor does not exist).
import { test } from "node:test";
import assert from "node:assert/strict";
import { codeFlag, codeFlagFor, codeFlagForAnyone, ownerPreviewUserId, CODE_FLAG_NAMES } from "../../lib/concord-code/flags.js";

const OWNER = "u_owner";
const preview = { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: OWNER };

test("everything is off by default, for the owner too", () => {
  for (const n of CODE_FLAG_NAMES) {
    assert.equal(codeFlagFor(n, OWNER, {}), false, n);
    assert.equal(codeFlagForAnyone(n, {}), false, n);
  }
  assert.equal(ownerPreviewUserId({}), null);
});

test("the preview turns the request flags on for the owner only", () => {
  for (const n of ["PIPELINE", "PLANNER", "LANES", "REVERIFY", "RUNNER", "MEMORY_PRIVATE", "METRICS"]) {
    assert.equal(codeFlagFor(n, OWNER, preview), true, n);
    assert.equal(codeFlagFor(n, "u_someone_else", preview), false, n);
    assert.equal(codeFlagFor(n, null, preview), false, n);
    assert.equal(codeFlag(n, preview), false, `${n} stays off for everyone`);
    assert.equal(codeFlagForAnyone(n, preview), true, n);
  }
});

test("the preview never loads the boot-wide seed memory", () => {
  assert.equal(codeFlagFor("MEMORY_SEED", OWNER, preview), false);
  assert.equal(codeFlagForAnyone("MEMORY_SEED", preview), false);
});

test("the preview needs both variables and a real owner id", () => {
  assert.equal(codeFlagFor("PIPELINE", OWNER, { CONCORD_CODE_OWNER_PREVIEW: "1" }), false);
  assert.equal(codeFlagFor("PIPELINE", OWNER, { FOUNDER_USER_ID: OWNER }), false);
  for (const bad of ["", "anon", "system", "concord_system", "oracle_system", "  "]) {
    const env = { CONCORD_CODE_OWNER_PREVIEW: "on", FOUNDER_USER_ID: bad };
    assert.equal(ownerPreviewUserId(env), null, JSON.stringify(bad));
    assert.equal(codeFlagFor("PIPELINE", bad, env), false, JSON.stringify(bad));
  }
  assert.equal(codeFlagFor("PIPELINE", OWNER, { CONCORD_CODE_OWNER_PREVIEW: "0", FOUNDER_USER_ID: OWNER }), false);
});

test("a flag on for everyone is on for every signed-in user, preview or not", () => {
  const env = { CONCORD_CODE_PIPELINE: "1" };
  assert.equal(codeFlagFor("PIPELINE", "anyone", env), true);
  assert.equal(codeFlagFor("PLANNER", "anyone", env), false);
});

test("user ids compare as strings", () => {
  assert.equal(codeFlagFor("PIPELINE", 42, { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "42" }), true);
});
