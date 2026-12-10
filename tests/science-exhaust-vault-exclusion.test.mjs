// FIX-science-003 pin: creating one Science experiment raised My vault
// from 101 to 102 with exactly one new DTU, "Lens:science create
// Experiment", still present after the probe record was deleted (Review 3
// FAILING, dossier 7252, live 95687a6b, run 2026-12-06 06:16 ET; defect
// class: silent-wrong-answers). The exclusion already existed in
// server/lib/dtu-list-source.js (lens_exhaust in LIST_HIDDEN_KINDS) but
// nothing called it, so the Binder vault counted the exhaust row. The cure
// wires it into visibleTo() in server/domains/dtus-binder.js, the single
// read path behind shelf-facets and shelf-browse. Per the standing
// FIX-science-003 design the exhaust stays in the store, linked from its
// artifact and reachable via dtu.search — it just stops counting in the
// vault, so no delete-cleanup is built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dtuExcludedFromUserList } from "../server/lib/dtu-list-source.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const binder = readFileSync(
  path.join(root, "server/domains/dtus-binder.js"),
  "utf8",
);

test("the exhaust shape the science create emits is excluded from user lists", () => {
  // The exact shape _lensEmitDTU writes for one artifact create
  // (server/tests/dtu-list-source.test.js).
  const exhaust = {
    tier: "regular",
    title: "Lens:science create Experiment",
    machine: { kind: "lens_exhaust", domain: "science", action: "create", artifactType: "Experiment", artifactId: "lart_1" },
    tags: ["lens:science", "artifact:Experiment", "action:create"],
  };
  assert.equal(dtuExcludedFromUserList(exhaust), true);
});

test("a record the person actually saved stays listed", () => {
  assert.equal(
    dtuExcludedFromUserList({ tier: "regular", machine: { kind: "note" }, tags: ["lens:science"] }),
    false,
  );
});

test("the Binder imports the exclusion and applies it in visibleTo", () => {
  assert.match(
    binder,
    /import \{ dtuListedOwner, dtuExcludedFromUserList \} from "\.\.\/lib\/dtu-list-source\.js";/,
  );
  const start = binder.indexOf("function visibleTo(viewer) {");
  assert.notEqual(start, -1);
  const body = binder.slice(start, binder.indexOf("function termsOf", start));
  assert.match(body, /const base = raw\.filter\(\(d\) => !dtuExcludedFromUserList\(d\)\);/);
});

test("the exclusion runs before the published-extra merge", () => {
  const start = binder.indexOf("function visibleTo(viewer) {");
  assert.notEqual(start, -1);
  const body = binder.slice(start, binder.indexOf("function termsOf", start));
  const filterAt = body.indexOf("dtuExcludedFromUserList");
  const mergeAt = body.indexOf("const extra = []");
  assert.ok(filterAt !== -1 && mergeAt !== -1 && filterAt < mergeAt);
});
