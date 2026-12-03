// platform-001 (paginated leg) — dtu.paginated resolved the viewer to ONE
// id form (ctx.actor.id || actor.userId || actor.odId) and passed that
// single string to userVisibleDTUs, whose owner compares then miss every
// row the viewer owns under their OTHER id form. The Global lens renders
// its list from /api/dtus/paginated, so a multi-form owner's live list
// collapsed (builder10 live repro, 2026-12-02: paginated total 1 while
// dtu.stats counted the full set and dtu.list returned the rows) and the
// owner's private local DTUs rendered only from the client's stale cache,
// never from the live polled response (B4's closing re-walk, 2026-12-02).
// The cure resolves the same form set dtu.list uses (viewerIdFormsFromCtx)
// and passes it to userVisibleDTUs. Pins: (1) the repro session yields
// both forms; (2) the single-form compare hides the owner's username-
// stamped private local row while the form set keeps it — the exact
// paginated failure and cure at the predicate userVisibleDTUs calls;
// (3) structural — the paginated registration carries the form-set call
// and no longer carries the single-form resolution; (4) single-form and
// anonymous sessions are unchanged in effect.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { viewerIdFromCtx, viewerIdFormsFromCtx, privateDtuHiddenFrom } from "../lib/dtu-read-access.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UUID = "a2350e41-6047-4fe6-ae25-0df7cabb40a9"; // builder10's account id

test("the repro session resolves to both id forms, account id preferred", () => {
  const ctx = { actor: { userId: "builder10" }, user: { id: UUID } };
  assert.deepEqual(viewerIdFormsFromCtx(ctx), [UUID, "builder10"]);
  assert.equal(viewerIdFromCtx(ctx), UUID);
});

test("single-form compare hides the owner's username-stamped private local row; the form set keeps it", () => {
  const row = { id: "dtu_12038533c184ef92d5e4", ownerId: "builder10", visibility: "private", scope: "local", federation_tier: "local" };
  // The pre-cure paginated call resolved one form (actor.id first = UUID).
  assert.equal(privateDtuHiddenFrom(row, [UUID]), true);
  // The cured call passes the full form set.
  assert.equal(privateDtuHiddenFrom(row, [UUID, "builder10"]), false);
});

test("dtu.paginated passes the viewer form set to userVisibleDTUs", () => {
  const src = readFileSync(join(__dirname, "..", "server.js"), "utf8");
  const start = src.indexOf('register("dtu", "paginated"');
  assert.ok(start >= 0, "paginated registration present");
  const block = src.slice(start, src.indexOf('register("dtu"', start + 10));
  assert.ok(
    block.includes("userVisibleDTUs(viewerForms.length ? viewerForms : userId)"),
    "paginated must pass the form set to userVisibleDTUs",
  );
  assert.ok(
    block.includes("viewerIdFormsFromCtx(ctx)") || block.includes("_viewerFormsComplete(ctx)"),
    "paginated must resolve the form set from the ctx (ctx-only or store-completed)",
  );
  assert.ok(
    !block.includes("ctx?.actor?.id || ctx?.actor?.userId || ctx?.actor?.odId"),
    "the single-form resolution must be gone from paginated",
  );
});

test("single-form and anonymous sessions keep their prior effective input", () => {
  assert.deepEqual(viewerIdFormsFromCtx({ actor: { id: UUID } }), [UUID]);
  assert.deepEqual(viewerIdFormsFromCtx({}), []);
  assert.equal(viewerIdFromCtx({}), null);
});
