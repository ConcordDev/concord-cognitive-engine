// economy/writer-registry.js
// Phase 1 slice 1 — CI enumeration of every ledger-writer and
// entitlement-granter entry point (Concord Economy, 2026-12-26 rulings:
// paid content is never free; money OFF until the owner's activation ruling).
//
// Basis: reconciled against HEAD c6dbc7a5ed (audit fe8d12a757). The test
// server/tests/economy/writer-enumeration.test.js scans server/**/*.{js,mjs,cjs}
// (excluding tests/, migrations/, node_modules/, *.test.js) for
// WRITER_PATTERNS and fails if any file+pattern site count differs from
// WRITER_REGISTRY — a new writer, or a new call site in an existing file,
// cannot land unregistered. Counts include definitions/comments where
// pinned as definition-or-comment; that is deliberate (any change forces
// a conscious registry edit + classification).
//
// Classification = required Phase-1 end state, not audit-time state:
//   gated-money-off      paid movement refuses while CONCORD_MONEY_LIVE!=="1"
//   carveout             refund/clawback/correction/earned-withdrawal survives
//   entitlement          grant site: only after verified settlement, or price-0
//   system               internal writer reached only via a gated/carveout entry
//   free-or-gameplay     price-0 / Sparks / world resources (no fiat value)
//   legacy-credits       retired concordia_credits column (not ledger CC)
//   retired              staking yield / CC wagering: no accrual or payout
//   definition-or-comment pinned false positive (definition or prose)
//
// Frontend callers reach these backend entries only (e.g. durable
// entitlement via concord-frontend/lib/api/client.ts purchaseListing;
// purchaseWithRoyalties via PurchaseButton/BrowsePanel) — no frontend
// code writes the ledger directly.

// Writer function names, for alias/destructure/bracket-access shapes
// (Audit 1 D8): renaming an import must not evade enumeration.
const WRITER_FN_NAMES =
  "recordTransactionBatch|recordTransaction|executeMarketplacePurchase|executeTransfer|" +
  "executePurchase|executeReversal|creditWallet|debitWallet|mintCoins|burnCoins|" +
  "distributeRoyalties|distributeFee|purchaseListing|purchaseArtifact|purchaseDTU|" +
  "tipContent|postBounty|claimBounty|processStripeWithdrawal|processWithdrawal|" +
  "requestWithdrawal|createCheckoutSession|handleWebhook|grantTestCredit|" +
  "transferToReserve|creditOperatingWallet|debitReserveAccount|clawbackPurchase|" +
  "restorePurchase|executeCorrection|payChargeback|settleMusic|chargeMacroCall|" +
  "grantPurchaseScopes|dtuGrantPurchaseScopes|" +
  "settleRoyaltyAllocations|reverseRoyalties|claimRoyaltyEscrow|settleTransaction";

