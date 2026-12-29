// CI-04 pin: creator storefronts behind cf.econ.stores (default off).
// Money off: a storefront purchase records licence intent + a labelled
// royalty-cascade estimate and moves NO coin/fees/payout. Price-0 free is
// valid. Flag off: legacy money_off refusal unchanged. TEST db/users only.
// Schema helper copied from creative-marketplace.test.js createTestDb.
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { publishArtifact, purchaseArtifact } from "../economy/creative-marketplace.js";
import { getConcordiaHelloFlags } from "../lib/unity-bridge.js";

function createTestDb() {
  const db = new Database(":memory:");
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  // Users table
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'member',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_active INTEGER NOT NULL DEFAULT 1,
      declared_regional TEXT,
      declared_national TEXT
    );
  `);

  // Economy ledger (required by transfer/ledger modules)
  db.exec(`
    CREATE TABLE IF NOT EXISTS economy_ledger (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      from_user_id TEXT,
      to_user_id TEXT,
      amount REAL NOT NULL CHECK(amount > 0),
      fee REAL NOT NULL DEFAULT 0 CHECK(fee >= 0),
      net REAL NOT NULL CHECK(net > 0),
      status TEXT NOT NULL DEFAULT 'complete',
      ref_id TEXT,
      metadata_json TEXT DEFAULT '{}',
      request_id TEXT,
      ip TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK(from_user_id IS NOT NULL OR to_user_id IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_ref_id
      ON economy_ledger(ref_id) WHERE ref_id IS NOT NULL;
  `);

  // Fee distributions (required by fee-split)
  db.exec(`
    CREATE TABLE IF NOT EXISTS fee_distributions (
      id TEXT PRIMARY KEY,
      source_tx_id TEXT NOT NULL,
      total_fee REAL NOT NULL,
      reserves_amount REAL NOT NULL,
      operating_amount REAL NOT NULL,
      payroll_amount REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Audit log (required by economy/audit.js — uses audit_log table)
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      timestamp TEXT,
      category TEXT,
      action TEXT,
      user_id TEXT,
      ip_address TEXT,
      user_agent TEXT,
      request_id TEXT,
      path TEXT,
      method TEXT,
      status_code INTEGER,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Creative marketplace tables (from migration 014)
  db.exec(`
    CREATE TABLE creative_artifacts (
      id TEXT PRIMARY KEY,
      dtu_id TEXT,
      creator_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      genre TEXT,
      medium TEXT,
      language TEXT,
      duration_seconds INTEGER,
      width INTEGER,
      height INTEGER,
      file_path TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      file_hash TEXT NOT NULL,
      preview_path TEXT,
      location_regional TEXT,
      location_national TEXT,
      federation_tier TEXT DEFAULT 'regional'
        CHECK (federation_tier IN ('local','regional','national','global')),
      license_type TEXT DEFAULT 'standard'
        CHECK (license_type IN ('standard','exclusive','custom')),
      license_json TEXT NOT NULL DEFAULT '{}',
      is_derivative INTEGER DEFAULT 0,
      lineage_depth INTEGER DEFAULT 0,
      marketplace_status TEXT DEFAULT 'draft'
        CHECK (marketplace_status IN ('draft','active','paused','rejected_duplicate','delisted')),
      price REAL,
      purchase_count INTEGER DEFAULT 0,
      derivative_count INTEGER DEFAULT 0,
      rating REAL DEFAULT 0,
      rating_count INTEGER DEFAULT 0,
      dedup_verified INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE creative_artifact_derivatives (
      id TEXT PRIMARY KEY,
      child_artifact_id TEXT NOT NULL,
      parent_artifact_id TEXT NOT NULL,
      derivative_type TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (child_artifact_id) REFERENCES creative_artifacts(id),
      FOREIGN KEY (parent_artifact_id) REFERENCES creative_artifacts(id),
      UNIQUE(child_artifact_id, parent_artifact_id)
    );

    CREATE TABLE creative_usage_licenses (
      id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL,
      licensee_id TEXT NOT NULL,
      license_type TEXT NOT NULL,
      status TEXT DEFAULT 'active'
        CHECK (status IN ('active','revoked','expired')),
      purchase_price REAL NOT NULL,
      purchase_id TEXT,
      granted_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT,
      FOREIGN KEY (artifact_id) REFERENCES creative_artifacts(id)
    );

    CREATE TABLE creative_royalty_cascade_ledger (
      id TEXT PRIMARY KEY,
      triggering_purchase_id TEXT NOT NULL,
      triggering_artifact_id TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      recipient_artifact_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      rate REAL NOT NULL,
      amount REAL NOT NULL,
      federation_tier TEXT NOT NULL,
      regional TEXT,
      national TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE creative_artifact_ratings (
      id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL,
      rater_id TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      review TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(artifact_id, rater_id),
      FOREIGN KEY (artifact_id) REFERENCES creative_artifacts(id)
    );

    CREATE TABLE creative_xp (
      user_id TEXT NOT NULL,
      federation_tier TEXT NOT NULL,
      regional TEXT NOT NULL DEFAULT '',
      national TEXT NOT NULL DEFAULT '',
      total_xp INTEGER DEFAULT 0,
      level INTEGER DEFAULT 1,
      season TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, federation_tier, regional, national, season)
    );

    CREATE TABLE creative_quest_completions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      quest_id TEXT NOT NULL,
      federation_tier TEXT NOT NULL,
      regional TEXT,
      national TEXT,
      xp_awarded INTEGER,
      badge_awarded TEXT,
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, quest_id, federation_tier)
    );
  `);

  return db;
}

function seedDtu(db, id) {
  // Sold content is server-resolved: a real DTU row owned by the seller.
  db.exec("CREATE TABLE IF NOT EXISTS dtus (id TEXT PRIMARY KEY, body_json TEXT, owner_user_id TEXT)");
  db.prepare("INSERT OR REPLACE INTO dtus (id, body_json, owner_user_id) VALUES (?, ?, 'TEST-creator')")
    .run(id, JSON.stringify({ meta: { generator: "concord" }, data: { kind: "mesh", content: "TEST-model-bytes" } }));
}

function seed() {
  const db = createTestDb();
  seedDtu(db, "TEST/item");
  db.prepare("INSERT INTO users (id, username, email) VALUES (?,?,?)").run("TEST-creator", "TESTcreator", "TEST-creator@example.invalid");
  db.prepare("INSERT INTO users (id, username, email) VALUES (?,?,?)").run("TEST-buyer", "TESTbuyer", "TEST-buyer@example.invalid");
  const pub = publishArtifact(db, { creatorId: "TEST-creator", type: "threed_model",
    title: "TEST storefront item", description: "TEST ".repeat(30),
    filePath: "dtu://TEST/item", fileSize: 10, fileHash: "b".repeat(64), price: 100,
    creative: { source: "concord" } });
  assert.equal(pub.ok, true, JSON.stringify(pub));
  return { db, artifactId: pub.artifact.id };
}

test("CI-04 flag default off; flag off + money off = legacy money_off refusal, nothing recorded", () => {
  assert.equal(getConcordiaHelloFlags({})["cf.econ.stores"], false);
  delete process.env.CONCORDIA_FF_ECON_STORES; delete process.env.CONCORD_MONEY_LIVE;
  const { db, artifactId } = seed();
  const r = purchaseArtifact(db, { buyerId: "TEST-buyer", artifactId });
  assert.equal(r.ok, false); assert.equal(r.error, "money_off");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name='storefront_purchase_intents'").get().c, 0);
});

test("CI-04 stores on + money off: record-only intent + labelled cascade estimate, no coin moves", () => {
  process.env.CONCORDIA_FF_ECON_STORES = "1"; delete process.env.CONCORD_MONEY_LIVE;
  try {
    const { db, artifactId } = seed();
    const r = purchaseArtifact(db, { buyerId: "TEST-buyer", artifactId });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.recordOnly, true);
    assert.equal(r.moneyMoved, 0);
    assert.match(r.royaltyCascadePreview.label, /estimate.*record-only/i);
    assert.equal(r.royaltyCascadePreview.price, 100);
    const intents = db.prepare("SELECT * FROM storefront_purchase_intents").all();
    assert.equal(intents.length, 1);
    assert.equal(intents[0].buyer_id, "TEST-buyer");
    assert.equal(intents[0].status, "recorded_money_off");
    // No licence granted, no purchase/ledger rows: intent is not settlement.
    assert.equal(db.prepare("SELECT COUNT(*) c FROM creative_usage_licenses").get().c, 0);
  } finally { delete process.env.CONCORDIA_FF_ECON_STORES; }
});

test("CI-04 price-0 free listing publishes and records free licence intent", () => {
  process.env.CONCORDIA_FF_ECON_STORES = "1"; delete process.env.CONCORD_MONEY_LIVE;
  try {
    const db = createTestDb();
    seedDtu(db, "TEST/free");
    db.prepare("INSERT INTO users (id, username, email) VALUES (?,?,?)").run("TEST-creator", "TESTcreator", "TEST-creator@example.invalid");
    db.prepare("INSERT INTO users (id, username, email) VALUES (?,?,?)").run("TEST-buyer", "TESTbuyer", "TEST-buyer@example.invalid");
    const pub = publishArtifact(db, { creatorId: "TEST-creator", type: "threed_model",
      title: "TEST free item", description: "TEST ".repeat(30),
      filePath: "dtu://TEST/free", fileSize: 10, fileHash: "c".repeat(64), price: 0,
      creative: { source: "concord" } });
    assert.equal(pub.ok, true, JSON.stringify(pub));
    const r = purchaseArtifact(db, { buyerId: "TEST-buyer", artifactId: pub.artifact.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.recordOnly, true); assert.equal(r.moneyMoved, 0);
  } finally { delete process.env.CONCORDIA_FF_ECON_STORES; }
});
