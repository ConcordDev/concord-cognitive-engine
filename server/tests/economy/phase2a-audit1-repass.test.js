/**
 * Phase 2a Audit 1 repass pins (SEND BACK 2026-12-26) — each defect
 * A1-A9 gets a pin that failed before its fix. Money ON in-file only
 * (settlement subject); production money stays OFF.
 */
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..", "..");
let engine, balances, mig002, mig008, mig032;
before(async () => {
  engine = await import("../../economy/royalty-engine.js");
  balances = await import("../../economy/balances.js");
  mig002 = await import("../../migrations/002_economy_tables.js");
  mig008 = await import("../../migrations/008_economic_system.js");
  mig032 = await import("../../migrations/032_consent_layer.js");
});

let db;
beforeEach(() => {
  db = new Database(":memory:");
  mig002.up(db); mig008.up(db); mig032.up(db);
});
afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

const bal = (u) => Math.round(balances.getBalance(db, u).balance * 100);
const quote4 = () => engine.quoteRoyalties({
  gross: 4, sellerId: "vex",
  recipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
});

describe("A1 royalty settlement atomicity", () => {
  it("failed settle leaves nothing; retry with same sourceTxId settles once", () => {
    const q = quote4(); // pool 80c accrued
    assert.equal(q.poolCents, 80);
    db.exec("ALTER TABLE economy_ledger RENAME TO economy_ledger_gone");
    assert.throws(() => engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex",
      sourceTxId: "tx-a1", contentId: "child",
    }));
    db.exec("ALTER TABLE economy_ledger_gone RENAME TO economy_ledger");
    // Nothing stranded: no allocation row, no accrual state.
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS n FROM royalty_allocations WHERE source_tx_id='tx-a1'").get().n, 0);
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 0);
    // Retry settles for real (not a hollow idempotent).
    const retry = engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex",
      sourceTxId: "tx-a1", contentId: "child",
    });
    assert.ok(retry.ok && !retry.idempotent, JSON.stringify(retry));
    assert.equal(retry.totalRoyaltyCents, 80);
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 80);
    assert.equal(bal(engine.ROYALTY_ACCRUAL_ACCOUNT_ID), 80);
    assert.equal(bal("vex"), -80);
    // Third call is the true idempotent.
    const again = engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex",
      sourceTxId: "tx-a1", contentId: "child",
    });
    assert.equal(again.idempotent, true);
    assert.equal(bal(engine.ROYALTY_ACCRUAL_ACCOUNT_ID), 80);
  });

  it("accrual release cannot mint from an empty accrual account", () => {
    // Stranded/legacy state: accrual says 80c owed, account holds 0.
    engine.ensureRoyaltyTables(db);
    db.prepare(`INSERT INTO royalty_accruals (recipient_id, accrued_cents)
      VALUES ('aria', 80)`).run();
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "vex",
      recipients: [{ recipientId: "aria", contentId: "p1", generation: 0 }],
    });
    const r = engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex",
      sourceTxId: "tx-a1-mint", contentId: "child",
    });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(bal("aria"), 1976, "only the funded pool credits, less the coin fee");
    assert.ok(bal(engine.ROYALTY_ACCRUAL_ACCOUNT_ID) >= 0, "accrual account never negative");
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 80,
      "unfunded accrual stays accrued, honestly, until funded");
  });

  it("failed reverse/claim leave state untouched (transactional bodies)", () => {
    const q = quote4();
    engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex",
      sourceTxId: "tx-a1-rev", contentId: "child",
    });
    db.exec("ALTER TABLE economy_ledger RENAME TO economy_ledger_gone");
    assert.throws(() => engine.reverseRoyalties(db, { sourceTxId: "tx-a1-rev" }));
    db.exec("ALTER TABLE economy_ledger_gone RENAME TO economy_ledger");
    assert.equal(engine.getRoyaltyAccrual(db, "aria").accruedCents, 80,
      "failed reverse did not consume the accrual");
    const rev = engine.reverseRoyalties(db, { sourceTxId: "tx-a1-rev" });
    assert.equal(rev.accruedReversedCents, 80);
    assert.equal(bal("vex"), 0);
  });

  it("macro/music caller wraps engine settle + outer settle in one transaction", () => {
    const server = fs.readFileSync(path.join(root, "server", "server.js"), "utf8");
    const start = server.indexOf('register("marketplace", "purchaseWithRoyalties"');
    const seg = server.slice(start, server.indexOf('register("marketplace", "royalties"', start));
    assert.ok(seg.includes("db.transaction"), "paid sale settles inside db.transaction");
    const txAt = seg.indexOf("db.transaction");
    assert.ok(seg.indexOf("settleRoyaltyAllocations") > txAt ||
      seg.includes("settlePaidSale"), "engine settle inside the transaction scope");
    assert.ok(seg.includes("settleMusic"), "music outer settle present");
  });
});

