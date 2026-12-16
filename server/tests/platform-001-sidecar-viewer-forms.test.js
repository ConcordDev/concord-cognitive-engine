// FIX-platform-001-remainder pin — the sidecar leg of the id-form genus.
// Live repro (2026-12-02, builder10, on live bd3f551edb): a DTU created via
// POST /api/dtus came back stamped ownerId "builder10" (the username form —
// dtu.create stamps ctx.actor.userId) with scope "local", visibility
// "private", federation_tier "local". dtu.stats counted it (85 -> 86) and
// the by-id read returned it, but the sidecar-served lists (GET /api/dtus,
// _source "dtu-sidecar") omitted it from BOTH scope=local and /mine: the
// sidecar receives ONE viewer string (viewerIdFromCtx — the UUID form) and
// compares ownership against it alone, while the corpus holds this owner's
// rows under both forms (11 further rows stamped with the UUID were the
// only ones the sidecar returned). The in-process path compares the full
// id-form set (FIX-platform-001, #2640). Cure: a viewer whose form set has
// more than one form bypasses the sidecar and takes the in-process path;
// single-form viewers keep the offload.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as access from "../lib/dtu-read-access.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = fs.readFileSync(path.join(here, "..", "server.js"), "utf8");

const UUID = "a2350e41-6047-4fe6-ae25-0df7cabb40a9";
const USERNAME = "builder10";
// The session shape the live repro exercised: the actor carries the
// username as userId, the user record carries the UUID.
const sessionCtx = { actor: { userId: USERNAME }, user: { id: UUID } };
const ownRow = { visibility: "private", federation_tier: "local", scope: "local", ownerId: USERNAME, source: "user" };

describe("FIX-platform-001-remainder sidecar viewer forms", () => {
  it("the repro session carries two id forms", () => {
    const forms = access.viewerIdFormsFromCtx(sessionCtx);
    assert.deepEqual(forms, [UUID, USERNAME]);
    assert.equal(access.viewerIdFromCtx(sessionCtx), UUID,
      "the single string the sidecar receives is the UUID form");
  });

  it("the sidecar's single-string compare misses the username-stamped row; the form set does not", () => {
    // main.rs user_visible: a private row is visible iff owner === viewer.
    const sidecarSees = ownRow.ownerId === access.viewerIdFromCtx(sessionCtx);
    assert.equal(sidecarSees, false, "modelled sidecar compare drops the owner's own row");
    assert.equal(access.privateDtuHiddenFrom(ownRow, access.viewerIdFormsFromCtx(sessionCtx)), false,
      "the in-process form-set gate keeps the owner's own row");
  });

  it("dtu.list serves multi-form viewers from the sidecar, one call per form, merged", () => {
    // Superseded form (FIX-platform-001-sidecar-merge): the #2678 bypass
    // routed multi-form viewers to the in-process path, but the process
    // serving REST /api/dtus holds only the seeded genesis anchor in
    // STATE.dtus (live: /api/dtus total 1 while the runner's store
    // counted 85). The sidecar branch is no longer gated on form count;
    // multi-form viewers get one sidecar call per form, merged.
    assert.match(serverJs,
      /_dtuSidecarListActive\(\) && !_dtuSidecarLagBypass\(\)\) \{/,
      "the sidecar branch is not gated on a single-form viewer");
    assert.match(serverJs,
      /mergeSidecarListBodies\(bodies\)/,
      "the per-form sidecar bodies are merged");
    assert.match(serverJs,
      /userVisibleDTUs\(viewerForms\.length \? viewerForms : userId\)/,
      "the in-process path still compares the full form set");
  });

  it("single-form viewers are untouched", () => {
    const single = access.viewerIdFormsFromCtx({ actor: { id: UUID, userId: UUID }, user: { id: UUID } });
    assert.deepEqual(single, [UUID]);
    assert.ok(single.length <= 1, "the bypass predicate leaves single-form viewers on the sidecar");
    assert.deepEqual(access.viewerIdFormsFromCtx({ actor: { userId: "anon" } }), [],
      "anon still resolves to no forms");
  });
});
