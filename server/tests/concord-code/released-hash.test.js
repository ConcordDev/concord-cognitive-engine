// Migration 524 pins: a released batch records the edits hash that passed its
// device suite (and the receipt's diff hash), and apply checks the edits against
// that record instead of trusting the caller. The suite report is hand-built; no
// member code runs and no model is called.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { ccDb } from "./_db.js";
import { up as up524, down as down524 } from "../../migrations/524_concord_code_released_hash.js";
import { up as up523 } from "../../migrations/523_concord_code_ledger.js";
import { openTicket, appendEvent } from "../../lib/concord-code/ledger.js";
import { formBatches, settleBatch, BATCH_STATUS } from "../../lib/concord-code/lanes.js";
import { applyBatchToProject, patchHashOf } from "../../lib/concord-code/project-apply.js";
import { composeChangeReceipt, patchHash } from "../../lib/concord-code/receipts.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";

const ON = { CONCORD_CODE_PIPELINE: "1" };
const T0 = 1_800_000_000;
const EDITS = [{ path: "lib/cart.js", content: "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n" }];
const DIFF = "--- a/lib/cart.js\n+++ b/lib/cart.js\n@@ -1 +1 @@\n-x.price\n+x.price * x.qty\n";
const report = (batchId, h) => ({ execution: "DEVICE_EXECUTED", runner: "browser", batchId, patchHash: h, total: 3, passed: 3, failed: 0 });
const cols = (db) => db.prepare("PRAGMA table_info(cc_batches)").all().map((c) => c.name);
const project = () => ({ files: new Map([["lib/cart.js", { content: "old\n" }]]), modified: new Set() });

/** A held batch of one FIXED_PENDING_VERIFY ticket, ready to settle. */
async function heldBatch({ with524 = true } = {}) {
  const db = await ccDb();
  if (with524) up524(db);
  openTicket(db, { userId: "u1", ticket: { id: "T1", title: "fix T1", suspected_area: ["lib/cart.js"], repro: "1. open cart", tier: "MID" } });
  const { batches: [b] } = formBatches(db, { userId: "u1", now: T0 });
  appendEvent(db, { ticketId: "T1", userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } });
  return { db, batchId: b.id };
}

