// platform-001 (leg 2, second reopening) — B4's summary: "filter
// membership, list membership, and the counters are still computed
// three different ways." Three divergences, three cures:
// (1) The Marketplace filter (emergent scope.listByScope) applied NO
// visibility gate — a stranger's private marketplace row was listed to
// every viewer while the All list hid it; its viewer resolution also
// read actor.id/odId only, which the REST ctx never stamps. The lister
// now takes the completed form set and applies the other lists' rules.
// (2) The All list (sidecar) admitted a stranger's local row flagged
// public (a system-owned consolidated local DTU rendered in All but in
// no filter), and its local filter admitted marketplace-scoped rows
// (their level maps to 0). dtu.list now applies payload-scope parity
// to sidecar results.
// (3) The counters were store-side counts — a second derivation of the
// gate. scope.metrics now reads the viewer's counts from the list
// macros' own totals (helpers.runMacro, wired at emergent init), with
// the store-side counts kept as the fallback.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { listDtusByScope } from "../emergent/scope-separation.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UUID = "a2350e41-6047-4fe6-ae25-0df7cabb40a9"; // builder10's account id
const FORMS = ["builder10", UUID];

function fakeState(rows) {
  return { dtus: new Map(rows.map((d) => [d.id, d])) };
}

const rows = [
  { id: "mkt_own", scope: "marketplace", ownerId: "builder10", visibility: "private" },
  { id: "mkt_pub", scope: "marketplace", ownerId: "someoneelse", meta: { visibility: "published" } },
  { id: "mkt_priv", scope: "marketplace", ownerId: "someoneelse", visibility: "private" },
  { id: "loc_uuid", scope: "local", ownerId: UUID },
  { id: "loc_name", scope: "local", author: "builder10" },
  { id: "loc_other", scope: "local", ownerId: "someoneelse" },
  { id: "loc_open", scope: "local" },
];

test("the marketplace lister gates strangers' private rows and keeps own + published", () => {
  const r = listDtusByScope(fakeState(rows), "marketplace", { userId: "builder10", viewerForms: FORMS });
  assert.deepEqual(r.dtus.map((d) => d.id).sort(), ["mkt_own", "mkt_pub"]);
  assert.equal(r.total, 2);
});

test("the local lister matches ownership under any form and the full owner chain", () => {
  const r = listDtusByScope(fakeState(rows), "local", { userId: "builder10", viewerForms: FORMS });
  assert.deepEqual(r.dtus.map((d) => d.id).sort(), ["loc_name", "loc_open", "loc_uuid"]);
});

test("with no viewer resolved, the lister keeps the historical ungated behaviour", () => {
  const r = listDtusByScope(fakeState(rows), "marketplace", {});
  assert.equal(r.total, 3);
});

test("dtu.list applies payload-scope parity to sidecar results", () => {
  const src = readFileSync(join(__dirname, "..", "server.js"), "utf8");
  const listStart = src.indexOf('register("dtu", "list"');
  const listBlock = src.slice(listStart, src.indexOf('register("dtu"', listStart + 10));
  assert.ok(listBlock.includes('effScope === "local" && owner && !parityForms.includes(owner)'),
    "a stranger's local row is dropped from sidecar results");
  assert.ok(listBlock.includes('scopeFilter === "local" && effScope === "marketplace"'),
    "marketplace-scoped rows are dropped from local-scope results");
  assert.ok(src.includes("runMacro,\n    },\n  };\n  const emergentResult = initEmergent(emergentCtx);"),
    "the emergent init receives the macro dispatcher for the counters derivation");
});

test("scope.metrics derives the viewer counts from the list totals", () => {
  const src = readFileSync(join(__dirname, "..", "emergent", "index.js"), "utf8");
  const start = src.indexOf('register("emergent", "scope.metrics"');
  const block = src.slice(start, start + 2200);
  assert.ok(block.includes('runMacro("dtu", "list", { scope: "local", limit: 1, offset: 0 }, _ctx)'), "local count from the list macro");
  assert.ok(block.includes('runMacro("dtu", "list", { scope: "global", limit: 1, offset: 0 }, _ctx)'), "global count from the list macro");
  assert.ok(block.includes('countsSource: "list"'), "list-derived counts are labelled");
  const lbStart = src.indexOf('register("emergent", "scope.listByScope"');
  const lbBlock = src.slice(lbStart, lbStart + 800);
  assert.ok(lbBlock.includes("viewerForms"), "listByScope resolves the completed form set");
});
