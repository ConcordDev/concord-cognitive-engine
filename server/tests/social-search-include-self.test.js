// server/tests/social-search-include-self.test.js
//
// FIX-forestry-009 (CB-1451 W2): searchUsersByPrefix serves both @mention
// autocomplete (the viewer must NOT be offered themselves) and DM
// recipient picking (the viewer must be FINDABLE, rendered as self). The
// adopted fix is an opt-in includeSelf parameter, default off:
//   - default: the viewer's own row is excluded (autocomplete unchanged);
//   - includeSelf: the viewer's own matching row is returned, marked
//     isSelf, and only ever to its owner;
//   - a non-matching prefix adds nothing either way.
//
// Pristine control: on the pre-fix social-layer.js the includeSelf legs
// fail — the self row never comes back.

import test from "node:test";
import assert from "node:assert/strict";
import { searchUsersByPrefix, upsertProfile } from "../emergent/social-layer.js";

function freshState() {
  const STATE = {};
  upsertProfile(STATE, "u_tester", { displayName: "Tester Pine", isPublic: true });
  upsertProfile(STATE, "u_other", { displayName: "Testa Rosa", isPublic: true });
  upsertProfile(STATE, "u_private_self", { displayName: "Privata Self", isPublic: false });
  return STATE;
}

test("default search excludes the viewer's own row (mention autocomplete unchanged)", () => {
  const STATE = freshState();
  const r = searchUsersByPrefix(STATE, "test", "u_tester");
  assert.equal(r.ok, true);
  const ids = r.results.map((x) => x.userId);
  assert.ok(ids.includes("u_other"), `other matches still listed: ${ids}`);
  assert.ok(!ids.includes("u_tester"), "self must not be offered by default");
  assert.ok(r.results.every((x) => x.isSelf === false), "no row is marked self by default");
});

test("includeSelf returns the viewer's own matching row, marked isSelf", () => {
  const STATE = freshState();
  const r = searchUsersByPrefix(STATE, "tester", "u_tester", 10, { includeSelf: true });
  const self = r.results.find((x) => x.userId === "u_tester");
  assert.ok(self, `self row present: ${JSON.stringify(r.results)}`);
  assert.equal(self.isSelf, true);
  assert.equal(self.displayName, "Tester Pine");
});

test("includeSelf with a non-matching prefix adds nothing", () => {
  const STATE = freshState();
  const r = searchUsersByPrefix(STATE, "zzz", "u_tester", 10, { includeSelf: true });
  assert.deepEqual(r.results, []);
});

test("includeSelf returns the self row even when the own profile is not public (it only goes to its owner)", () => {
  const STATE = freshState();
  const r = searchUsersByPrefix(STATE, "privata", "u_private_self", 10, { includeSelf: true });
  const self = r.results.find((x) => x.userId === "u_private_self");
  assert.ok(self, "own non-public profile is findable by its owner with includeSelf");
  assert.equal(self.isSelf, true);
  const rDefault = searchUsersByPrefix(STATE, "privata", "u_private_self");
  assert.ok(!rDefault.results.some((x) => x.userId === "u_private_self"), "default still excludes it");
});