describe("migration 524", () => {
  test("adds three nullable columns to cc_batches, keeps existing rows, and runs twice", () => {
    const db = new Database(":memory:");
    up523(db);
    db.prepare("INSERT INTO cc_batches (id, user_id, status) VALUES ('b0', 'u', 'ready')").run();
    up524(db);
    up524(db);
    for (const c of ["released_edits_hash", "released_diff_hash", "released_at"]) assert.ok(cols(db).includes(c), c);
    const row = db.prepare("SELECT * FROM cc_batches WHERE id = 'b0'").get();
    assert.deepEqual([row.status, row.released_edits_hash, row.released_diff_hash, row.released_at], ["ready", null, null, null]);
    down524(db);
    assert.equal(cols(db).includes("released_edits_hash"), false);
    assert.equal(db.prepare("SELECT status FROM cc_batches WHERE id = 'b0'").get().status, "ready");
    const bare = new Database(":memory:");
    up524(bare);
    assert.equal(bare.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'cc_batches'").get().n, 0, "no table is created");
  });
});

describe("released hash: settle records it, apply checks it", () => {
  test("without 524 the release is not recorded, so apply refuses", async () => {
    const { db, batchId } = await heldBatch({ with524: false });
    const h = patchHashOf(EDITS);
    const s = settleBatch(db, { userId: "u1", batchId, patchHash: h, diffHash: patchHash(DIFF), report: report(batchId, h), now: T0 });
    assert.deepEqual([s.status, s.releasedHashRecorded], [BATCH_STATUS.READY, false]);
    const r = applyBatchToProject(db, { userId: "u1", batchId, patchHash: h, edits: EDITS, project: project(), env: ON });
    assert.equal(r.reason, "released_hash_unavailable");
  });

  test("with 524 the passed hashes are recorded and only those edits apply", async () => {
    const { db, batchId } = await heldBatch();
    const h = patchHashOf(EDITS);
    const s = settleBatch(db, { userId: "u1", batchId, patchHash: h, diffHash: patchHash(DIFF), report: report(batchId, h), now: T0 + 5 });
    assert.deepEqual([s.status, s.releasedHashRecorded], [BATCH_STATUS.READY, true]);
    const row = db.prepare("SELECT released_edits_hash, released_diff_hash, released_at FROM cc_batches WHERE id = ?").get(batchId);
    assert.deepEqual(row, { released_edits_hash: h, released_diff_hash: patchHash(DIFF), released_at: T0 + 5 });

    const other = [{ path: "lib/cart.js", content: "something else\n" }];
    for (const claim of [patchHashOf(other), undefined]) {
      const r = applyBatchToProject(db, { userId: "u1", batchId, patchHash: claim, edits: other, project: project(), env: ON });
      assert.equal(r.reason, "patch_mismatch", "edits that did not pass are refused whatever hash the caller sends");
    }
    const p = project();
    const ok = applyBatchToProject(db, { userId: "u1", batchId, edits: EDITS, project: p, env: ON });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.releasedEditsHash, h);
    assert.equal(ok.verified, false);
    assert.equal(p.files.get("lib/cart.js").content, EDITS[0].content);
  });

  test("a ready batch with no recorded hash (released before 524) is refused", async () => {
    const db = await ccDb();
    up524(db);
    db.prepare("INSERT INTO cc_batches (id, user_id, status) VALUES ('old', 'u1', 'ready')").run();
    const r = applyBatchToProject(db, { userId: "u1", batchId: "old", patchHash: patchHashOf(EDITS), edits: EDITS, project: project(), env: ON });
    assert.equal(r.reason, "no_released_hash");
  });
});

describe("the receipt's diff hash is linked to the edits hash", () => {
  const saved = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  before(() => {
    process.env.CONCORD_RECEIPT_SIGNING_KEY = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
    resetSigningKeyCache();
  });
  after(() => {
    if (saved === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY; else process.env.CONCORD_RECEIPT_SIGNING_KEY = saved;
    resetSigningKeyCache();
  });

  test("a receipt carries editsHash; apply accepts only a receipt for the released diff and edits", async () => {
    const gate = { ok: true, label: "GATED, NOT EXECUTED" };
    const rc = composeChangeReceipt({ ticketId: "T1", patch: DIFF, gate, edits: EDITS });
    assert.equal(rc.editsHash, patchHashOf(EDITS));
    assert.equal(rc.patchHash, patchHash(DIFF));
    assert.equal(composeChangeReceipt({ ticketId: "T1", patch: DIFF, gate }).editsHash, null);

    const { db, batchId } = await heldBatch();
    const h = patchHashOf(EDITS);
    settleBatch(db, { userId: "u1", batchId, patchHash: h, diffHash: patchHash(DIFF), report: report(batchId, h), now: T0 });
    const tryWith = (receipt) => applyBatchToProject(db, { userId: "u1", batchId, edits: EDITS, receipt, project: project(), env: ON });

    assert.deepEqual([tryWith(composeChangeReceipt({ ticketId: "T1", patch: DIFF + "\n+more\n", gate, edits: EDITS })).why], ["diff_hash_mismatch"]);
    assert.deepEqual([tryWith(composeChangeReceipt({ ticketId: "T1", patch: DIFF, gate, edits: [{ path: "x.js", content: "y" }] })).why], ["edits_hash_mismatch"]);
    assert.equal(tryWith({ ...rc, editsHash: "0".repeat(64) }).why, "digest_mismatch", "a receipt edited after signing is refused");
    const ok = tryWith(rc);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.receiptLinked, true);
  });
});
