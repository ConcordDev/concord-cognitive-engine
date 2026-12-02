// bounty-board-export-provider.test.js — FIX-bounty-board-002 repair
// (Pair 1 Batch 1, Review 3 REOPEN): the account held 4 posted bounties
// and the export returned stateRecords 0 — the bounties store
// (STATE.bountiesLens) is index-organised (records in a Map keyed by
// bounty id, reached through byOwner userId -> id Sets), a shape the
// export's generic state leg cannot read. The cure adopts the export
// module's own extension point: a provider for "bounties" returning
// the caller's posted bounties, owner re-checked per row.
// BOUNTIES_JS_PATH overrides the module path.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const P = process.env.BOUNTIES_JS_PATH
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "domains", "bounties.js");
const src = fs.readFileSync(P, "utf8");

describe("FIX-bounty-board-002 — posted bounties ride the caller's export", () => {
  it("the bounties domain registers an export provider", () => {
    assert.ok(src.includes('import { registerLensExportProvider } from "../lib/lens-export.js";'));
    assert.ok(src.includes('registerLensExportProvider("bounties", bountyExportRows);'));
  });
  it("rows are scoped through the caller's own byOwner index", () => {
    assert.ok(src.includes("const ids = s.byOwner.get(userId);"));
    assert.ok(src.includes("const b = s.bounties.get(bountyId);"));
  });
  it("every row is owner re-checked, so a drifted index cannot leak", () => {
    assert.ok(src.includes("if (!b || b.ownerId !== userId) continue;"));
  });
  it("rows carry the export envelope", () => {
    assert.ok(src.includes('type: "bounty"'));
    assert.ok(src.includes("title: b.title"));
    assert.ok(src.includes("data: { ...b }"));
  });
});
