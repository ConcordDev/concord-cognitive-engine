// CK-RS-12 pin: the durable evidence store (Sentinel plan RS table).
// Plan pin: put/get by sha; the default dir is not under server/data.
// On the pre-fix tree EvidenceStore.default() points at os.tmpdir()
// (ephemeral), there is no db/table leg, and migration 520 does not
// exist -- the tests below fail there. The table leg is exercised
// through a recording fake db handle: this tree carries no
// better-sqlite3 (the ENV-IMPORT class), so the migration's real
// execution belongs to CI; what is pinned here is the store's SQL
// contract and the migration's declared shape.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EvidenceStore, sha256 } from "../lib/conkay/knowledge/connectors/fetcher.js";

const doc = (body = "Young's modulus of aluminium: 69 GPa") => ({
  url: "https://example.org/datasheet", status: 200, body, sha256: sha256(body), retrieved: "2026-12-02", contentType: "text/html",
});

describe("CK-RS-12 durable evidence store", () => {
  it("put/get round-trips a document by sha through a real body dir", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs12-"));
    const store = new EvidenceStore(dir);
    const d = doc();
    const rec = await store.put(d);
    assert.equal(rec.sha256, d.sha256);
    const got = await store.get(d.sha256);
    assert.equal(got.body, d.body);
    assert.equal(got.url, d.url);
    assert.equal(await store.get("0".repeat(64)), null);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("the default dir is durable, configurable, and never under server/data or the tmpdir", () => {
    const saved = process.env.CONKAY_EVIDENCE_DIR;
    delete process.env.CONKAY_EVIDENCE_DIR;
    try {
      const def = EvidenceStore.default();
      assert.ok(def.dir.includes(path.join(".cache", "conkay-evidence")), def.dir);
      assert.ok(!def.dir.includes(path.join("server", "data")), def.dir);
      assert.ok(!def.dir.startsWith(os.tmpdir()), def.dir);
      process.env.CONKAY_EVIDENCE_DIR = "/tmp/rs12-custom";
      assert.equal(EvidenceStore.default().dir, "/tmp/rs12-custom");
    } finally {
      if (saved === undefined) delete process.env.CONKAY_EVIDENCE_DIR; else process.env.CONKAY_EVIDENCE_DIR = saved;
    }
  });

  it("with a db attached, put() also indexes the document in conkay_evidence", async () => {
    const calls = [];
    const fakeDb = { prepare: (sql) => ({ run: (...args) => calls.push({ sql, args }) }) };
    const store = new EvidenceStore(null, { db: fakeDb });
    const d = doc();
    await store.put(d);
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /INSERT OR REPLACE INTO conkay_evidence/);
    assert.deepEqual(calls[0].args.slice(0, 3), [d.sha256, d.url, 200]);
  });

  it("migration 520 declares the conkay_evidence table keyed by sha256", () => {
    const src = fs.readFileSync(new URL("../migrations/520_conkay_evidence.js", import.meta.url), "utf8");
    assert.match(src, /export function up\(db\)/);
    assert.match(src, /CREATE TABLE IF NOT EXISTS conkay_evidence/);
    assert.match(src, /sha256 TEXT PRIMARY KEY/);
  });
});