describe("A2 allocation bounded by platform balance + idempotent", () => {
  it("declared profit above platform balance refused, zero rows; replay no double", async () => {
    const { distributeFee } = await import("../../economy/fee-split.js");
    // Platform balance 0, declare 100 at mature stage: refuse, no mint.
    const refused = distributeFee(db, {
      distributableFeeProfit: 100, reserveMonths: 12, sourceTxId: "alloc-1",
    });
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(refused.error, "allocation_exceeds_platform_balance");
    assert.equal(bal("__PLATFORM__"), 0);
    assert.equal(bal("__TREASURY__"), 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fee_distributions").get().n, 0);
    // Fund platform with real fee revenue, then allocate.
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('seed_fee','FEE',NULL,'__PLATFORM__',100,0,100,'complete','{}',datetime('now'))`).run();
    const ok = distributeFee(db, {
      distributableFeeProfit: 100, reserveMonths: 12, sourceTxId: "alloc-1",
    });
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.deepEqual(
      [ok.distribution.treasury, ok.distribution.operating, ok.distribution.payroll],
      [13, 26, 26]);
    assert.equal(bal("__FRAUD_RESERVE__"), 1000);
    assert.equal(bal("__TAX__"), 2500);
    assert.equal(bal("__PLATFORM__"), 0);
    // Replay same sourceTxId: idempotent, no double credit, no negative.
    const replay = distributeFee(db, {
      distributableFeeProfit: 100, reserveMonths: 12, sourceTxId: "alloc-1",
    });
    assert.ok(replay.ok && replay.idempotent, JSON.stringify(replay));
    assert.equal(bal("__TREASURY__"), 1300);
    assert.equal(bal("__PLATFORM__"), 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fee_distributions").get().n, 1);
    // Partial bound: declare more than remains -> refused honestly.
    const over = distributeFee(db, {
      distributableFeeProfit: 0.01, reserveMonths: 0, sourceTxId: "alloc-2",
    });
    assert.equal(over.ok, false);
    assert.equal(over.error, "allocation_exceeds_platform_balance");
    // Missing sourceTxId cannot be made idempotent: refused.
    const noSrc = distributeFee(db, { distributableFeeProfit: 1, reserveMonths: 0 });
    assert.equal(noSrc.ok, false);
  });
});

describe("A3 retired rates no longer presented; A4 preview = settlement", () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
  it("stray-rate grep: wallet/transfer/treasury/95% copies/registry/music", () => {
    const walletModel = read("concord-frontend/components/wallet/wallet-model.ts");
    assert.ok(!/transferRate: 0\.02|withdrawalRate: 0\.02|marketplaceRate: 0\.04|royaltyRate: 0\.02|minWithdrawCoins: 15/.test(walletModel),
      "LEDGER_FEES fallback is ruled (0 / 1% cap $25 / 6% / 0 / $5)");
    const ledgerBits = read("concord-frontend/components/wallet/LedgerBits.tsx");
    assert.ok(!/marketplace \+ .* coin|coin fee — they receive|coin fee on payout/.test(ledgerBits),
      "FeeTable copy is the ruled model");
    const transfer = read("concord-frontend/components/wallet/TransferFlow.tsx");
    assert.ok(!/TRANSFER_FEE_RATE = 0\.02|Fee \(2%\)/.test(transfer), "no 2% transfer quote");
    const treasury = read("concord-frontend/components/admin/TreasuryPanel.tsx");
    assert.ok(!/80\/10\/10|reserve80|operating10|payroll10|Reserves \(80%\)/.test(treasury),
      "TreasuryPanel shows staged allocation, not 80/10/10");
    const routes = read("server/economy/routes.js");
    assert.ok(!/reserve80|operating10|payroll10/.test(routes), "routes payload renamed");
    for (const rel of [
      "concord-frontend/components/concordia/recipes/RecipeAuthorPanel.tsx",
      "concord-frontend/components/film-studios/office/ReleaseDesk.tsx",
      "concord-frontend/components/photos/darkroom/Dialogs.tsx",
      "concord-frontend/components/photos/darkroom/Prints.tsx",
      "concord-frontend/components/podcast/press/Studio.tsx",
    ]) {
      assert.ok(!read(rel).includes("95%"), `${rel} quotes 94%, not 95%`);
    }
    const registry = read("server/lib/marketplace-lens-registry.js");
    assert.ok(!/creatorShare: 0\.95|platformFee: 0\.05|transactionFee: 0\.02|marketplaceFee: 0\.04|creatorShareUniversal: "95%"/.test(registry),
      "lens registry economics derive from policy registry");
    const music = read("server/domains/music-releases.js");
    assert.ok(!/creatorPoolCC: r2\(estimatedGross \* 0\.95\)/.test(music),
      "music creator pool is net after ruled 6%");
  });

  it("storefront preview rounds integer cents = settlement (fuzz incl $75.25)", async () => {
    const { royaltyCascadePreview } = await import("../../lib/storefront-record.js");
    const { marketplaceFeeCents } = await import("../../economy/policy-registry.js");
    assert.equal(royaltyCascadePreview(75.25).marketplaceFee, 3.01);
    assert.equal(royaltyCascadePreview(103.25).marketplaceFee, 4.13);
    assert.equal(royaltyCascadePreview(0).marketplaceFee, 0, "price-0 preview zero");
    for (let centsAmt = 0; centsAmt <= 200000; centsAmt += 7) {
      const price = centsAmt / 100;
      const preview = royaltyCascadePreview(price);
      assert.equal(Math.round(preview.marketplaceFee * 100), marketplaceFeeCents(centsAmt),
        `preview fee at $${price}`);
      assert.equal(
        Math.round(preview.creatorShareBeforeCascade * 100),
        centsAmt - marketplaceFeeCents(centsAmt), `preview net at $${price}`);
    }
  });
});

describe("B1 retired-rate sweep: whole server + frontend, allowlisted", () => {
  // Phase 2a Audit 2 B1: the A3 grep pin was scoped to the sites Audit 1
  // named, so retired rates survived elsewhere (computed 95/5 quotes,
  // BillingWorkbench 1.46%/4%/80-10-10/wheel, served lens-features and
  // openapi 95%, PostTutorialHints 95%). This pin scans ALL of server/
  // and concord-frontend/ source (tests, seed data, public assets and
  // node_modules excluded) for every retired-rate shape. A hit passes
  // only via the explicit allowlist below, each entry with its reason:
  // non-money uses (percentile/CI/confidence/opacity/similarity),
  // sparks-only game takes (CC refused / SPARKS currency, quote =
  // settlement there), historical migrations (append-only, never
  // edited), seed DTU content, or a line that itself labels the figure
  // retired/legacy/unruled/candidate-not-approved. Anything else is a
  // retired rate being presented or computed: fix it to the policy
  // registry / ruled 4% (96% creator before royalties).
  const PATTERNS = [
    ["mul095", /\*\s*0\.95\b/],
    ["mul95_100", /\*\s*95\s*\)?\s*\/\s*100/],
    ["pct95", /95\s*%/],
    ["split95_5", /95\s*\/\s*5\b/],
    ["fee5", /\b5\s*%\s*(?:platform|marketplace|royalty|fee|commission|cut|rake)|(?:platform|marketplace|royalty|fee|commission|cut|rake)[^\n]{0,40}?\b5\s*%/i],
    ["fee005", /(?:platformCut|platformFee|marketplaceFee|feeRate|creatorShare|MARKETPLACE_PURCHASE)[^\n]{0,40}0\.05(?!\s*%)|0\.05(?!\s*%)[^\n]{0,40}(?:platform|marketplace|royalty)/],
    // Retired 2027-01-01: 6% marketplace (94% kept), 1% cash-out, 5-coin
    // minimum and the 48-hour hold. Ruled now: 4% (96%), 2%, 15, 14 days.
    ["fee6mkt", /\b6\s*%\s*(?:marketplace|on every DTU sale|to treasury)|marketplace[^\n]{0,40}?\b6\s*%/i],
    ["fee2cash", /\b2\s*%\s*(?:cash-?out|withdrawal)|(?:cash-?out|withdrawal)[^\n]{0,40}?\b2\s*%/i],
    ["hold48", /(?:withdraw\w*|cash-?out|earned|earnings|settlement)[^\n]{0,40}\b48[\s-]?h(?:ours?|r)?\b|\b48[\s-]?h(?:ours?|r)?\b[^\n]{0,40}(?:withdraw\w*|cash-?out|earned|earnings|settlement)/i],
    ["pct146", /1\.46\s*%|0\.0146\b/],
    ["alloc801010", /80\s*\/\s*10\s*\/\s*10|80\s*%\s*(?:goes to\s*)?(?:treasury|reserve)|reserve80|operating10|payroll10/i],
    // 1% is ruled for cash-out, 2% for a royalty payout; anywhere else it is
    // the retired coin fee.
    ["fee2", /\b2\s*%\s*(?:coin|platform|marketplace|transfer)|(?:platform|marketplace|transfer)[^\n]{0,40}?\b2\s*%/i],
    ["min5", /(?:withdraw\w*|cash-?out)[^\n]{0,60}\$5\s*min(?:imum)?\b|(?:minWithdraw\w*|minimum withdrawal|withdrawal minimum|cash-?out minimum)[^\n]{0,30}\b5\b|\b5\s*(?:CC|coins?)\s*(?:minimum|min\b)|minimum[^\n]{0,20}\b5\s*(?:CC|coins?)/i],
    ["wheel", /royalty wheel|Gen\s?[123]\b[^\n]{0,40}(?:30|20|10)\s*%/i],
    ["keep94", /(?:keep|keeps|creator)[^\n]{0,30}\b94\s*%|\b94\s*%[^\n]{0,30}(?:sale|creator)/i],
    ["mktconst", /MARKETPLACE_FEE:\s*0\.06|marketplaceFee:\s*0\.06|MARKETPLACE_PURCHASE:\s*0\.0[56]|universalFeeRate/],
    ["depositcand", /3\.5\s*%\s*\+\s*\$?0\.30|deposit[^\n]{0,40}3\.5\s*%/i],
    // Phase 2a Audit 3 C1: retired COMBINED totals — 5.46% was the old
    // 4% marketplace + 1.46% coin sum (94.54% its creator-keep mirror);
    // 7.88% / 92.12% the old round-trip capture/keep pair. Word-boundary
    // shapes only, so coordinates/atomic masses (85.46, 165.460) pass.
    ["combined546", /(?<![0-9.])5\.46\s*(?:%|percent)|(?<![0-9.])0\.0546(?![0-9])/i],
    ["combined9454", /(?<![0-9.])94\.54\s*(?:%|percent)|(?<![0-9.])0\.9454(?![0-9])|\*\s*94\.54\s*\)?\s*\/\s*100/i],
    ["combined788", /(?<![0-9.])7\.88\s*(?:%|percent)|(?<![0-9.])0\.0788(?![0-9])/i],
    ["combined9212", /(?<![0-9.])92\.12\s*(?:%|percent)|(?<![0-9.])0\.9212(?![0-9])|\*\s*92\.12\s*\)?\s*\/\s*100/i],
  ];
  // A line that labels its own figure retired/legacy/unruled/candidate
  // is honest presentation, not a quote. Only for these patterns: a
  // computed quote (mul095 etc.) can never label its way out.
  // Combined-total patterns are deliberately NOT label-escapable: no
  // surface needs to restate a retired sum, even labelled (C1).
  const LABELLED_OK = new Set(["fee6mkt", "fee2cash", "hold48", "fee2", "alloc801010", "pct146", "split95_5", "wheel", "depositcand"]);
  const LABEL_RE = /retired|legacy|unruled|previously claimed|never 80|not approved|candidate|removed/i;
  // [patterns, files, reason] — file-scoped non-money uses.
  const ALLOW_FILES = [
    [["mul095"], [
      "concord-frontend/components/world-lens/SeasonalEffects.tsx",
      "concord-frontend/lib/concordia/eye-parallax-shader.ts",
      "concord-frontend/lib/daw/sounds/preview.ts",
      "concord-frontend/lib/daw/stock-sounds.ts",
      "concord-frontend/lib/photos/develop.js",
      "concord-frontend/lib/world-lens/character-schema.ts",
      "concord-frontend/lib/world-lens/procedural-buildings.ts",
      "concord-frontend/lib/world-lens/world-deformation.ts",
      "server/domains/admin.js", "server/domains/aviation.js",
      "server/domains/debug.js", "server/domains/healthcare.js",
      "server/domains/platform.js", "server/domains/podcast.js",
      "server/domains/queue.js", "server/domains/sim.js",
      "server/domains/wallet.js", "server/emergent/hlr-engine.js",
      "server/lib/creature-crossbreeding.js",
      "server/lib/darkroom/develop.js",
      "server/lib/ecosystem/creature-behaviors.js",
      "server/lib/forge-template-generator.js",
      "server/lib/foundation-qualia-bridge.js",
      "server/lib/request-trace.js",
      "server/lib/runtime/cognitive-mission-bench.js",
      "server/scripts/harness-ops.mjs",
    ], "percentile index / decay / geometry / playback-progress factor, not money"],
    [["pct95"], [
      "concord-frontend/components/forestry/CruisePanel.tsx",
      "concord-frontend/components/frontier/panels/PaillierPanel.tsx",
      "concord-frontend/components/hr/BlsSeriesExplorer.tsx",
      "concord-frontend/components/hr/BlsWageForecast.tsx",
      "concord-frontend/components/hypothesis/ExperimentDesignPanel.tsx",
      "concord-frontend/components/hypothesis/StatsWorkbench.tsx",
      "concord-frontend/components/science/ArtifactsPanel.tsx",
      "concord-frontend/components/supplychain/SupplyChainPlanner.tsx",
      "concord-frontend/components/temporal/ForecastWorkbench.tsx",
      "concord-frontend/components/world-lens/SecretsDiscovery.tsx",
      "concord-frontend/lib/artistry/dedup.ts",
      "concord-frontend/lib/artistry/types.ts",
      "concord-frontend/lib/world-lens/blood-decal.ts",
      "server/domains/anon.js", "server/domains/forestry.js",
      "server/domains/grounding.js", "server/domains/hr.js",
      "server/domains/hypothesis.js", "server/domains/retail.js",
      "server/domains/supplychain.js", "server/domains/wellness.js",
      "server/emergent/breakthrough-clusters.js",
      "server/lib/affect-salience.js", "server/lib/awareness-loop.js",
      "server/lib/binary-protocol.js", "server/lib/chat-agent.js",
      "server/lib/chat/numeric-trace.js",
      "server/lib/conkay/build/uncertainty.js",
      "server/lib/conkay/cfd/force-coeffs.js",
      "server/lib/conkay/physics/solvers/aero-cfd.js",
      "server/lib/conkay/physics/solvers/surrogate-build.js",
      "server/lib/conkay/physics/solvers/traction-battery.js",
      "server/lib/conkay/physics/solvers/uq-propagate.js",
      "server/lib/ecosystem/releasers.js",
      "server/lib/evo-asset/game-lod.js",
      "server/lib/memory-pressure.js",
      "server/lib/runtime/claim-methodology.js",
      "server/lib/runtime/dhtp-rs-freeze.js",
      "server/lib/runtime/dhtp-rs-report.js",
    ], "95% CI / credible interval / confidence / similarity / efficiency / share-of-traffic, not a creator share"],
    [["fee2"], [
      "concord-frontend/components/concordia/world/ArenaPanel.tsx",
      "server/routes/wagers.js",
    ], "sparks-only wager rake; CC wagers refused in the same handler, quote = sparks settlement"],
    [["fee2"], ["server/lib/artifact-store.js"],
      "'top 2% surface to users' ranking share, not a fee"],
    [["alloc801010"], ["server/domains/robotics.js"],
      "battery safe-runtime 80% reserve factor, not fee allocation"],
    [["pct146", "alloc801010"], [
      "server/migrations/399_ledger_bounty_types.js",
      "server/migrations/008_economic_system.js",
    ], "historical migration comments; migrations are append-only and never edited"],
    [["wheel"], ["server/dtus.js"],
      "seed DTU summary content naming the retired wheel as a model, no rate presented"],
  ];
  // [pattern, file, lineIncludes, reason] — line-scoped, for files that
  // also carry real money code (a file-wide pass would mask a relapse).
  const ALLOW_LINES = [
    ["mul095", "concord-frontend/components/conkay/workshop/sculpt/SculptStage.tsx", "(middle.z - low) * 0.95", "3D camera aim height, not a fee split"],
    ["mul095", "server/server.js", "length * 0.95", "percentile index"],
    ["mul095", "server/server.js", "stemVec", "embedding vector jitter"],
    ["mul095", "server/server.js", "confidence * 0.95", "confidence decay"],
    ["mul095", "server/domains/marketplace.js", "suggestedPrice", "price suggestion 5% under median, not a fee split"],
    ["mul095", "server/domains/marketplace.js", "aggressive:", "pricing-strategy suggestion under min, not a fee split"],
    ["mul095", "concord-frontend/lib/world-lens/creature-anatomy.ts", "under * 0.95", "creature body taper, geometry"],
    ["mul095", "concord-frontend/lib/world-lens/creature-anatomy.ts", "add(add(e, look, r * 0.95)", "eye glint position, geometry"],
    ["pct95", "concord-frontend/components/analytics/GreenBar.tsx", "BOOTSTRAP 95% CI", "bootstrap confidence interval, not a creator share"],
    ["mul095", "server/domains/marketplace.js", "competitive:", "pricing-strategy suggestion under median, not a fee split"],
  ];
  const allowed = (pattern, rel, line) => {
    if (LABELLED_OK.has(pattern) && LABEL_RE.test(line)) return true;
    for (const [pats, files] of ALLOW_FILES) {
      if (pats.includes(pattern) && files.includes(rel)) return true;
    }
    return ALLOW_LINES.some(([p, f, inc]) => p === pattern && f === rel && line.includes(inc));
  };

  it("the patterns catch every retired rate and let every ruled one pass", () => {
    const hits = (line) => PATTERNS.filter(([, rx]) => rx.test(line)).map(([n]) => n);
    for (const [name, line] of [
      ["fee6mkt", "a 6% marketplace fee"], ["fee6mkt", "Marketplace fee: 6%"],
      ["fee2cash", "2% cash-out fee"], ["fee2cash", "Withdrawal fee is 2%"],
      ["min5", "MIN_WITHDRAW: minimum withdrawal 5"], ["min5", "a 5 coin minimum"], ["min5", "cash-out 1% capped $25, $5 minimum"],
      ["hold48", "earnings are held for 48 hours"], ["hold48", "48h hold before you withdraw"],
      ["keep94", "creators keep 94%"], ["keep94", "94% of every sale"],
      ["mktconst", "MARKETPLACE_PURCHASE: 0.06,"],
    ]) assert.ok(hits(line).includes(name), `${name} must catch: ${line}`);
    for (const line of [
      "a 4% marketplace fee", "Marketplace fee: 4%", "1% cash-out fee", "Withdrawal fee is 1%",
      "minimum withdrawal 15", "a 15 coin minimum", "earnings are held for 14 days",
      "creators keep 96%", "MARKETPLACE_PURCHASE: 0.04,", "buying coins has a $5 minimum", "a 2% fee on royalty payouts",
    ]) assert.deepEqual(hits(line), [], `ruled wording must pass: ${line}`);
  });

  it("no retired rate presented or computed anywhere outside the allowlist", () => {
    const SKIP_DIRS = new Set(["node_modules", ".next", "tests", "__tests__", "public", "data"]);
    const EXT = /\.(js|ts|tsx|jsx|mjs|cjs)$/;
    const violations = [];
    let scanned = 0;
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); continue; }
        if (!EXT.test(e.name) || /\.test\./.test(e.name)) continue;
        const rel = path.relative(root, p).split(path.sep).join("/");
        scanned += 1;
        const content = fs.readFileSync(p, "utf8");
        if (!PATTERNS.some(([, rx]) => rx.test(content))) continue;
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          for (const [name, rx] of PATTERNS) {
            if (rx.test(lines[i]) && !allowed(name, rel, lines[i])) {
              violations.push(`${rel}:${i + 1} [${name}] ${lines[i].trim().slice(0, 160)}`);
            }
          }
        }
      }
    };
    walk(path.join(root, "server"));
    walk(path.join(root, "concord-frontend"));
    assert.ok(scanned > 5000, `sweep actually scanned the tree (${scanned} files)`);
    assert.deepEqual(violations, [],
      `retired rates still presented/computed (fix to registry/ruled 4%, or allowlist with reason):\n${violations.join("\n")}`);
  });

  it("quote surfaces compute from the policy mirror cents math = settlement", async () => {
    const { marketplaceFeeCents } = await import("../../economy/policy-registry.js");
    const mirror = fs.readFileSync(path.join(root, "concord-frontend/lib/economic-policy.ts"), "utf8");
    // The mirror exports the same integer-cents quote the server settles.
    assert.match(mirror, /export function marketplaceQuoteCents/);
    assert.match(mirror, /Math\.round\(grossCents \* ECONOMIC_POLICY_MIRROR\.marketplaceRate\)/);
    for (const rel of [
      "concord-frontend/components/music/liner/ForArtists.tsx",
      "concord-frontend/components/education/reading/Studio.tsx",
      "concord-frontend/components/animation/table/PublishDesk.tsx",
      "concord-frontend/components/film-studios/office/ReleaseDesk.tsx",
      "concord-frontend/components/marketplace/MarketplaceProvider.tsx",
    ]) {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      assert.ok(src.includes("economic-policy"), `${rel} quotes from the policy mirror`);
    }
    // Mirror math restated here against the registry across the fuzz range.
    for (let centsAmt = 0; centsAmt <= 200000; centsAmt += 7) {
      assert.equal(Math.round(centsAmt * 0.04), marketplaceFeeCents(centsAmt));
    }
  });
});

describe("A5 escrow micro-claim state + claim authorization", () => {
  const escrowSale = (gross, sourceTxId) => {
    const q = engine.quoteRoyalties({
      gross, sellerId: "vex",
      recipients: [{ recipientId: "ghost", contentId: "p1", generation: 0, valid: false }],
    });
    engine.settleRoyaltyAllocations(db, {
      allocations: q.allocations, sellerId: "vex", sourceTxId, contentId: "child",
    });
    return q;
  };

  it("micro-claim accrues honestly; refund reverses claimed accrual, no double benefit", () => {
    const q = escrowSale(2, "tx-a5-micro"); // pool 40c escrowed
    assert.equal(q.poolCents, 40);
    assert.equal(bal(engine.ROYALTY_ESCROW_ACCOUNT_ID), 40);
    const claim = engine.claimRoyaltyEscrow(db, {
      recipientId: "ghost", claimTo: "ghost", actorId: "ghost",
    });
    assert.ok(claim.ok, JSON.stringify(claim));
    assert.equal(claim.claimedCents, 40);
    assert.equal(claim.credited, false, "micro claim accrues, not credited");
    assert.equal(engine.getRoyaltyAccrual(db, "ghost").accruedCents, 40);
    const row = db.prepare(
      "SELECT * FROM royalty_allocations WHERE source_tx_id='tx-a5-micro'").get();
    assert.equal(row.escrow_cents, 0);
    assert.equal(row.accrued_cents, 40, "state says accrued");
    assert.equal(row.credited_cents, 0, "state does not claim credited");
    assert.equal(row.status, "accrued");
    // Refund: accrued (claimed) reverses first, seller made whole,
    // recipient keeps nothing and owes no offset.
    const rev = engine.reverseRoyalties(db, { sourceTxId: "tx-a5-micro" });
    assert.equal(rev.accruedReversedCents, 40, JSON.stringify(rev));
    assert.equal(rev.offsetCents, 0);
    assert.equal(engine.getRoyaltyAccrual(db, "ghost").accruedCents, 0);
    assert.equal(engine.getRoyaltyOffset(db, "ghost").offsetCents, 0);
    assert.equal(bal("vex"), 0, "seller made whole from accrued pool");
    assert.equal(bal("ghost"), 0);
    assert.equal(bal(engine.ROYALTY_ACCRUAL_ACCOUNT_ID), 0);
  });

  it("claim requires authenticated recipient (or recorded authorized admin)", () => {
    escrowSale(100, "tx-a5-auth"); // 2016c escrowed
    const mallory = engine.claimRoyaltyEscrow(db, {
      recipientId: "ghost", claimTo: "mallory",
    });
    assert.equal(mallory.ok, false, JSON.stringify(mallory));
    assert.equal(bal("mallory"), 0);
    const impersonator = engine.claimRoyaltyEscrow(db, {
      recipientId: "ghost", claimTo: "mallory", actorId: "mallory",
    });
    assert.equal(impersonator.ok, false);
    assert.equal(bal("mallory"), 0);
    assert.equal(bal(engine.ROYALTY_ESCROW_ACCOUNT_ID), 2016, "escrow intact");
    const own = engine.claimRoyaltyEscrow(db, {
      recipientId: "ghost", claimTo: "ghost", actorId: "ghost",
    });
    assert.ok(own.ok && own.credited, JSON.stringify(own));
    assert.equal(bal("ghost"), 1976);
    const row = db.prepare(
      "SELECT * FROM royalty_allocations WHERE source_tx_id='tx-a5-auth'").get();
    assert.equal(row.credited_cents, 2016);
    assert.equal(row.escrow_cents, 0);
    assert.equal(row.status, "credited");
    // Refund after credited claim: future-earnings offset, no cash clawback.
    const rev = engine.reverseRoyalties(db, { sourceTxId: "tx-a5-auth" });
    assert.equal(rev.offsetCents, 2016);
    assert.equal(bal("ghost"), 1976);
    assert.equal(engine.getRoyaltyOffset(db, "ghost").offsetCents, 2016);
  });
});

describe("A6-A9 hardening", () => {
  it("A6 resident earnings refuse nonexistent resident, no platform fee row", async () => {
    const { recordResidentEarnings } = await import("../../lib/ai-residents.js");
    db.exec(`CREATE TABLE IF NOT EXISTS ai_residents (
      npc_id TEXT PRIMARY KEY, owner_user_id TEXT, earnings_cc REAL NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS reward_ledger (
      id TEXT PRIMARY KEY, user_id TEXT, kind TEXT, amount_cc REAL, ts INTEGER, ref_id TEXT);`);
    const ghost = recordResidentEarnings(db, "no-such-npc", 100);
    assert.equal(ghost.ok, false, JSON.stringify(ghost));
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS n FROM reward_ledger WHERE kind='resident_platform_fee'").get().n, 0);
    db.prepare("INSERT INTO ai_residents (npc_id, owner_user_id) VALUES ('npc1','owner1')").run();
    // Phase 2b-1: earnings settle canonical CC from a real payer
    // (money already on in-file).
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('seed_payer','TOKEN_PURCHASE',NULL,'payer1',1000,0,1000,'complete','{}',datetime('now'))`).run();
    const real = recordResidentEarnings(db, "npc1", 100,
      { payerId: "payer1", refId: "a6:resident" });
    assert.ok(real.ok && real.ownerShare === 96 && real.platformFee === 4, JSON.stringify(real));
  });

  it("A7 writer census enumerates royalty engine entry points (plant)", async () => {
    const { WRITER_PATTERNS } = await import("../../economy/writer-registry.js");
    const plant = [
      "settleRoyaltyAllocations(db, {});",
      "reverseRoyalties(db, {});",
      "claimRoyaltyEscrow(db, {});",
      "const x = { settleRoyaltyAllocations: renamed };",
      'engine["claimRoyaltyEscrow"](db, {});',
    ].join("\n");
    for (const name of ["settleRoyaltyAllocations", "reverseRoyalties", "claimRoyaltyEscrow"]) {
      const pattern = WRITER_PATTERNS.find(([n]) => n === name)?.[1];
      assert.ok(pattern, `${name} pattern registered`);
      assert.ok(new RegExp(pattern.source, "g").test(plant), `${name} plant caught`);
    }
    const alias = WRITER_PATTERNS.find(([n]) => n === "destructured-writer-rename")[1];
    assert.ok(new RegExp(alias.source, "g").test(plant), "renamed engine writer caught");
    const bracket = WRITER_PATTERNS.find(([n]) => n === "bracket-writer-access")[1];
    assert.ok(new RegExp(bracket.source, "g").test(plant), "bracket engine writer caught");
  });

  it("A8 verification-scorecard imports resolve against registry exports", () => {
    const src = fs.readFileSync(
      path.join(root, "server", "tests", "verification-scorecard.test.js"), "utf8");
    assert.ok(!/FEE_SPLIT|UNIVERSAL_FEE_RATE/.test(src), "removed exports not imported");
    assert.ok(!/80\/10\/10|80%/.test(src), "scorecard asserts ruled allocation, not 80/10/10");
  });

  it("A9 netCents override validated; ent_/__ESCROW__ recipients escrow", () => {
    assert.throws(() => engine.quoteRoyalties({
      grossCents: 10000, netCents: 20000,
      recipients: [{ recipientId: "aria", generation: 0 }],
    }), /invalid_net/);
    assert.throws(() => engine.quoteRoyalties({
      grossCents: 10000, netCents: -1,
      recipients: [{ recipientId: "aria", generation: 0 }],
    }), /invalid_net/);
    const q = engine.quoteRoyalties({
      gross: 100, sellerId: "vex",
      recipients: [
        { recipientId: "ent_9", contentId: "p1", generation: 0 },
        { recipientId: "__ESCROW__", contentId: "p2", generation: 1 },
      ],
    });
    assert.ok(q.allocations.every(a => a.escrow), "non-human recipients escrow, never paid direct");
  });

  it("A9 frontend royalty mirror: largest-remainder cents + weights", () => {
    const mirror = fs.readFileSync(
      path.join(root, "concord-frontend", "lib", "music", "royalty-cascade.ts"), "utf8");
    assert.ok(/largest-remainder|largestRemainder/i.test(mirror), "mirror allocates remainder cents");
    assert.ok(/weight/.test(mirror), "mirror honours citation weights");
    assert.ok(!/Math\.floor\(netRevenue \* rate \* 100\)/.test(mirror),
      "mirror no longer floors per-ancestor");
  });
});
