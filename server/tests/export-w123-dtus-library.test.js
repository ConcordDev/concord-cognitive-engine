// MST-W1-23 — the dtus lens is the caller's DTU LIBRARY, and its export
// must carry the library. Premise (exercised live at f4f1f77ff, B6
// 2026-11-17): a caller owning DTUs minted by other lenses (meta.lens =
// physics / music) plus an untagged DTU got collectLensExport("dtus")
// total 0 — the DTU leg listed with domain:"dtus" and real mints never
// tag "dtus", so the domain filter emptied the library before the
// membership test ever ran. The stub below reproduces the REAL dtu.list
// semantics (owner filter for mine, then the real dtuMatchesDomain when
// a domain is passed), so this suite fails on the pre-fix exporter and
// passes on the fix. The non-happy paths (a stranger's DTU, a system
// row, a signed-out caller, an empty library) are held shut, and the
// per-lens leg is pinned unchanged: the library branch is dtus-only.

import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { collectLensExport } from "../lib/lens-export.js";
import { dtuMatchesDomain } from "../lib/art-dtu-filter.js";
import { dtuListedOwner } from "../lib/dtu-list-source.js";

const UID = "u-library-owner";
const OTHER = "u-someone-else";
const ctx = { actor: { userId: UID }, userId: UID };
const TS = "2026-11-12T00:00:00Z";

const DTUS = [
  { id: "d-phys", title: "Physics notes", ownerId: UID, createdAt: TS, updatedAt: TS, meta: { lens: "physics" } },
  { id: "d-music", title: "Music sketch", ownerId: UID, createdAt: TS, updatedAt: TS, meta: { lens: "music" } },
  { id: "d-plain", title: "Plain notes", ownerId: UID, createdAt: TS, updatedAt: TS },
  { id: "d-sys", title: "System row", ownerId: "system", createdAt: TS, updatedAt: TS, meta: { lens: "physics" } },
  { id: "d-other", title: "Not yours", ownerId: OTHER, createdAt: TS, updatedAt: TS, meta: { lens: "physics" } },
];

// Faithful stub of the real dtu.list macro: mine restricts to the
// caller's own (dtuListedOwner chain); a domain argument then narrows
// by the real dtuMatchesDomain. `leak` simulates a list that hands back
// rows it should not, to pin the export-side membership wall itself.
function makeRunMacro({ leak = false } = {}) {
  return async (domain, action, input = {}) => {
    if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
    if (domain === "dtu" && action === "list") {
      let rows = DTUS.slice();
      if (input.mine && !leak) rows = rows.filter((d) => dtuListedOwner(d) === UID);
      if (input.domain) rows = rows.filter((d) => dtuMatchesDomain(d, input.domain));
      return { ok: true, dtus: rows };
    }
    return { ok: false, error: "unexpected macro" };
  };
}

afterEach(() => { globalThis._concordSTATE = undefined; });

async function collect(domain, runMacro, c = ctx) {
  const out = await collectLensExport({ runMacro, domain, ctx: c, limit: 1000 });
  assert.equal(out.ok, true);
  return out;
}

describe("MST-W1-23: the dtus export carries the caller's library", () => {
  test("DTUs from every origin lens ride, plus the untagged one", async () => {
    globalThis._concordSTATE = {};
    const out = await collect("dtus", makeRunMacro());
    const ids = out.artifacts.map((r) => r.id).sort();
    assert.deepEqual(ids, ["d-music", "d-phys", "d-plain"]);
    assert.equal(out.sources.ownDtus, 3);
  });

  test("a stranger's DTU and a system row never ride, even if the list leaks them", async () => {
    globalThis._concordSTATE = {};
    const out = await collect("dtus", makeRunMacro({ leak: true }));
    const ids = out.artifacts.map((r) => r.id);
    assert.ok(!ids.includes("d-other"), "stranger's DTU rode the library export");
    assert.ok(!ids.includes("d-sys"), "system DTU rode the library export");
  });

  test("empty library is an honest zero, not an error", async () => {
    globalThis._concordSTATE = {};
    const out = await collect("dtus", makeRunMacro(), { actor: { userId: "u-empty" }, userId: "u-empty" });
    assert.equal(out.total, 0);
  });

  test("signed-out caller gets nothing", async () => {
    globalThis._concordSTATE = {};
    const out = await collect("dtus", makeRunMacro({ leak: true }), { actor: {}, userId: null });
    assert.equal(out.total, 0);
  });

  test("the per-lens leg is unchanged: physics carries only its own DTU", async () => {
    globalThis._concordSTATE = {};
    const out = await collect("physics", makeRunMacro());
    const ids = out.artifacts.map((r) => r.id);
    assert.deepEqual(ids, ["d-phys"]);
  });

  test("dtuBelongsInLibraryExport: owner chain, system excluded, ownerless falls", async () => {
    // Dynamic import so this case alone fails on the pre-fix module
    // (which has no library membership test) while the behaviour cases
    // above still run and fail on their own merits there.
    const { dtuBelongsInLibraryExport } = await import("../lib/lens-export.js");
    assert.equal(typeof dtuBelongsInLibraryExport, "function");
    assert.equal(dtuBelongsInLibraryExport({ id: "x", ownerId: UID }, UID), true);
    assert.equal(dtuBelongsInLibraryExport({ id: "x", ownerId: OTHER }, UID), false);
    assert.equal(dtuBelongsInLibraryExport({ id: "x", ownerId: "system" }, UID), false);
    assert.equal(dtuBelongsInLibraryExport({ id: "x" }, UID), false);
    assert.equal(dtuBelongsInLibraryExport({ id: "x", ownerId: UID }, null), false);
    assert.equal(dtuBelongsInLibraryExport({ id: "x", meta: { ownerId: UID } }, UID), true);
  });
});
