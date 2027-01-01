// tests/economy/writer-enumeration.test.js
// Phase 1 slice 1: every ledger-writer / entitlement-granter entry point
// is enumerated in economy/writer-registry.js. This test scans the real
// server tree and fails on any unregistered writer site (new file, or a
// new call site changing a pinned count), any stale registry entry, and
// any entry without a valid Phase-1 classification.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WRITER_PATTERNS, WRITER_REGISTRY, WRITER_CLASSIFICATIONS, WRITER_NOTES,
} from "../../economy/writer-registry.js";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const repoDir = path.dirname(serverDir);
const SKIP_DIRS = new Set(["node_modules", "tests", "migrations"]);
const SELF = "server/economy/writer-registry.js"; // holds the pattern literals

function scan() {
  const found = new Map(); // "file|pattern" -> count
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); continue; }
      if (!/\.(js|mjs|cjs)$/.test(e.name) || e.name.endsWith(".test.js")) continue;
      const rel = path.relative(repoDir, p);
      if (rel === SELF) continue;
      const src = fs.readFileSync(p, "utf8");
      for (const [name, re] of WRITER_PATTERNS) {
        const m = src.match(re);
        if (m) found.set(`${rel}|${name}`, m.length);
      }
    }
  };
  walk(serverDir);
  return found;
}

describe("writer enumeration (Phase 1 slice 1)", () => {
  it("every writer site in server/ is registered with its exact count", () => {
    const found = scan();
    const registered = new Map(
      WRITER_REGISTRY.map(([file, pattern, count]) => [`${file}|${pattern}`, count]),
    );
    const unregistered = [...found].filter(([k, c]) => registered.get(k) !== c)
      .map(([k, c]) => `${k} found=${c} registered=${registered.get(k) ?? 0}`);
    const stale = [...registered].filter(([k, c]) => found.get(k) !== c)
      .map(([k, c]) => `${k} registered=${c} found=${found.get(k) ?? 0}`);
    assert.deepEqual(unregistered, [], `unregistered writer sites:\n${unregistered.join("\n")}`);
    assert.deepEqual(stale, [], `stale registry entries:\n${stale.join("\n")}`);
    // Basis pin: census at c6dbc7a5ed was 147 entries / 211 sites;
    // slice 7 removed one tournament payout writer -> 210 sites.
    // Audit 1 D8 shapes (alias/destructure/grantPurchaseScopes/UPDATE/
    // .mjs+.cjs scan) -> 161 entries / 231 sites.
    // Rebase to f3d4e5b83f (PR #3553 Concordia batch): +1 site,
    // concordia-integration-phase5 purchaseArtifact (gated-money-off,
    // record-only intent while money off) -> 162 entries / 232 sites.
    // Phase 2a-1 (ruled allocation): routes.js gross-fee distributeFee
    // calls removed (2 sites) + money-gate brief comment mentions retired
    // (2 sites) -> 159 entries / 228 sites.
    // Phase 2b-1 canonical engine: settleTransaction enumerated at
    // every caller (transfer x2, creative, royalty-cascade,
    // withdrawals, auctions x3, ai-residents, server macro, engine
    // definition) + engine recordTransactionBatch/settleRoyalty;
    // creative/cascade/withdrawal direct writers retired into it;
    // macro fee-bridge insert removed -> 171 entries / 246 sites.
    // Phase 3-1 append-only status: 5 ledger UPDATE-in-place sites
    // retired (reconciliation/stripe/transfer entries removed);
    // treasury-ops distributeFee + recordTransactionBatch and stripe
    // compensating/settlement-copy batches added -> 170 / 245.
    // Phase 3-2: recon-worker fraud-reserve writer -> 171 / 246.
    // Model-editor AI credits: conditional Sparks debit + refund
    // credit (users-balance-column x2, free-or-gameplay) -> 172 / 248.
    // Admin-mint route removed (2027-01-01): routes.js executePurchase and
    // mintCoins retired -> 170 / 246.
    assert.equal(WRITER_REGISTRY.length, 170);
    assert.equal([...found.values()].reduce((a, b) => a + b, 0), 246);
  });

  it("every entry carries a valid classification; key leak sites are present", () => {
    for (const [file, pattern, count, cls] of WRITER_REGISTRY) {
      assert.ok(WRITER_CLASSIFICATIONS.includes(cls), `${file}|${pattern} class ${cls}`);
      assert.ok(Number.isInteger(count) && count > 0, `${file}|${pattern} count`);
      assert.ok(fs.existsSync(path.join(repoDir, file)), `${file} exists`);
    }
    const has = (file, pattern, cls) => WRITER_REGISTRY.some(
      ([f, p, , c]) => f === file && p === pattern && c === cls);
    // The two no-payment entitlement paths from the audit must stay visible.
    assert.ok(has("server/durable.js", "insert-entitlements", "entitlement"));
    assert.ok(has("server/server.js", "macro-marketplace-purchase", "entitlement"));
    assert.ok(has("server/economy/lens-economy-wiring.js", "purchaseDTU", "gated-money-off"));
    assert.ok(has("server/domains/staking.js", "recordTransaction", "retired"));
    assert.ok(WRITER_NOTES["server/durable.js"]);
  });
});

