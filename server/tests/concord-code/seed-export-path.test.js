// SEC-export check for the Concord Code seed (CC-MEM-02/04 gate, SEED-REVIEW.md).
// The public lens-mirror path is syncDTUToLensArtifacts (server.js): it copies a
// public/published/marketplace DTU into STATE.lensArtifacts as a system-visible
// `dtu-auto-sync` artifact, the HV-03 leak shape. Seed records must never reach it.
// These pins hold the three walls that keep them out today. They are guards on
// current code, not a fix: they pass on main and fail if a wall is removed.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPatternMemory, SEED_OWNER } from "../../lib/concord-code/memory.js";
import { dtuBelongsInLensExport } from "../../lib/lens-export.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(here, "..", "..", rel), "utf8");
const SEED = [{ ticket_id: "FIX-x-001", title: "t", fix_note: "The total ignored qty; now multiplies price by qty.", signature: "s1" }];

describe("seed DTUs vs the public lens-mirror path", () => {
  let prev;
  beforeEach(() => { prev = globalThis._concordSTATE; globalThis._concordSTATE = { dtus: new Map(), lensArtifacts: new Map() }; });
  afterEach(() => { globalThis._concordSTATE = prev; });

  test("wall 1: loading the seed writes no DTU and no lens artifact; it lives only in the pattern memory", () => {
    const mem = createPatternMemory();
    assert.equal(mem.loadSeed(SEED, { signedOff: false }).ok, false, "an unsigned seed does not load at all");
    assert.equal(mem.loadSeed(SEED, { signedOff: true }).loaded, 1);
    assert.equal(globalThis._concordSTATE.dtus.size, 0);
    assert.equal(globalThis._concordSTATE.lensArtifacts.size, 0);
    const src = read("lib/concord-code/memory.js");
    for (const banned of ["_concordSTATE", "lensArtifacts", "syncDTUToLensArtifacts", "STATE.dtus", "\"dtu\", \"create\"", "createDTU"]) {
      assert.equal(src.includes(banned), false, `memory.js must not reference ${banned}`);
    }
  });

  test("wall 2: the mirror skips anything not public/published/marketplace, and anything without an owner", () => {
    const src = read("server.js");
    const start = src.indexOf("function syncDTUToLensArtifacts(dtu)");
    assert.ok(start > 0, "syncDTUToLensArtifacts is where the pin expects it");
    const body = src.slice(start, src.indexOf("createdFrom: \"dtu-auto-sync\"", start));
    assert.match(body, /vis === "internal"/);
    assert.match(body, /if \(vis !== "public" && vis !== "published" && vis !== "marketplace"\) return 0;/);
    assert.match(body, /if \(!ownerId\) return 0;/);
  });

  test("wall 3: even a seed-owned DTU never rides a member's lens export", () => {
    const seedDtu = { id: "seed:FIX-x-001", title: "t", ownerId: SEED_OWNER, meta: { visibility: "public" } };
    for (const caller of ["u1", "admin", "system"]) assert.equal(dtuBelongsInLensExport(seedDtu, "code", caller), false, caller);
  });
});
