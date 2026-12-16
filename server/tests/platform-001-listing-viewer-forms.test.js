// FIX-platform-001 pin — the listing/query leg. Live probe (2026-12-02,
// builder10): a DTU created in the lens (ownerId stamped "builder10",
// visibility private, federation tier local) appeared under NO scope
// filter — not Local, not All, not even mine=true — while the scope
// metrics counted 599 local rows and the sidecar-served lists disagreed
// with the in-process ones. Root cause: dtu.create stamps ownerId from
// `actor.userId || actor.id`, but the list paths resolve the viewer
// with the opposite preference (actor.id first). For an account whose
// two id forms differ, every owner compare in userVisibleDTUs and in
// dtu.list's scope/mine filters missed, so the owner's own rows were
// hidden everywhere. The cure: owner checks run against the viewer's
// full id-form set (viewerIdFormsFromCtx).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as access from "../lib/dtu-read-access.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = fs.readFileSync(path.join(here, "..", "server.js"), "utf8");

const ownRow = { visibility: "private", federation_tier: "local", ownerId: "builder10", source: "local" };

describe("FIX-platform-001 viewer id forms", () => {
  it("collects every stamped id form, anon excluded", () => {
    assert.equal(typeof access.viewerIdFormsFromCtx, "function", "viewerIdFormsFromCtx is exported");
    const forms = access.viewerIdFormsFromCtx({
      actor: { id: "uuid-1", userId: "builder10" },
      user: { id: "uuid-1" },
    });
    assert.deepEqual(forms, ["uuid-1", "builder10"]);
    assert.deepEqual(access.viewerIdFormsFromCtx({ actor: { id: "anon", userId: "anon" } }), []);
  });

  it("an owner matches through ANY of their id forms", () => {
    assert.equal(access.privateDtuHiddenFrom(ownRow, ["uuid-1", "builder10"]), false,
      "own private row is visible to its owner under the form set");
    assert.equal(access.privateDtuHiddenFrom(ownRow, "builder10"), false,
      "single-form callers keep working");
  });

  it("other users' private rows stay hidden", () => {
    assert.equal(access.privateDtuHiddenFrom(ownRow, ["uuid-9", "someoneelse"]), true);
    assert.equal(access.privateDtuHiddenFrom(ownRow, []), true);
    assert.equal(access.privateDtuHiddenFrom({ visibility: "public", ownerId: "x" }, ["y"]), false,
      "public rows are unaffected");
  });

  it("the list paths run owner checks against the form set", () => {
    assert.ok(serverJs.includes("viewerIdFormsFromCtx"), "server.js imports the form-set resolver");
    assert.ok(serverJs.includes("userVisibleDTUs(viewerForms.length ? viewerForms : userId)"),
      "dtu.list's in-process visibility pass receives the form set");
    assert.ok(serverJs.includes("!viewerForms.includes(owner)"),
      "userVisibleDTUs' federation-tier owner compare is form-set based");
  });
});
