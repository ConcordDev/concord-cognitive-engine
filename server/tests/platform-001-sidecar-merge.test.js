// platform-001 (sidecar-merge leg) — the #2678 bypass routed multi-form
// viewers to the in-process list, but the process serving REST /api/dtus
// holds only the seeded genesis anchor in STATE.dtus (live repro,
// builder10, 2026-12-02: /api/dtus total 1 and /api/dtus/stats total 1
// while the macro runner's store counted 85 and the sidecar index held
// the corpus). The sidecar matches ownership against ONE viewer string,
// so neither path alone serves a dual-form owner: the sidecar drops the
// rows stamped under the form it wasn't given, and the in-process store
// on that process is empty. The cure serves multi-form viewers from the
// sidecar again — one call per viewer form, merged by
// mergeSidecarListBodies (lib/dtu-list-source.js). Pins: (1) the merge
// unions per-form bodies, dedupes shared rows, totals the distinct set,
// newest first; (2) both of the ticket's fixture shapes survive — a
// private row stamped under the account id and one stamped under the
// username each appear exactly once; (3) consolidatedVisible survives
// only when every form's body carries it, and a failed form body fails
// the merge (the caller falls back); (4) structural — dtu.list no longer
// gates the sidecar on a single form and calls the merge.
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mergeSidecarListBodies } from "../lib/dtu-list-source.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UUID = "a2350e41-6047-4fe6-ae25-0df7cabb40a9"; // builder10's account id

const pub = { id: "dtu_public", ownerId: "someoneelse", scope: "global", createdAt: "2026-12-01T10:00:00.000Z" };
const byUuid = { id: "dtu_9ded2882855b52f7fe8b", ownerId: UUID, scope: "local", createdAt: "2026-12-02T10:00:00.000Z" };
const byName = { id: "dtu_fc00b580a0a9244234ab", ownerId: "builder10", scope: "local", createdAt: "2026-12-02T11:00:00.000Z" };

test("the merge unions per-form bodies, dedupes shared rows, and totals the distinct set", () => {
  const merged = mergeSidecarListBodies([
    { ok: true, dtus: [pub, byUuid], total: 2, consolidatedVisible: true },
    { ok: true, dtus: [pub, byName], total: 2, consolidatedVisible: true },
  ]);
  assert.equal(merged.ok, true);
  assert.equal(merged.total, 3);
  assert.deepEqual(merged.dtus.map((d) => d.id), [byName.id, byUuid.id, pub.id]); // newest first, public row once
});

test("both fixture shapes survive the merge — id-stamped and username-stamped private rows", () => {
  const merged = mergeSidecarListBodies([
    { ok: true, dtus: [byUuid], total: 1, consolidatedVisible: true },
    { ok: true, dtus: [byName], total: 1, consolidatedVisible: true },
  ]);
  const ids = merged.dtus.map((d) => d.id);
  assert.ok(ids.includes("dtu_9ded2882855b52f7fe8b"));
  assert.ok(ids.includes("dtu_fc00b580a0a9244234ab"));
  assert.equal(merged.total, 2);
});

test("consolidatedVisible requires every body, and a failed form body fails the merge", () => {
  const partial = mergeSidecarListBodies([
    { ok: true, dtus: [pub], total: 1, consolidatedVisible: true },
    { ok: true, dtus: [], total: 0 },
  ]);
  assert.equal(partial.consolidatedVisible, false);
  const failed = mergeSidecarListBodies([
    { ok: true, dtus: [pub], total: 1, consolidatedVisible: true },
    { ok: false, error: "down" },
  ]);
  assert.equal(failed.ok, false);
});

test("dtu.list serves multi-form viewers from the sidecar via the merge", () => {
  const src = readFileSync(join(__dirname, "..", "server.js"), "utf8");
  const listStart = src.indexOf('register("dtu", "list"');
  const listBlock = src.slice(listStart, src.indexOf('register("dtu"', listStart + 10));
  assert.ok(!listBlock.includes("viewerForms.length <= 1"), "the single-form sidecar gate is gone");
  assert.ok(listBlock.includes("mergeSidecarListBodies(bodies)"), "the per-form bodies are merged");
  assert.ok(listBlock.includes("viewer: form"), "one sidecar call per viewer form");
});
