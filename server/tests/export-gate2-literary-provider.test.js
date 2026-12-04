// Gate 2 exporter family (CB-0808) — literary leg. A reader's
// annotations crystallize into DTUs in the SQLITE dtus table
// (economy/dtu-pipeline createDTU, lens_id 'literary'); every leg of
// the shared gather reads the in-memory STATE stores, so the export
// returned total 0 over a reader whose literary content is exactly
// those annotations. The fix is an export provider for literary
// (domains/literary.js), scoped creator == caller — the hub-provider
// shape (CB-0797 / MST-W1-23).
//
// Fixer-authored gate evidence (BUILDER-RULES §6 flag, as with the
// MST-W1-23 suites). Boots the real server via the depth harness.
import { test } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "./depth/_harness.js";
import { collectLensExport } from "../lib/lens-export.js";

const STRANGER = "gate2-lit-stranger";

test("literary export carries the caller's annotation DTUs from the pipeline store", async () => {
  const { runMacro, ctx } = await macroRuntime("gate2-literary-provider");
  const caller = ctx.actor.userId;
  const db = ctx.db;
  assert.ok(db, "harness ctx carries the db the literary macros read");

  db.prepare(`INSERT INTO literary_sources (id, title, author) VALUES ('src_gate2_t', 'Gate2 Provider Work', 'Test Author')`).run();
  db.prepare(`INSERT INTO literary_chunks (id, source_id, dtu_id, content) VALUES ('chk_gate2_t', 'src_gate2_t', 'dtu_corpus_gate2_t', 'A passage worth noting.')`).run();

  const ann = await runMacro("literary", "annotate", { chunkId: "chk_gate2_t", note: "the caller's own note", quote: "A passage" }, ctx);
  const annRes = ann?.result ?? ann;
  assert.equal(annRes?.ok, true, "the annotation crystallizes");

  const strangerCtx = { ...ctx, actor: { ...ctx.actor, userId: STRANGER } };
  const ann2 = await runMacro("literary", "annotate", { chunkId: "chk_gate2_t", note: "a stranger's note" }, strangerCtx);
  assert.equal((ann2?.result ?? ann2)?.ok, true);

  const mine = await collectLensExport({ runMacro, domain: "literary", ctx, limit: 50 });
  assert.equal(mine.total, 1, "exactly the caller's one annotation rides");
  assert.equal(mine.artifacts[0].id, annRes.dtuId);
  assert.match(mine.artifacts[0].title, /Gate2 Provider Work/);
  assert.equal(mine.artifacts[0].data.content.includes("the caller's own note"), true);

  const theirs = await collectLensExport({ runMacro, domain: "literary", ctx: strangerCtx, limit: 50 });
  assert.equal(theirs.total, 1, "the stranger exports exactly their own annotation");
  assert.notEqual(theirs.artifacts[0].id, annRes.dtuId);

  const anon = await collectLensExport({ runMacro, domain: "literary", ctx: { ...ctx, actor: {} }, limit: 50 });
  assert.equal(anon.total, 0, "signed out is an honest zero — the corpus never rides a personal export");
});
