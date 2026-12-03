// platform-001 (form-completion leg) — the ctx on the DTU list surfaces
// carries only actor.userId (no actor.id, no ctx.user), so
// viewerIdFormsFromCtx yields ONE form for every signed-in viewer and
// both prior cures (#2678's sidecar gate, #2689's paginated form set)
// ran single-form on the very surfaces they were built for — proven live
// 2026-12-02: builder10's /api/dtus still returned _source "dtu-sidecar"
// after #2678, and owners whose rows are stamped under their account id
// stayed invisible in every list while dtu.stats counted them (B4's
// invariance across three deploys). The cure completes the form set from
// the account store (AuthDB.getUser / getUserByUsername) via
// _viewerFormsComplete and uses it in dtu.list and dtu.paginated. Pins:
// (1) the surface-shaped ctx yields one ctx form — the gap itself;
// (2) once the account id joins the set, the owner's account-id-stamped
// private local row is kept by the same predicate the list paths call;
// (3) structural — the helper resolves via the account store and both
// list registrations use it; (4) anonymous sessions stay formless.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { viewerIdFormsFromCtx, privateDtuHiddenFrom } from "../lib/dtu-read-access.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UUID = "a2350e41-6047-4fe6-ae25-0df7cabb40a9"; // builder10's account id

test("the list-surface ctx yields a single ctx form — the gap the cure closes", () => {
  // Production auth on this surface stamps actor.userId only.
  const ctx = { actor: { userId: "builder10" } };
  assert.deepEqual(viewerIdFormsFromCtx(ctx), ["builder10"]);
});

test("with the account id resolved into the set, the owner's id-stamped private local row is kept", () => {
  const row = { id: "dtu_fixture", ownerId: UUID, visibility: "private", scope: "local", federation_tier: "local" };
  // Single-form (username only): hidden — B4's invariant failure.
  assert.equal(privateDtuHiddenFrom(row, ["builder10"]), true);
  // Completed set (username + account id): kept.
  assert.equal(privateDtuHiddenFrom(row, ["builder10", UUID]), false);
});

test("the form set is completed from the account store and used by both list paths", () => {
  const src = readFileSync(join(__dirname, "..", "server.js"), "utf8");
  assert.ok(src.includes("function _viewerFormsComplete(ctx)"), "helper present");
  const helper = src.slice(src.indexOf("function _viewerFormsComplete(ctx)"), src.indexOf("function _viewerFormsComplete(ctx)") + 900);
  assert.ok(helper.includes("AuthDB.getUser("), "helper resolves by id");
  assert.ok(helper.includes("AuthDB.getUserByUsername("), "helper resolves by username");
  const listStart = src.indexOf('register("dtu", "list"');
  const listBlock = src.slice(listStart, src.indexOf('register("dtu"', listStart + 10));
  assert.ok(listBlock.includes("const viewerForms = _viewerFormsComplete(ctx);"), "dtu.list uses the completed set");
  const pagStart = src.indexOf('register("dtu", "paginated"');
  const pagBlock = src.slice(pagStart, src.indexOf('register("dtu"', pagStart + 10));
  assert.ok(pagBlock.includes("const viewerForms = _viewerFormsComplete(ctx);"), "dtu.paginated uses the completed set");
});

test("anonymous sessions stay formless", () => {
  assert.deepEqual(viewerIdFormsFromCtx({}), []);
  assert.deepEqual(viewerIdFormsFromCtx({ actor: { userId: "anon" } }), []);
});