// Audit 1 D8: planted writer shapes the registry must catch.
describe("writer enumeration planted shapes (Audit 1 D8)", () => {
  const matches = (src) => WRITER_PATTERNS.filter(([, re]) => { re.lastIndex = 0; return re.test(src); }).map(([n]) => n);
  it("aliased / destructured / bracket writer access is caught", () => {
    assert.ok(matches('import { recordTransaction as rt } from "./ledger.js"; rt(db, x);').includes("aliased-writer-import"));
    assert.ok(matches('const { executeTransfer: et } = await import("./transfer.js"); et(db, x);').includes("destructured-writer-rename"));
    assert.ok(matches('mod["mintCoins"](db, x);').includes("bracket-writer-access"));
    assert.ok(matches("dtuGrantPurchaseScopes(dtu, buyer, listing);").includes("grantPurchaseScopes"));
  });
  it("SQL writer shapes: lowercase, OR IGNORE, REPLACE, UPDATE, new entitlement table", () => {
    assert.ok(matches("db.prepare('insert into economy_ledger (id) values (?)')").includes("insert-economy-ledger"));
    assert.ok(matches("INSERT OR IGNORE INTO economy_ledger (id) VALUES (?)").includes("insert-economy-ledger"));
    assert.ok(matches("REPLACE INTO entitlements (id) VALUES (?)").includes("insert-entitlements"));
    assert.ok(matches("UPDATE economy_ledger SET amount = 999 WHERE id = ?").includes("update-economy-ledger"));
    assert.ok(matches("INSERT INTO user_entitlements_v2 (id) VALUES (?)").includes("insert-entitlement-like"));
    assert.ok(matches('INSERT INTO "economy_ledger" (id) VALUES (?)').includes("insert-economy-ledger"));
  });
  it("Audit 2 E3: comment-gap calls, schema-qualified tables, DELETE are caught", () => {
    assert.ok(matches("recordTransaction /*x*/ (db, x);").includes("recordTransaction"));
    assert.ok(matches("executeTransfer /* multi\nline */ (db, x);").includes("executeTransfer"));
    assert.ok(matches("mintCoins // gap\n(db, x);").includes("mintCoins"));
    assert.ok(matches('mod["mintCoins"] /*x*/ (db, x);').includes("bracket-writer-access"));
    assert.ok(matches("INSERT INTO main.economy_ledger (id) VALUES (?)").includes("insert-economy-ledger"));
    assert.ok(matches('INSERT INTO "main"."economy_ledger" (id) VALUES (?)').includes("insert-economy-ledger"));
    assert.ok(matches("insert or ignore into main.entitlements (id) values (?)").includes("insert-entitlements"));
    assert.ok(matches("UPDATE main.economy_ledger SET amount = 999").includes("update-economy-ledger"));
    assert.ok(matches("DELETE FROM economy_ledger WHERE id = ?").includes("delete-economy-ledger"));
    assert.ok(matches("delete from main.economy_ledger").includes("delete-economy-ledger"));
    assert.ok(matches("DELETE FROM entitlements WHERE id = ?").includes("delete-entitlements"));
  });
});
