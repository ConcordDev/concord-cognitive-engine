// platform-001 (remainder legs, after the named failure verified cured) —
// (1) All page 2 rendered empty: the merged sidecar body IS the full
// candidate set, but dtu.list applied the single-body completeness check
// (offset must be 0), so any page past the first fell through to the
// in-process store whenever a row was excluded — on the REST-serving
// process that store holds only the genesis anchor (live: page 2 total
// 1, in-process). (2) The distribution counters read a different corpus:
// emergent scope.metrics resolved its viewer from actor.id/odId only
// (the REST ctx stamps neither, so signed-in viewers got corpus totals),
// and getScopeMetrics counted global/marketplace corpus-wide with a
// single-form local compare (live: Local 677 against the viewer's
// 34-row list). Pins: the metrics count the viewer's listable rows under
// the list's own rules with the completed form set; the form completion
// helper resolves both stampings; structural — the macro resolves the
// form set, and the merged page-completeness is not offset-bound.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { getScopeMetrics } from "../emergent/scope-separation.js";
import { completeViewerFormsFromUsers, viewerIdFormsFromCtx } from "../lib/dtu-read-access.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UUID = "a2350e41-6047-4fe6-ae25-0df7cabb40a9"; // builder10's account id

function fakeState(rows) {
  return { dtus: new Map(rows.map((d) => [d.id, d])) };
}

const corpus = [
  { id: "own_uuid", scope: "local", ownerId: UUID },                                  // viewer's, id-stamped
  { id: "own_name", scope: "local", ownerId: "builder10" },                           // viewer's, username-stamped
  { id: "ownerless_local", scope: "local" },                                          // ownerless: list shows it
  { id: "other_local", scope: "local", ownerId: "someoneelse" },                      // never the viewer's
  { id: "own_global", scope: "global", ownerId: UUID, visibility: "private" },        // own: always visible
  { id: "pub_global", scope: "global", ownerId: "someoneelse", meta: { visibility: "published" } },
  { id: "priv_global", scope: "global", ownerId: "someoneelse", visibility: "private" }, // hidden from viewer
  { id: "own_market", scope: "marketplace", ownerId: "builder10", visibility: "private" },
];

test("metrics count the viewer's listable rows per scope, under both id forms", () => {
  const m = getScopeMetrics(fakeState(corpus), { userId: "builder10", viewerForms: ["builder10", UUID] });
  assert.equal(m.localCount, 3);        // own_uuid + own_name + ownerless_local
  assert.equal(m.globalCount, 2);       // own_global + pub_global (priv_global excluded)
  assert.equal(m.marketplaceCount, 1);  // own_market
  assert.equal(m.localCount + m.globalCount + m.marketplaceCount, 6); // sums to the viewer's list total
  // Corpus totals stay available under scopeCounts, as labelled.
  assert.equal(m.scopeCounts.local, 4);
  assert.equal(m.scopeCounts.global, 3);
});

test("without a viewer, metrics keep the corpus behaviour for system callers", () => {
  const m = getScopeMetrics(fakeState(corpus), {});
  assert.equal(m.localCount, 4);
  assert.equal(m.globalCount, 3);
  assert.equal(m.marketplaceCount, 1);
});

test("form completion resolves the account row from a username-keyed user store", () => {
  const users = new Map([["builder10", { id: UUID, username: "builder10" }]]);
  assert.deepEqual(completeViewerFormsFromUsers(["builder10"], users), ["builder10", UUID]);
  assert.deepEqual(completeViewerFormsFromUsers([UUID], users), [UUID, "builder10"]);
  assert.deepEqual(completeViewerFormsFromUsers([], users), []);
  assert.deepEqual(completeViewerFormsFromUsers(["ghost"], users), ["ghost"]); // unresolved passes through
});

test("the REST-shaped ctx yields one form, and scope.metrics completes and passes the set", () => {
  assert.deepEqual(viewerIdFormsFromCtx({ actor: { userId: "builder10" } }), ["builder10"]);
  const src = readFileSync(join(__dirname, "..", "emergent", "index.js"), "utf8");
  const start = src.indexOf('register("emergent", "scope.metrics"');
  const block = src.slice(start, start + 700);
  assert.ok(block.includes("viewerIdFormsFromCtx(_ctx)"), "the macro resolves the ctx form set");
  assert.ok(block.includes("completeViewerFormsFromUsers("), "the macro completes the set from the user store");
  assert.ok(block.includes("getScopeMetrics(STATE, { userId, viewerForms })"), "the set reaches the metrics counter");
});

test("dtu.list does not offset-bind the merged body's completeness", () => {
  const src = readFileSync(join(__dirname, "..", "server.js"), "utf8");
  const listStart = src.indexOf('register("dtu", "list"');
  const listBlock = src.slice(listStart, src.indexOf('register("dtu"', listStart + 10));
  assert.ok(listBlock.includes("mergedForms ? true : sidecarCandidatePageIsComplete(r, offset)"),
    "a merged (full-set) body is complete at any offset; single bodies keep the offset-0 rule");
});