// Audit 2 E3 shapes: a comment between a writer name and its call paren
// (recordTransaction /*x*/ (), a schema-qualified table
// (INSERT INTO main.economy_ledger), and DELETE FROM the ledger /
// entitlement tables must not evade enumeration either.
const CALL_GAP = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\n]*(?:\n|$))*`;
const callRe = (name) => new RegExp(`\\b${name}${CALL_GAP}\\(`, "g");
const SCHEMA_PREFIX = '(?:["\'`\\[]?[A-Za-z_]\\w*["\'`\\]]?\\s*\\.\\s*)?';
const insertRe = (table) => new RegExp(
  `\\b(?:INSERT(?:\\s+OR\\s+\\w+)?|REPLACE)\\s+INTO\\s+${SCHEMA_PREFIX}["'\`\\[]?(?:${table})\\b`, "gi");
const updateRe = (table) => new RegExp(
  `\\bUPDATE\\s+${SCHEMA_PREFIX}["'\`\\[]?(?:${table})\\b`, "gi");
const deleteRe = (table) => new RegExp(
  `\\bDELETE\\s+FROM\\s+${SCHEMA_PREFIX}["'\`\\[]?(?:${table})\\b`, "gi");

export const WRITER_PATTERNS = Object.freeze([
  ["recordTransaction", callRe("recordTransaction")],
  ["recordTransactionBatch", callRe("recordTransactionBatch")],
  ["executeTransfer", callRe("executeTransfer")],
  ["executePurchase", callRe("executePurchase")],
  ["executeMarketplacePurchase", callRe("executeMarketplacePurchase")],
  ["executeReversal", callRe("executeReversal")],
  ["insert-economy-ledger", insertRe("economy_ledger")],
  ["insert-entitlements", insertRe("entitlements")],
  ["insert-dtu-ownership", insertRe("dtu_ownership")],
  ["insert-licenses", insertRe("creative_usage_licenses|dtu_licenses")],
  ["insert-purchases", insertRe("purchases")],
  ["insert-skill-purchases", insertRe("skill_purchases")],
  ["insert-storefront-intents", insertRe("storefront_purchase_intents")],
  ["creditWallet", callRe("creditWallet")],
  ["debitWallet", callRe("debitWallet")],
  ["mintCoins", callRe("mintCoins")],
  ["burnCoins", callRe("burnCoins")],
  ["users-balance-column", /UPDATE users SET[^;]*?(?:sparks|concordia_credits)/gi],
  ["distributeRoyalties", callRe("distributeRoyalties")],
  // Audit 1 A7: the royalty engine's own writer entry points — a new
  // file calling them directly must not evade enumeration.
  ["settleRoyaltyAllocations", callRe("settleRoyaltyAllocations")],
  ["reverseRoyalties", callRe("reverseRoyalties")],
  ["claimRoyaltyEscrow", callRe("claimRoyaltyEscrow")],
  // Phase 2b-1: the canonical settle entry — every new caller registers.
  ["settleTransaction", callRe("settleTransaction")],
  ["distributeFee", callRe("distributeFee")],
  ["purchaseListing", callRe("purchaseListing")],
  ["purchaseArtifact", callRe("purchaseArtifact")],
  ["purchaseDTU", callRe("purchaseDTU")],
  ["tipContent", callRe("tipContent")],
  ["postBounty", callRe("postBounty")],
  ["claimBounty", callRe("claimBounty")],
  ["processWithdrawal", callRe("processWithdrawal")],
  ["processStripeWithdrawal", callRe("processStripeWithdrawal")],
  ["requestWithdrawal", callRe("requestWithdrawal")],
  ["createCheckoutSession", callRe("createCheckoutSession")],
  ["handleWebhook", callRe("handleWebhook")],
  ["grantTestCredit", callRe("grantTestCredit")],
  ["transferToReserve", callRe("transferToReserve")],
  ["creditOperatingWallet", callRe("creditOperatingWallet")],
  ["debitReserveAccount", callRe("debitReserveAccount")],
  ["clawback", callRe("(?:clawbackPurchase|restorePurchase|executeCorrection)")],
  ["payChargeback", callRe("payChargeback")],
  ["settleMusic", callRe("settleMusic")],
  ["chargeMacroCall", callRe("chargeMacroCall")],
  ["macro-marketplace-purchase", /register\(\s*["']marketplace["']\s*,\s*["']purchase["']\s*,/g],
  ["macro-purchase-with-royalties", /register\(\s*["']marketplace["']\s*,\s*["']purchaseWithRoyalties["']\s*,/g],
  // Audit 1 D8 shapes: entitlement granter, renamed/bracket writer
  // access, ledger/entitlement UPDATE-in-place, new entitlement-like
  // tables. Residual honestly named: a table name split across string
  // concatenation ("economy_" + "ledger") still evades static patterns.
  ["grantPurchaseScopes", callRe("(?:dtuGrantPurchaseScopes|grantPurchaseScopes)")],
  ["aliased-writer-import", new RegExp(`\\b(?:${WRITER_FN_NAMES})\\s+as\\s+[A-Za-z_$][\\w$]*`, "g")],
  ["destructured-writer-rename", new RegExp(`\\b(?:${WRITER_FN_NAMES})\\s*:\\s*[A-Za-z_$][\\w$]*`, "g")],
  ["bracket-writer-access", new RegExp(`\\[\\s*["'](?:${WRITER_FN_NAMES})["']\\s*\\]${CALL_GAP}\\(`, "g")],
  ["update-economy-ledger", updateRe("economy_ledger")],
  ["update-entitlements", updateRe("entitlements|dtu_ownership")],
  ["delete-economy-ledger", deleteRe("economy_ledger")],
  ["delete-entitlements", deleteRe("entitlements|dtu_ownership")],
  ["insert-entitlement-like", new RegExp(
    `\\b(?:INSERT(?:\\s+OR\\s+\\w+)?|REPLACE)\\s+INTO\\s+${SCHEMA_PREFIX}["'\`\\[]?(?!(?:entitlements|dtu_ownership|creative_usage_licenses|dtu_licenses|skill_purchases|storefront_purchase_intents|purchases)\\b)\\w*(?:entitlement|ownership|_licenses?|_purchases?)\\w*`, "gi")],
]);

export const WRITER_CLASSIFICATIONS = Object.freeze([
  "gated-money-off", "carveout", "entitlement", "system",
  "free-or-gameplay", "legacy-credits", "retired", "definition-or-comment",
]);

// [file, pattern, siteCount, classification]
export const WRITER_REGISTRY = Object.freeze([
  ["server/domains/crime.js", "claimBounty", 1, "free-or-gameplay"],
  ["server/domains/gamedesign.js", "distributeRoyalties", 1, "definition-or-comment"],
  ["server/domains/market-board.js", "executeTransfer", 1, "gated-money-off"],
  ["server/domains/market-board.js", "recordTransactionBatch", 1, "gated-money-off"],
  ["server/domains/market-house.js", "distributeRoyalties", 1, "gated-money-off"],
  ["server/domains/market-house.js", "purchaseListing", 2, "gated-money-off"],
  ["server/domains/marketplace.js", "executeMarketplacePurchase", 1, "gated-money-off"],
  ["server/domains/podcast-studio.js", "tipContent", 1, "gated-money-off"],
  ["server/domains/real-estate.js", "mintCoins", 1, "gated-money-off"],
  ["server/domains/staking.js", "recordTransaction", 1, "retired"],
  ["server/domains/wallet.js", "executeTransfer", 1, "gated-money-off"],
  ["server/durable.js", "executeMarketplacePurchase", 1, "gated-money-off"],
  ["server/durable.js", "insert-entitlements", 1, "entitlement"],
  ["server/economy/balances.js", "executeTransfer", 1, "definition-or-comment"],
  ["server/economy/chargeback-handler.js", "payChargeback", 1, "carveout"],
  ["server/economy/coin-service.js", "burnCoins", 1, "gated-money-off"],
  ["server/economy/coin-service.js", "executePurchase", 1, "definition-or-comment"],
  ["server/economy/coin-service.js", "mintCoins", 1, "gated-money-off"],
  ["server/economy/commission-service.js", "executeTransfer", 4, "gated-money-off"],
  ["server/economy/creative-marketplace.js", "insert-licenses", 1, "entitlement"],
  ["server/economy/creative-marketplace.js", "purchaseArtifact", 1, "gated-money-off"],
  ["server/economy/creative-marketplace.js", "settleTransaction", 1, "gated-money-off"],
  ["server/economy/creator-economy-routes.js", "distributeRoyalties", 1, "gated-money-off"],
  ["server/economy/creator-economy-routes.js", "executeMarketplacePurchase", 1, "gated-money-off"],
  ["server/economy/dtu-pipeline.js", "insert-dtu-ownership", 2, "entitlement"],
  ["server/economy/emergent-accounts.js", "creditOperatingWallet", 1, "gated-money-off"],
  ["server/economy/emergent-accounts.js", "debitReserveAccount", 1, "gated-money-off"],
  ["server/economy/emergent-accounts.js", "recordTransactionBatch", 4, "gated-money-off"],
  ["server/economy/emergent-accounts.js", "transferToReserve", 1, "gated-money-off"],
  ["server/economy/fee-split.js", "distributeFee", 1, "system"],
  ["server/economy/fee-split.js", "recordTransactionBatch", 1, "system"],
  ["server/economy/ledger.js", "insert-economy-ledger", 4, "system"],
  ["server/economy/ledger.js", "recordTransaction", 1, "system"],
  ["server/economy/ledger.js", "recordTransactionBatch", 1, "system"],
  ["server/economy/lens-culture.js", "purchaseArtifact", 1, "gated-money-off"],
  ["server/economy/lens-economy-wiring.js", "claimBounty", 1, "gated-money-off"],
  ["server/economy/lens-economy-wiring.js", "distributeRoyalties", 1, "gated-money-off"],
  ["server/economy/lens-economy-wiring.js", "executeTransfer", 4, "gated-money-off"],
  ["server/economy/lens-economy-wiring.js", "insert-dtu-ownership", 1, "entitlement"],
  ["server/economy/lens-economy-wiring.js", "postBounty", 1, "gated-money-off"],
  ["server/economy/lens-economy-wiring.js", "purchaseDTU", 1, "gated-money-off"],
  ["server/economy/lens-economy-wiring.js", "tipContent", 1, "gated-money-off"],
  ["server/economy/marketplace-service.js", "distributeRoyalties", 1, "gated-money-off"],
  ["server/economy/marketplace-service.js", "executeMarketplacePurchase", 1, "gated-money-off"],
  ["server/economy/marketplace-service.js", "purchaseListing", 1, "gated-money-off"],
  ["server/economy/purchase-clawback.js", "burnCoins", 1, "carveout"],
  ["server/economy/purchase-clawback.js", "mintCoins", 1, "carveout"],
  ["server/economy/purchase-clawback.js", "recordTransactionBatch", 2, "carveout"],
  ["server/economy/purchases.js", "insert-purchases", 1, "system"],
  ["server/economy/reconciliation.js", "clawback", 1, "carveout"],
  ["server/economy/reconciliation.js", "recordTransactionBatch", 3, "carveout"],
  ["server/economy/rights-enforcement.js", "insert-licenses", 1, "entitlement"],
  ["server/economy/routes.js", "clawback", 3, "gated-money-off"],
  ["server/economy/routes.js", "createCheckoutSession", 1, "gated-money-off"],
  ["server/economy/routes.js", "executeMarketplacePurchase", 1, "gated-money-off"],
  ["server/economy/routes.js", "executePurchase", 1, "gated-money-off"],
  ["server/economy/routes.js", "executeReversal", 1, "gated-money-off"],
  ["server/economy/routes.js", "executeTransfer", 1, "gated-money-off"],
  ["server/economy/routes.js", "handleWebhook", 1, "gated-money-off"],
  ["server/economy/routes.js", "mintCoins", 1, "gated-money-off"],
  ["server/economy/routes.js", "processStripeWithdrawal", 1, "gated-money-off"],
  ["server/economy/routes.js", "processWithdrawal", 1, "gated-money-off"],
  ["server/economy/routes.js", "purchaseListing", 1, "gated-money-off"],
  ["server/economy/routes.js", "requestWithdrawal", 1, "gated-money-off"],
  ["server/economy/routes.js", "transferToReserve", 1, "gated-money-off"],
  ["server/economy/royalty-cascade.js", "distributeRoyalties", 1, "system"],
  ["server/economy/royalty-cascade.js", "settleTransaction", 1, "gated-money-off"],
  ["server/economy/royalty-engine.js", "recordTransactionBatch", 4, "gated-money-off"],
  ["server/economy/royalty-engine.js", "settleRoyaltyAllocations", 1, "system"],
  ["server/economy/royalty-engine.js", "reverseRoyalties", 1, "carveout"],
  ["server/economy/royalty-engine.js", "claimRoyaltyEscrow", 1, "system"],
  ["server/economy/stripe.js", "burnCoins", 1, "gated-money-off"],
  ["server/economy/stripe.js", "createCheckoutSession", 1, "gated-money-off"],
  ["server/economy/stripe.js", "executePurchase", 1, "gated-money-off"],
  ["server/economy/stripe.js", "handleWebhook", 1, "gated-money-off"],
  ["server/economy/stripe.js", "mintCoins", 2, "gated-money-off"],
  ["server/economy/stripe.js", "processStripeWithdrawal", 1, "gated-money-off"],
  ["server/economy/stripe.js", "recordTransactionBatch", 3, "gated-money-off"],
  ["server/economy/transfer.js", "executeMarketplacePurchase", 1, "gated-money-off"],
  ["server/economy/transfer.js", "executePurchase", 2, "gated-money-off"],
  ["server/economy/transfer.js", "executeReversal", 2, "gated-money-off"],
  ["server/economy/transfer.js", "executeTransfer", 1, "gated-money-off"],
  ["server/economy/transfer.js", "recordTransactionBatch", 2, "gated-money-off"],
  ["server/economy/transfer.js", "settleTransaction", 2, "gated-money-off"],
  ["server/economy/transaction-engine.js", "recordTransactionBatch", 1, "gated-money-off"],
  ["server/economy/transaction-engine.js", "settleRoyaltyAllocations", 1, "gated-money-off"],
  ["server/economy/transaction-engine.js", "settleTransaction", 2, "definition-or-comment"],
  ["server/economy/treasury-ops.js", "distributeFee", 1, "system"],
  ["server/economy/treasury-ops.js", "recordTransactionBatch", 1, "gated-money-off"],
  ["server/economy/recon-worker.js", "recordTransactionBatch", 1, "system"],
  ["server/economy/treasury.js", "payChargeback", 1, "carveout"],
  ["server/economy/treasury.js", "recordTransactionBatch", 1, "carveout"],
  ["server/economy/wallet-clarity.js", "executePurchase", 1, "gated-money-off"],
  ["server/economy/wallet-clarity.js", "grantTestCredit", 2, "gated-money-off"],
  ["server/economy/wallet-clarity.js", "mintCoins", 1, "gated-money-off"],
  ["server/economy/withdrawals.js", "burnCoins", 1, "gated-money-off"],
  ["server/economy/withdrawals.js", "processWithdrawal", 1, "gated-money-off"],
  ["server/economy/withdrawals.js", "settleTransaction", 1, "carveout"],
  ["server/economy/withdrawals.js", "requestWithdrawal", 2, "gated-money-off"],
  ["server/lib/account-lifecycle.js", "insert-economy-ledger", 1, "carveout"],
  ["server/lib/actor-identity.js", "purchaseArtifact", 1, "definition-or-comment"],
  ["server/lib/auctions.js", "users-balance-column", 3, "free-or-gameplay"],
  ["server/lib/auctions.js", "settleTransaction", 3, "gated-money-off"],
  ["server/lib/ai-residents.js", "settleTransaction", 1, "gated-money-off"],
  ["server/lib/black-market.js", "purchaseListing", 1, "free-or-gameplay"],
  ["server/lib/black-market.js", "users-balance-column", 1, "free-or-gameplay"],
  ["server/lib/concord-link.js", "users-balance-column", 1, "free-or-gameplay"],
  ["server/lib/concordia-integration-phase5.js", "purchaseArtifact", 1, "gated-money-off"],
  ["server/lib/contribution-quests.js", "mintCoins", 1, "gated-money-off"],
  ["server/lib/crime-engine.js", "claimBounty", 1, "free-or-gameplay"],
  ["server/lib/currency.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/lib/detectors/index.js", "mintCoins", 1, "definition-or-comment"],
  ["server/lib/detectors/invariant-guardian.js", "mintCoins", 1, "definition-or-comment"],
  ["server/lib/dtu-product.js", "recordTransactionBatch", 1, "system"],
  ["server/lib/dtu-product.js", "settleMusic", 1, "system"],
  ["server/lib/education-economics.js", "burnCoins", 1, "gated-money-off"],
  ["server/lib/education-economics.js", "mintCoins", 1, "gated-money-off"],
  ["server/lib/gear-durability.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/lib/macro-billing.js", "chargeMacroCall", 3, "gated-money-off"],
  ["server/lib/macro-billing.js", "recordTransaction", 1, "gated-money-off"],
  // Model-editor AI credits: conditional Sparks debit on reserve +
  // refund credit on settle, each with its sparks_ledger row in the
  // same transaction (lib/model-editor-routes.js reserve/settle).
  ["server/lib/model-editor-routes.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/lib/oracle-engine.js", "distributeRoyalties", 1, "gated-money-off"],
  ["server/lib/player-corpse.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/lib/player-mail.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/lib/pvp-loot.js", "users-balance-column", 6, "free-or-gameplay"],
  ["server/lib/quest-rewards.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/lib/skill-marketplace.js", "insert-skill-purchases", 1, "legacy-credits"],
  ["server/lib/skill-marketplace.js", "users-balance-column", 4, "legacy-credits"],
  ["server/lib/storefront-record.js", "insert-storefront-intents", 1, "system"],
  ["server/lib/tournament.js", "recordTransaction", 1, "carveout"],
  ["server/lib/weekly-objectives.js", "users-balance-column", 1, "free-or-gameplay"],
  ["server/lib/world-buildings-repair.js", "users-balance-column", 1, "free-or-gameplay"],
  ["server/lib/world-economy.js", "recordTransaction", 1, "free-or-gameplay"],
  ["server/lib/world-events.js", "mintCoins", 1, "gated-money-off"],
  ["server/routes/black-market.js", "purchaseListing", 1, "free-or-gameplay"],
  ["server/routes/connective-tissue.js", "claimBounty", 2, "gated-money-off"],
  ["server/routes/connective-tissue.js", "executeTransfer", 1, "gated-money-off"],
  ["server/routes/connective-tissue.js", "postBounty", 1, "gated-money-off"],
  ["server/routes/connective-tissue.js", "purchaseDTU", 1, "gated-money-off"],
  ["server/routes/connective-tissue.js", "tipContent", 1, "gated-money-off"],
  ["server/routes/creative-marketplace.js", "purchaseArtifact", 2, "gated-money-off"],
  ["server/routes/disputes.js", "executeTransfer", 3, "carveout"],
  ["server/routes/learning.js", "burnCoins", 1, "gated-money-off"],
  ["server/routes/learning.js", "mintCoins", 1, "gated-money-off"],
  ["server/routes/mobile-checkout.js", "createCheckoutSession", 1, "gated-money-off"],
  ["server/routes/worlds.js", "recordTransaction", 3, "free-or-gameplay"],
  ["server/routes/worlds.js", "users-balance-column", 2, "free-or-gameplay"],
  ["server/server.js", "createCheckoutSession", 3, "gated-money-off"],
  ["server/server.js", "creditWallet", 3, "gated-money-off"],
  ["server/server.js", "debitWallet", 4, "gated-money-off"],
  ["server/server.js", "executeTransfer", 1, "gated-money-off"],
  ["server/server.js", "handleWebhook", 3, "gated-money-off"],
  ["server/server.js", "insert-economy-ledger", 4, "gated-money-off"],
  ["server/server.js", "settleTransaction", 1, "gated-money-off"],
  ["server/server.js", "macro-marketplace-purchase", 1, "entitlement"],
  ["server/server.js", "macro-purchase-with-royalties", 1, "entitlement"],
  ["server/server.js", "purchaseArtifact", 1, "gated-money-off"],
  ["server/server.js", "recordTransactionBatch", 1, "gated-money-off"],
  ["server/server.js", "settleMusic", 1, "gated-money-off"],
  ["server/server.js", "settleRoyaltyAllocations", 1, "gated-money-off"],
  // Audit 1 D8 additions (alias/destructure/grant/UPDATE shapes).
  ["server/lib/crafting/craft-engine.js", "aliased-writer-import", 1, "free-or-gameplay"],
  ["server/lib/tool-tree.js", "aliased-writer-import", 1, "free-or-gameplay"],
  ["server/server.js", "aliased-writer-import", 3, "gated-money-off"],
  ["server/economy/coin-service.js", "destructured-writer-rename", 1, "definition-or-comment"],
  ["server/economy/emergent-accounts.js", "destructured-writer-rename", 1, "system"],
  ["server/lib/forge-template-generator.js", "destructured-writer-rename", 1, "definition-or-comment"],
  ["server/lib/dtu-licenses.js", "grantPurchaseScopes", 1, "definition-or-comment"],
  ["server/server.js", "grantPurchaseScopes", 3, "entitlement"],
  ["server/lib/account-lifecycle.js", "update-economy-ledger", 2, "system"],
  ["server/scripts/smoke-apps-econ-infra-wave4.mjs", "distributeFee", 1, "system"],
  ["server/scripts/smoke-apps-econ-infra-wave4.mjs", "insert-economy-ledger", 1, "system"],
  ["server/scripts/smoke-apps-econ-infra-wave4.mjs", "payChargeback", 1, "system"],
].map((r) => Object.freeze(r)));

// Per-file notes: entry point, enforcement slice, reconciliation vs audit.
export const WRITER_NOTES = Object.freeze({
  "server/domains/crime.js": "crime bounty (rep/gameplay, crime-engine)",
  "server/domains/market-board.js": "commission board escrow post/release; slice 5 gate",
  "server/domains/real-estate.js": "stub importing economy wallet; mintCoins shim never settles (audit)",
  "server/domains/staking.js": "staking yield retired slice 6; principal return carve-out, no yield/penalty",
  "server/domains/wallet.js": "wallet transfer/schedules; P2P refused slice 9",
  "server/durable.js": "POST /api/marketplace/listings/:id/purchase entitlement; slice 3 settles paid first (frontend client.ts purchaseListing caller)",
  "server/economy/commission-service.js": "commission escrow hold/release/refund; slice 5 gate, refund carve-out",
  "server/economy/emergent-accounts.js": "emergent reserve/operating system transfers; slice 5 gate non-carveout",
  "server/economy/ledger.js": "ledger writer definition; unknown-type fail-closed slice 8",
  "server/economy/lens-economy-wiring.js": "tip/bounty/purchaseDTU helpers; slices 4/5/9 gate via executeTransfer policy",
  "server/economy/routes.js": "admin mint/buy, transfer, checkout, withdrawal, refund/make-good routes; slice 5/9",
  "server/economy/stripe.js": "checkout/webhook mint gated slice 5; refund/dispute/withdrawal carve-outs survive",
  "server/economy/transfer.js": "legacy labels adapted over canonical engine (2b-1); executePurchase deposit-fenced, executeReversal compensating-entry + status history (Phase 3-1)",
  "server/economy/transaction-engine.js": "canonical settle entry (2b-1): marketplace/service/tip/bounty/commission/refund/royalty/withdrawal, quote=settlement, conservation, money gate, no-P2P",
  "server/lib/auctions.js": "DTU auction/buy-order canonical CC escrow (money-off refused); inventory gameplay Sparks only, CC refused; legacy holds returned, never settled",
  "server/lib/ai-residents.js": "resident earnings canonical service settlement with a real payer; no payer = no mint",
  "server/economy/wallet-clarity.js": "test credit (non-prod/test accounts); slice 5 gate",
  "server/economy/withdrawals.js": "earned-only withdrawal carve-out survives kill-switch; request/process recheck earned",
  "server/lib/contribution-quests.js": "quest reward mint (treasury supply only, no user credit); slice 5 admin/reward mint gate",
  "server/lib/crime-engine.js": "crime bounty claim (gameplay)",
  "server/lib/education-economics.js": "broken-signature mint/burn shim (mintCoins(uid,amt) vs object arg); gated at coin-service",
  "server/lib/macro-billing.js": "API macro CC charge; slice 5 money-off no-charge (individuals never charged for compute)",
  "server/lib/oracle-engine.js": "standalone distributeRoyalties with default txAmount \u2014 slice 5 gates royalty distribution money-off",
  "server/lib/tournament.js": "slice 7: CC seed/stake refused; only legacy escrow REVERSAL refunds remain",
  "server/lib/world-events.js": "event reward mint (treasury supply only); slice 5 gate",
  "server/routes/learning.js": "broken-signature mint/burn shim; gated at coin-service",
  "server/routes/mobile-checkout.js": "mobile coin checkout; gated via createCheckoutSession slice 5",
  "server/server.js": "macros marketplace.purchase (slice 2) + purchaseWithRoyalties (money-gated, 5% macro rail Phase 2), artistry purchase route, wallet bridge credit/debit, /api/economy/transfer, checkout/webhook mounts",
});
