// server/domains/crypto.js
// Domain actions for crypto: portfolio analytics, transaction verification,
// gas estimation, risk scoring, and on-chain pattern detection.
//
// Also: a real partially-homomorphic-encryption (Paillier) aggregation
// substrate (paillierKeygen / paillierContribute / paillierAggregate /
// paillierSessionStatus / paillierMultiplyCiphertexts) — see
// server/lib/crypto/paillier.js and server/lib/crypto/encrypted-aggregate.js
// for the actual cryptography and their doc comments for the honest
// boundary (additive-only PHE, not FHE; encryption ≠ differential privacy).

import { guardAnonWrites } from "../lib/lens-authz.js";
import { getCoinGecko, coingeckoJson, COINGECKO_ATTRIBUTION } from "../lib/market-feed-sources.js";
import crypto from "node:crypto";
import { moneyOrNull, badNumber } from "../lib/finite-input.js";
import {
  generateKeypair as paillierGenerateKeypair,
  encrypt as paillierEncrypt,
  publicKeyToJSON,
  publicKeyFromJSON,
  secretKeyToJSON,
  secretKeyFromJSON,
  ciphertextToString,
  ciphertextFromString,
  multiplyCiphertexts as paillierRefuseMultiplyCiphertexts,
} from "../lib/crypto/paillier.js";
import { aggregate as paillierAggregateCiphertexts } from "../lib/crypto/encrypted-aggregate.js";

export default function registerCryptoActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * portfolioAnalysis
   * Compute portfolio metrics from artifact.data.holdings:
   * [{ token, amount, priceUsd, costBasis? }]
   * Returns allocation breakdown, concentration risk (HHI), unrealized P&L,
   * and diversification score.
   */
  registerLensAction("crypto", "portfolioAnalysis", (ctx, artifact, _params) => {
  try {
    const holdings = artifact.data?.holdings || [];
    if (holdings.length === 0) {
      return { ok: true, result: { holdings: [], totalValue: 0, message: "No holdings to analyze." } };
    }

    // Compute per-holding value
    const valued = holdings.map(h => {
      const amount = h.amount || 0;
      const price = h.priceUsd || 0;
      const value = amount * price;
      const costBasis = h.costBasis != null ? h.costBasis : null;
      const unrealizedPnl = costBasis != null ? value - costBasis : null;
      const pnlPercent = costBasis != null && costBasis > 0
        ? Math.round(((value - costBasis) / costBasis) * 10000) / 100
        : null;
      return { token: h.token, amount, priceUsd: price, value, costBasis, unrealizedPnl, pnlPercent };
    });

    const totalValue = valued.reduce((s, h) => s + h.value, 0);

    // Allocation weights and Herfindahl-Hirschman Index (concentration risk)
    const allocations = valued.map(h => {
      const weight = totalValue > 0 ? h.value / totalValue : 0;
      return { ...h, weight: Math.round(weight * 10000) / 100 };
    }).sort((a, b) => b.value - a.value);

    const hhi = allocations.reduce((s, h) => {
      const w = h.weight / 100;
      return s + w * w;
    }, 0);

    // Concentration thresholds
    const concentrationRisk = hhi > 0.5 ? "critical" : hhi > 0.25 ? "high" : hhi > 0.15 ? "moderate" : "low";

    const totalUnrealizedPnl = valued
      .filter(h => h.unrealizedPnl != null)
      .reduce((s, h) => s + h.unrealizedPnl, 0);
    const totalCostBasis = valued
      .filter(h => h.costBasis != null)
      .reduce((s, h) => s + h.costBasis, 0);

    // Stablecoin exposure
    const stablecoins = new Set(["USDT", "USDC", "DAI", "BUSD", "TUSD", "FRAX", "LUSD", "USDP"]);
    const stablecoinWeight = allocations
      .filter(h => stablecoins.has((h.token || "").toUpperCase()))
      .reduce((s, h) => s + h.weight, 0);

    artifact.data.lastAnalysis = {
      totalValue: Math.round(totalValue * 100) / 100,
      hhi: Math.round(hhi * 10000) / 10000,
      concentrationRisk,
      analyzedAt: new Date().toISOString(),
    };

    return {
      ok: true, result: {
        allocations, totalValue: Math.round(totalValue * 100) / 100,
        hhi: Math.round(hhi * 10000) / 10000, concentrationRisk,
        totalUnrealizedPnl: Math.round(totalUnrealizedPnl * 100) / 100,
        totalCostBasis: Math.round(totalCostBasis * 100) / 100,
        overallPnlPercent: totalCostBasis > 0 ? Math.round(((totalValue - totalCostBasis) / totalCostBasis) * 10000) / 100 : null,
        stablecoinExposure: Math.round(stablecoinWeight * 100) / 100,
        holdingCount: holdings.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * verifyTransaction
   * Validate a transaction object for structural integrity, gas sanity,
   * and replay-attack indicators.
   * artifact.data.transaction = { from, to, value, gasLimit, gasPrice, nonce, chainId, data? }
   */
  registerLensAction("crypto", "verifyTransaction", (ctx, artifact, params) => {
  try {
    const tx = params.transaction || artifact.data?.transaction || {};
    const checks = [];

    // Address format validation (Ethereum-style)
    const ethAddrRe = /^0x[0-9a-fA-F]{40}$/;
    checks.push({ field: "from", valid: ethAddrRe.test(tx.from || ""), value: tx.from });
    checks.push({ field: "to", valid: ethAddrRe.test(tx.to || ""), value: tx.to });

    // Self-send detection
    if (tx.from && tx.to && tx.from.toLowerCase() === tx.to.toLowerCase()) {
      checks.push({ field: "self_send", valid: false, warning: "Transaction sends to self" });
    }

    // Value sanity
    const value = parseFloat(tx.value || 0);
    checks.push({ field: "value", valid: value >= 0, value, warning: value === 0 && !tx.data ? "Zero-value transfer with no data (possible mistake)" : undefined });

    // Gas sanity checks
    const gasLimit = parseInt(tx.gasLimit || 0);
    const gasPrice = parseFloat(tx.gasPrice || 0);
    checks.push({ field: "gasLimit", valid: gasLimit >= 21000, value: gasLimit, warning: gasLimit > 10000000 ? "Unusually high gas limit" : gasLimit < 21000 ? "Below minimum gas for simple transfer" : undefined });
    checks.push({ field: "gasPrice", valid: gasPrice > 0, value: gasPrice, warning: gasPrice > 500 ? "Extremely high gas price (Gwei) — possible overpay" : undefined });

    // Nonce check
    const nonce = parseInt(tx.nonce);
    checks.push({ field: "nonce", valid: !isNaN(nonce) && nonce >= 0, value: nonce });

    // Chain ID (replay protection)
    const chainId = parseInt(tx.chainId);
    const knownChains = { 1: "Ethereum", 137: "Polygon", 56: "BSC", 42161: "Arbitrum", 10: "Optimism", 43114: "Avalanche", 8453: "Base" };
    checks.push({ field: "chainId", valid: !isNaN(chainId) && chainId > 0, value: chainId, network: knownChains[chainId] || "unknown" });

    // Max transaction cost
    const maxCostEth = (gasLimit * gasPrice) / 1e9;
    const totalCostEth = value + maxCostEth;

    const allValid = checks.every(c => c.valid);
    const warnings = checks.filter(c => c.warning).map(c => c.warning);

    return {
      ok: true, result: {
        valid: allValid, checks, warnings,
        maxGasCostEth: Math.round(maxCostEth * 1e8) / 1e8,
        totalCostEth: Math.round(totalCostEth * 1e8) / 1e8,
        network: knownChains[chainId] || "unknown",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * estimateGas
   * Estimate optimal gas settings from recent block data.
   * artifact.data.recentBlocks = [{ baseFee, gasUsed, gasLimit, txCount }]
   * Returns slow/standard/fast recommendations using EIP-1559 logic.
   */
  registerLensAction("crypto", "estimateGas", (ctx, artifact, params) => {
  try {
    const blocks = artifact.data?.recentBlocks || [];
    const txType = params.txType || "transfer"; // transfer, swap, deploy, nft

    // Base gas requirements by transaction type
    const baseGasMap = { transfer: 21000, swap: 150000, deploy: 500000, nft: 65000, erc20: 65000 };
    const baseGas = baseGasMap[txType] || 21000;

    if (blocks.length === 0) {
      // Fallback estimates when no block data available
      return {
        ok: true, result: {
          gasLimit: Math.ceil(baseGas * 1.2),
          recommendations: {
            slow: { maxFeeGwei: 10, priorityFeeGwei: 1, waitBlocks: "6+" },
            standard: { maxFeeGwei: 20, priorityFeeGwei: 2, waitBlocks: "2-4" },
            fast: { maxFeeGwei: 40, priorityFeeGwei: 3, waitBlocks: "1-2" },
          },
          source: "fallback",
        },
      };
    }

    // Compute base fee statistics from recent blocks
    const baseFees = blocks.map(b => b.baseFee || 0).filter(f => f > 0);
    const avgBaseFee = baseFees.reduce((s, f) => s + f, 0) / baseFees.length;
    const maxBaseFee = Math.max(...baseFees);
    const minBaseFee = Math.min(...baseFees);
    const baseFeeVolatility = avgBaseFee > 0
      ? Math.sqrt(baseFees.reduce((s, f) => s + Math.pow(f - avgBaseFee, 2), 0) / baseFees.length) / avgBaseFee
      : 0;

    // Network congestion from gas utilization
    const utilizations = blocks.map(b => b.gasLimit > 0 ? b.gasUsed / b.gasLimit : 0.5);
    const avgUtilization = utilizations.reduce((s, u) => s + u, 0) / utilizations.length;
    const congestion = avgUtilization > 0.9 ? "high" : avgUtilization > 0.5 ? "moderate" : "low";

    // EIP-1559 priority fee recommendations scaled by congestion
    const congestionMultiplier = avgUtilization > 0.8 ? 2 : avgUtilization > 0.5 ? 1.2 : 1;
    const slow = { maxFeeGwei: Math.round(avgBaseFee * 1.1), priorityFeeGwei: Math.max(1, Math.round(1 * congestionMultiplier)), waitBlocks: "6+" };
    const standard = { maxFeeGwei: Math.round(avgBaseFee * 1.5), priorityFeeGwei: Math.max(2, Math.round(2 * congestionMultiplier)), waitBlocks: "2-4" };
    const fast = { maxFeeGwei: Math.round(maxBaseFee * 2), priorityFeeGwei: Math.max(3, Math.round(5 * congestionMultiplier)), waitBlocks: "1-2" };

    return {
      ok: true, result: {
        gasLimit: Math.ceil(baseGas * 1.2),
        txType, baseGas,
        baseFeeStats: {
          avg: Math.round(avgBaseFee * 100) / 100,
          min: Math.round(minBaseFee * 100) / 100,
          max: Math.round(maxBaseFee * 100) / 100,
          volatility: Math.round(baseFeeVolatility * 10000) / 10000,
        },
        networkCongestion: congestion,
        avgUtilization: Math.round(avgUtilization * 100),
        recommendations: { slow, standard, fast },
        blocksAnalyzed: blocks.length,
        source: "block_analysis",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * detectPatterns
   * Analyze transaction history for on-chain patterns: wash trading,
   * circular flows, whale movements, and frequency anomalies.
   * artifact.data.transactions = [{ from, to, value, timestamp, hash? }]
   */
  registerLensAction("crypto", "detectPatterns", (ctx, artifact, _params) => {
  try {
    const txs = artifact.data?.transactions || [];
    if (txs.length < 2) {
      return { ok: true, result: { patterns: [], message: "Need at least 2 transactions for pattern detection." } };
    }

    const patterns = [];

    // 1. Circular flow detection: A→B→C→A
    const flowGraph = {};
    for (const tx of txs) {
      if (!tx.from || !tx.to) continue;
      const key = tx.from.toLowerCase();
      if (!flowGraph[key]) flowGraph[key] = [];
      flowGraph[key].push({ to: tx.to.toLowerCase(), value: parseFloat(tx.value || 0), timestamp: tx.timestamp });
    }

    const visited = new Set();
    for (const start of Object.keys(flowGraph)) {
      const queue = [[start]];
      while (queue.length > 0) {
        const path = queue.shift();
        const current = path[path.length - 1];
        if (path.length > 2 && current === start) {
          const pathKey = path.join("→");
          if (!visited.has(pathKey)) {
            visited.add(pathKey);
            patterns.push({ type: "circular_flow", path: path.map(a => a.slice(0, 10) + "..."), hops: path.length - 1, risk: "high" });
          }
          continue;
        }
        if (path.length > 5) continue; // limit search depth
        for (const edge of (flowGraph[current] || [])) {
          if (path.length > 1 && path.includes(edge.to) && edge.to !== start) continue;
          queue.push([...path, edge.to]);
        }
      }
      if (patterns.filter(p => p.type === "circular_flow").length >= 5) break; // cap results
    }

    // 2. Wash trading detection: same pair trading back and forth
    const pairCounts = {};
    for (const tx of txs) {
      if (!tx.from || !tx.to) continue;
      const pair = [tx.from.toLowerCase(), tx.to.toLowerCase()].sort().join("|");
      pairCounts[pair] = (pairCounts[pair] || 0) + 1;
    }
    for (const [pair, count] of Object.entries(pairCounts)) {
      if (count >= 3) {
        const [a, b] = pair.split("|");
        patterns.push({
          type: "wash_trading_suspect", addressA: a.slice(0, 10) + "...",
          addressB: b.slice(0, 10) + "...", occurrences: count, risk: count >= 5 ? "high" : "moderate",
        });
      }
    }

    // 3. Whale movements: single transactions > 2 standard deviations above mean
    const values = txs.map(tx => parseFloat(tx.value || 0)).filter(v => v > 0);
    if (values.length > 0) {
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const stdDev = Math.sqrt(values.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / values.length);
      const threshold = mean + 2 * stdDev;
      const whales = txs.filter(tx => parseFloat(tx.value || 0) > threshold);
      if (whales.length > 0) {
        patterns.push({
          type: "whale_movement", count: whales.length,
          threshold: Math.round(threshold * 1e6) / 1e6,
          largest: Math.round(Math.max(...whales.map(w => parseFloat(w.value || 0))) * 1e6) / 1e6,
          risk: "informational",
        });
      }
    }

    // 4. Burst frequency: many transactions in a short window
    const sorted = [...txs].filter(t => t.timestamp).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    for (let i = 0; i < sorted.length - 4; i++) {
      const window = sorted.slice(i, i + 5);
      const spanMs = new Date(window[4].timestamp) - new Date(window[0].timestamp);
      if (spanMs > 0 && spanMs < 60000) { // 5 txs within 1 minute
        patterns.push({ type: "burst_activity", transactionsInWindow: 5, windowMs: spanMs, risk: "moderate" });
        break;
      }
    }

    artifact.data.lastPatternScan = { timestamp: new Date().toISOString(), patternsFound: patterns.length };

    return {
      ok: true, result: {
        patterns, totalTransactions: txs.length,
        riskSummary: {
          high: patterns.filter(p => p.risk === "high").length,
          moderate: patterns.filter(p => p.risk === "moderate").length,
          informational: patterns.filter(p => p.risk === "informational").length,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── Parity-sprint macros: TradingView / Coinbase / MetaMask ─────────

  // ── In-process state for the lens (price alerts + watchlists). ──
  // Persisted via globalThis._concordSaveStateDebounced trip after writes.
  function getCryptoState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.cryptoLens) STATE.cryptoLens = { priceAlerts: [], allowances: new Map(), addressBook: new Map() };
    const s = STATE.cryptoLens;
    // 2026 parity backfills — append-only.
    if (!s.holdings)          s.holdings          = new Map(); // userId -> Array<Holding lot>
    if (!s.transactions)      s.transactions      = new Map(); // userId -> Array<Tx>
    if (!s.stakingPositions)  s.stakingPositions  = new Map(); // userId -> Array<StakingPosition>
    if (!s.recurringBuys)     s.recurringBuys     = new Map(); // userId -> Array<RecurringBuy>
    if (!s.nfts)              s.nfts              = new Map(); // userId -> Array<NFT>
    if (!s.watchlist)         s.watchlist         = new Map(); // userId -> Set<symbol>
    if (!s.orders)            s.orders            = new Map(); // userId -> Array<LimitOrder>
    if (!s.valueSnapshots)    s.valueSnapshots    = new Map(); // userId -> Array<{date,totalValueUsd,totalCostUsd}>
    if (!s.wallets)           s.wallets           = new Map(); // userId -> Array<Wallet>
    if (!s.seq)               s.seq               = new Map();
    return s;
  }

  /**
   * search-tokens — CoinGecko-backed token discovery + paginated browse.
   * params: { query?, page?, pageSize?, ids? }
   * Returns: { tokens: TokenSummary[] } (id/symbol/name/iconUrl/priceUsd/change24h/marketCap/rank)
   *
   * Falls back to a hard-coded top-10 list when CoinGecko fetch fails so
   * the UI stays populated offline. CoinGecko free tier: ~30 req/min; we
   * surface a 503 with retryAfter when rate-limited.
   */
  registerLensAction("crypto", "search-tokens", async (_ctx, _artifact, params = {}) => {
    const query = String(params.query || "").trim();
    const page = Math.max(1, Math.min(20, Number(params.page) || 1));
    const pageSize = Math.max(10, Math.min(100, Number(params.pageSize) || 50));
    const ids = Array.isArray(params.ids) ? params.ids.filter(x => typeof x === "string").slice(0, 50) : null;

    try {
      if (ids && ids.length > 0) {
        const path = `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids.join(","))}&order=market_cap_desc&per_page=${ids.length}&page=1&price_change_percentage=24h`;
        const { tokens, ...fresh } = await fetchAndShape(path);
        return { ok: true, result: { tokens, source: "coingecko", ...cgFreshness(fresh) } };
      }
      if (query) {
        const searchRead = await cgRead(`/search?query=${encodeURIComponent(query)}`);
        const coins = (searchRead.data?.coins || []).slice(0, pageSize);
        if (coins.length === 0) return { ok: true, result: { tokens: [], source: "coingecko", ...cgFreshness(searchRead) } };
        const idsForMarkets = coins.map(c => c.id).join(",");
        const marketsPath = `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(idsForMarkets)}&order=market_cap_desc&per_page=${coins.length}&page=1&price_change_percentage=24h`;
        const { tokens, ...fresh } = await fetchAndShape(marketsPath);
        return { ok: true, result: { tokens, source: "coingecko", ...cgFreshness(searchRead, fresh) } };
      }
      // Browse top by market cap
      const path = `/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${pageSize}&page=${page}&price_change_percentage=24h`;
      const { tokens, ...fresh } = await fetchAndShape(path);
      return { ok: true, result: { tokens, source: "coingecko", page, ...cgFreshness(fresh) } };
    } catch (e) {
      // Per "everything must be real" directive: surface the network
      // error instead of returning a hardcoded FALLBACK_TOP_TOKENS list.
      return {
        ok: false,
        error: `coingecko unreachable: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  });

  /**
   * coingecko-markets / coingecko-global — phase 8d: the CoinGecko panels
   * (CoinGeckoTicker, MarketsPulse, StakingMarkets, WalletMarkets) used to call
   * api.coingecko.com from the browser. They now read through the shared
   * feed-cache (lib/market-feed-sources.js) like every other CoinGecko macro.
   * Paths are built here from validated scalars only — never from client input.
   * Returns the RAW upstream payload (the panels render full market fields),
   * with cgFreshness labelling: attribution always, stale/fetchedAt when served
   * from cache. Upstream failure => honest unavailable, never a fallback list.
   */
  const CG_VS_CURRENCIES = new Set(["usd", "eur", "btc", "eth"]);
  // widget-facing name -> CoinGecko category_id (from /coins/categories/list; "proof-of-stake" alone 404s upstream)
  const CG_CATEGORIES = new Map([["proof-of-stake", "proof-of-stake-pos"]]);
  registerLensAction("crypto", "coingecko-markets", async (_ctx, _artifact, params = {}) => {
    const vs = String(params.vs || "usd").toLowerCase();
    if (!CG_VS_CURRENCIES.has(vs)) return { ok: false, status: 400, error: "invalid_vs_currency" };
    const category = params.category == null ? "" : String(params.category);
    if (category !== "" && !CG_CATEGORIES.has(category)) return { ok: false, status: 400, error: "invalid_category" };
    const cgCategory = category ? CG_CATEGORIES.get(category) : "";
    const perPage = Math.max(1, Math.min(30, Math.trunc(Number(params.perPage)) || 20));
    const path = `/coins/markets?vs_currency=${vs}${cgCategory ? `&category=${cgCategory}` : ""}&order=market_cap_desc&per_page=${perPage}&page=1${params.changes === true ? "&price_change_percentage=24h,7d" : ""}`;
    try {
      const read = await cgRead(path);
      return { ok: true, result: { coins: Array.isArray(read.data) ? read.data : [], source: "coingecko", ...cgFreshness(read) } };
    } catch (e) {
      return { ok: false, status: "unavailable", error: "coingecko_unavailable", reason: e?.reason || "unavailable" };
    }
  });

  registerLensAction("crypto", "coingecko-global", async (_ctx, _artifact, _params = {}) => {
    try {
      const read = await cgRead("/global");
      return { ok: true, result: { global: read.data, source: "coingecko", ...cgFreshness(read) } };
    } catch (e) {
      return { ok: false, status: "unavailable", error: "coingecko_unavailable", reason: e?.reason || "unavailable" };
    }
  });

  /**
   * token-candles — OHLCV history for a token.
   * params: { id, days = 30, interval = 'daily' | 'hourly' }
   * Returns: { candles: [{ time, open, high, low, close, volume }] }
   *
   * CoinGecko's free /coins/{id}/ohlc endpoint returns up to 365 days but
   * with auto-bucketing (1d → 30min, 7d → 4h, 14+d → 4h, 30+d → 4h, 90+d → 1d).
   * We hit market_chart for volume because /ohlc doesn't include it.
   */
  registerLensAction("crypto", "token-candles", async (_ctx, _artifact, params = {}) => {
    const id = String(params.id || "bitcoin");
    const days = Math.max(1, Math.min(365, Number(params.days) || 30));
    try {
      const [ohlc, vol] = await Promise.all([
        cgRead(`/coins/${encodeURIComponent(id)}/ohlc?vs_currency=usd&days=${days}`),
        cgRead(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}`),
      ]);
      const ohlcRaw = ohlc.data, volRaw = vol.data;
      const candles = Array.isArray(ohlcRaw) ? ohlcRaw.map((row, i) => {
        const [ms, open, high, low, close] = row;
        const vol = Array.isArray(volRaw?.total_volumes) ? volRaw.total_volumes[i]?.[1] || 0 : 0;
        return { time: Math.floor(ms / 1000), open, high, low, close, volume: vol };
      }) : [];
      return { ok: true, result: { id, candles, count: candles.length, days, source: "coingecko", ...cgFreshness(ohlc, vol) } };
    } catch (e) {
      // Per "everything must be real" directive: no synthetic candle fallback.
      // CoinGecko is the real source; if it's unreachable, surface the error
      // so the UI can show a proper retry/offline state.
      return {
        ok: false,
        error: `coingecko unreachable: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  });

  /**
   * swap-quote — Indicative spot quote from CoinGecko prices.
   *
   * Per "everything must be real" directive: priceImpactPercent and
   * gasEstimateUsd are NOT computable from spot prices alone — they
   * require an aggregator with live pool depth + the current gas
   * oracle. This macro returns those fields as `null` with a clear
   * `kind:'indicative'` flag so callers don't mistake the indicative
   * quote for an executable one.
   *
   * For an executable quote (with real depth + real gas + the actual
   * DEX route the trade will hit), use crypto.swap-route (which hits
   * the 0x aggregator API; requires ZEROX_API_KEY env).
   */
  registerLensAction("crypto", "swap-quote", async (_ctx, _artifact, params = {}) => {
    const fromId = String(params.fromId || "");
    const toId = String(params.toId || "");
    const amountIn = Number(params.amountIn);
    const slippagePercent = Math.max(0.01, Math.min(50, Number(params.slippagePercent) || 0.5));
    if (!fromId || !toId) {
      return { ok: false, error: "fromId, toId, positive amountIn required" };
    }
    if (!Number.isFinite(amountIn) || amountIn <= 0 || amountIn > 1e12) {
      return { ok: false, error: "amountIn must be a positive number up to 1e12" };
    }
    if (fromId === toId) return { ok: false, error: "from and to must differ" };

    let fromPrice = 0, toPrice = 0, quoteFresh = {};
    try {
      const read = await cgRead(`/simple/price?ids=${encodeURIComponent(`${fromId},${toId}`)}&vs_currencies=usd`);
      const r = read.data;
      quoteFresh = cgFreshness(read);
      fromPrice = Number(r?.[fromId]?.usd) || 0;
      toPrice = Number(r?.[toId]?.usd) || 0;
    } catch (e) {
      return { ok: false, error: `coingecko unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (fromPrice <= 0 || toPrice <= 0) {
      return {
        ok: false,
        error: `coingecko has no usd price for ${fromPrice <= 0 ? fromId : toId} — refusing to synthesize a swap quote`,
      };
    }

    const rate = fromPrice / toPrice;
    const amountOutGross = amountIn * rate;
    const feeFraction = 0.003;
    const feeOut = amountOutGross * feeFraction;
    const amountOut = amountOutGross - feeOut;
    const minimumReceived = amountOut * (1 - slippagePercent / 100);

    return {
      ok: true,
      result: {
        amountOut: round(amountOut, 8),
        rate: round(rate, 8),
        // Indicative quote — these fields require an aggregator + gas oracle.
        // Use crypto.swap-route for real executable values.
        priceImpactPercent: null,
        gasEstimateUsd: null,
        minimumReceived: round(minimumReceived, 8),
        feeUsd: round(feeOut * toPrice, 6),
        route: [fromId.toUpperCase(), toId.toUpperCase()],
        source: "coingecko",
        ...quoteFresh,
        kind: "indicative",
        slippagePercent,
        notes: "Indicative spot quote — assumes 0.3% LP fee. For executable quote with real depth + gas, call crypto.swap-route (0x aggregator, requires ZEROX_API_KEY).",
      },
    };
  });

  /**
   * swap-route — Real executable swap quote from the 0x aggregator.
   * Returns the actual DEX route the trade will hit (Uniswap V3,
   * SushiSwap, Curve, Balancer, etc.), real on-chain gas estimate,
   * real price impact computed against current pool depth, and the
   * raw transaction data the user's wallet can sign + broadcast.
   *
   * Per "everything must be real" directive: no simulated routing,
   * no synthesized gas. Requires ZEROX_API_KEY (free dev tier:
   * https://dashboard.0x.org/).
   *
   * params: {
   *   sellToken: ERC-20 address or symbol (ETH/WETH/USDC/...)
   *   buyToken:  ERC-20 address or symbol
   *   sellAmount: amount in base units (wei for ETH, 6dp for USDC, etc.)
   *   chainId: 1 (Ethereum mainnet, default), 137 (Polygon), 8453 (Base),
   *            42161 (Arbitrum), 10 (Optimism)
   *   taker: optional wallet address (required for /quote, omit for /price)
   *   slippageBps: optional, default 50 (= 0.5%)
   * }
   *
   * Returns:
   *   { buyAmount, sellAmount, price, guaranteedPrice, estimatedPriceImpact,
   *     gas, gasPrice, sources: [...DEXes routed through...], to, data, value, kind:'executable' }
   */
  registerLensAction("crypto", "swap-route", async (_ctx, _artifact, params = {}) => {
    const sellToken = String(params.sellToken || "");
    const buyToken = String(params.buyToken || "");
    const sellAmount = String(params.sellAmount || "");
    const chainId = Number(params.chainId) || 1;
    const slippageBps = Math.max(1, Math.min(5000, Number(params.slippageBps) || 50));
    const taker = params.taker ? String(params.taker) : null;
    if (!sellToken || !buyToken || !sellAmount) {
      return { ok: false, error: "sellToken, buyToken, sellAmount required" };
    }
    if (sellToken === buyToken) return { ok: false, error: "sellToken and buyToken must differ" };
    if (!/^\d+$/.test(sellAmount)) return { ok: false, error: "sellAmount must be base-unit integer string (wei / 6dp / etc.)" };

    if (!process.env.ZEROX_API_KEY) {
      return {
        ok: false,
        error: "0x aggregator not configured. Set ZEROX_API_KEY env (free dev tier at https://dashboard.0x.org/). Concord does not synthesize swap routes.",
      };
    }

    // 0x v2 base URLs per chain
    const chainHost = {
      1:     "api.0x.org",            // Ethereum
      137:   "polygon.api.0x.org",    // Polygon (deprecated by 0x; v2 routes via api.0x.org with chainId)
      8453:  "base.api.0x.org",
      42161: "arbitrum.api.0x.org",
      10:    "optimism.api.0x.org",
    }[chainId];
    if (!chainHost) return { ok: false, error: `unsupported chainId ${chainId}` };

    // Use v2 permit2 endpoint when taker is supplied (full signable
    // tx); else /price for an indicative aggregator quote.
    const path = taker ? "/swap/permit2/quote" : "/swap/permit2/price";
    const qs = new URLSearchParams({
      sellToken, buyToken, sellAmount,
      chainId: String(chainId),
      slippageBps: String(slippageBps),
    });
    if (taker) qs.set("taker", taker);
    const url = `https://${chainHost}${path}?${qs.toString()}`;

    try {
      const r = await fetch(url, {
        headers: {
          "0x-api-key": process.env.ZEROX_API_KEY,
          "0x-version": "v2",
        },
      });
      const data = await r.json();
      if (!r.ok) {
        return { ok: false, error: `0x ${path} ${r.status}: ${data?.reason || data?.message || "unknown"}` };
      }
      // 0x v2 response shape varies between /price and /quote; surface
      // both shapes uniformly. Fields not returned by /price (gas,
      // transaction.{to,data,value}) come back null when taker omitted.
      return {
        ok: true,
        result: {
          buyToken, sellToken, sellAmount, chainId,
          buyAmount: data.buyAmount ?? null,
          minBuyAmount: data.minBuyAmount ?? null,
          price: data.price ?? null,
          guaranteedPrice: data.guaranteedPrice ?? null,
          estimatedPriceImpact: data.estimatedPriceImpact ?? null,
          gas: data.gas ?? data.transaction?.gas ?? null,
          gasPrice: data.gasPrice ?? data.transaction?.gasPrice ?? null,
          sources: data.route?.fills?.map((f) => ({ source: f.source, proportionBps: f.proportionBps })) ?? data.sources ?? [],
          to: data.transaction?.to ?? null,
          data: data.transaction?.data ?? null,
          value: data.transaction?.value ?? null,
          allowanceTarget: data.issues?.allowance?.spender ?? data.allowanceTarget ?? null,
          source: "0x-aggregator",
          kind: taker ? "executable" : "indicative-aggregator",
          slippageBps,
        },
      };
    } catch (e) {
      return { ok: false, error: `0x unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * price-alerts-list / create / delete — Simple in-memory alert store.
   * Triggered alerts surface to UI via realtime emit (best-effort).
   */
  registerLensAction("crypto", "price-alerts-list", (ctx, _artifact, _params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const alerts = state.priceAlerts.filter(a => a.userId === userId);
    return { ok: true, result: { alerts } };
  });

  registerLensAction("crypto", "price-alerts-create", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const tokenId = String(params.tokenId || "");
    const symbol = String(params.symbol || "").toUpperCase();
    const direction = params.direction === "below" ? "below" : "above";
    const threshold = Number(params.threshold) || 0;
    if (!tokenId || !symbol || threshold <= 0) {
      return { ok: false, error: "tokenId, symbol, positive threshold required" };
    }
    const alert = {
      id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userId, tokenId, symbol, direction, threshold,
      active: true, triggeredAt: null,
      createdAt: new Date().toISOString(),
    };
    state.priceAlerts.push(alert);
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { alert } };
  });

  registerLensAction("crypto", "price-alerts-delete", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const idx = state.priceAlerts.findIndex(a => a.id === id && a.userId === userId);
    if (idx < 0) return { ok: false, error: "alert not found" };
    state.priceAlerts.splice(idx, 1);
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { id, deleted: true } };
  });

  /**
   * price-alerts-check — Heartbeat-callable: scans all alerts vs live
   * prices, marks triggered ones, returns triggered list. UI can also
   * call this on a price update to flag matches.
   */
  registerLensAction("crypto", "price-alerts-check", async (_ctx, _artifact, _params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const active = state.priceAlerts.filter(a => a.active && !a.triggeredAt);
    if (active.length === 0) return { ok: true, result: { triggered: [], checked: 0 } };
    const uniqueIds = [...new Set(active.map(a => a.tokenId))];
    let prices = {};
    try {
      prices = await safeFetchJson(`/simple/price?ids=${encodeURIComponent(uniqueIds.join(","))}&vs_currencies=usd`) || {};
    } catch (_e) {
      return { ok: true, result: { triggered: [], checked: 0, message: "price fetch failed" } };
    }
    const triggered = [];
    for (const a of active) {
      const p = Number(prices?.[a.tokenId]?.usd) || 0;
      if (p <= 0) continue;
      if ((a.direction === "above" && p >= a.threshold) || (a.direction === "below" && p <= a.threshold)) {
        a.triggeredAt = new Date().toISOString();
        triggered.push({ id: a.id, symbol: a.symbol, threshold: a.threshold, currentPrice: p, direction: a.direction });
      }
    }
    if (triggered.length > 0 && typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { triggered, checked: active.length } };
  });

  /**
   * token-allowances — On-chain ERC-20 token approvals for a wallet.
   *
   * Per "everything must be real" directive: this no longer seeds demo
   * Uniswap/DAI allowances. Real data requires an Etherscan-class API
   * (Etherscan getTokenAllowances or Alchemy alchemy_getTokenAllowance)
   * with ETHERSCAN_API_KEY or ALCHEMY_API_KEY env. Until that wire-up,
   * returns the user's previously-revealed allowance list from STATE.
   */
  registerLensAction("crypto", "token-allowances", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const walletAddress = String(params.walletAddress || "");
    if (!walletAddress) return { ok: false, error: "walletAddress required" };
    const key = `${userId}:${walletAddress}`;
    const list = state.allowances.get(key) || [];
    return {
      ok: true,
      result: {
        allowances: list,
        source: list.length === 0 ? "empty" : "wallet-revealed",
        notes: list.length === 0
          ? "No allowances revealed. Wire ETHERSCAN_API_KEY or ALCHEMY_API_KEY for on-chain allowance scanning, or POST entries via crypto.allowance-add (populated by a WalletConnect signed reveal)."
          : null,
      },
    };
  });

  registerLensAction("crypto", "revoke-allowance", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const walletAddress = String(params.walletAddress || "");
    const key = `${userId}:${walletAddress}`;
    const list = state.allowances.get(key) || [];
    const idx = list.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "allowance not found" };
    list.splice(idx, 1);
    state.allowances.set(key, list);
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    // This only drops Concord's record. The ERC-20 approval itself stays live
    // on-chain until the owner signs approve(spender, 0) in their wallet, so
    // never report it as revoked.
    return { ok: true, result: { id, removedFromList: true, onChainRevoked: false } };
  });

  /**
   * address-book-{list,save,delete} — Personal contacts directory so
   * "send to" doesn't require remembering a 0x address.
   */
  registerLensAction("crypto", "address-book-list", (ctx, _artifact, _params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const entries = state.addressBook.get(userId) || [];
    return { ok: true, result: { entries } };
  });

  // FIX-crypto-008: an address-book entry must carry an address that
  // matches its chain's shape — the book accepted any string ("fake
  // address accepted"), which makes a contacts list a typo hazard for
  // real sends. Same convention the wallet-add path already enforces.
  const EVM_CHAINS = ["ethereum", "polygon", "arbitrum", "optimism", "base"];
  function addressShapeError(address, chain) {
    if (EVM_CHAINS.includes(chain)) {
      return /^0x[0-9a-fA-F]{40}$/.test(address) ? null : `${chain} addresses look like 0x followed by 40 hex characters`;
    }
    if (chain === "bitcoin") {
      return /^(1|3|bc1)[a-zA-Z0-9]{25,42}$/.test(address) ? null : "bitcoin addresses start with 1, 3 or bc1 and run 26-45 characters";
    }
    if (chain === "solana") {
      return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ? null : "solana addresses are 32-44 base58 characters";
    }
    return address.length >= 20 ? null : "address looks too short for any supported chain";
  }

  registerLensAction("crypto", "address-book-save", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const label = String(params.label || "").trim();
    const address = String(params.address || "").trim();
    const chain = String(params.chain || "ethereum");
    if (!label || !address) return { ok: false, error: "label and address required" };
    const shapeErr = addressShapeError(address, chain);
    if (shapeErr) return { ok: false, error: `address does not match its chain: ${shapeErr}` };
    const entries = state.addressBook.get(userId) || [];
    const id = `addr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    entries.push({ id, label, address, chain, createdAt: new Date().toISOString() });
    state.addressBook.set(userId, entries);
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { id } };
  });

  // FIX-crypto-008: entries can be edited — before, a typo meant
  // delete-and-recreate (which also lost the entry's place/createdAt).
  registerLensAction("crypto", "address-book-update", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const entries = state.addressBook.get(userId) || [];
    const entry = entries.find(e => e.id === String(params.id || ""));
    if (!entry) return { ok: false, error: "entry not found" };
    const label = params.label != null ? String(params.label).trim() : entry.label;
    const address = params.address != null ? String(params.address).trim() : entry.address;
    const chain = params.chain != null ? String(params.chain) : entry.chain;
    if (!label || !address) return { ok: false, error: "label and address required" };
    const shapeErr = addressShapeError(address, chain);
    if (shapeErr) return { ok: false, error: `address does not match its chain: ${shapeErr}` };
    entry.label = label;
    entry.address = address;
    entry.chain = chain;
    entry.updatedAt = new Date().toISOString();
    state.addressBook.set(userId, entries);
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { entry } };
  });

  registerLensAction("crypto", "address-book-delete", (ctx, _artifact, params = {}) => {
    const state = getCryptoState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const entries = state.addressBook.get(userId) || [];
    const idx = entries.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "entry not found" };
    entries.splice(idx, 1);
    state.addressBook.set(userId, entries);
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { id, deleted: true } };
  });

  // ═══════════════════════════════════════════════════════════════
  //  Coinbase + Phantom 2026 parity — portfolio with FIFO cost basis,
  //  transactions log, recurring buys (DCA), staking positions, NFTs,
  //  watchlist, multi-chain summary, tax report, AI portfolio insight.
  // ═══════════════════════════════════════════════════════════════

  function aidCr(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function uidCr(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function isoCr() { return new Date().toISOString(); }
  function dayCr() { return new Date().toISOString().slice(0, 10); }
  function listCr(map, k) { if (!map.has(k)) map.set(k, []); return map.get(k); }
  function setCr(map, k) { if (!map.has(k)) map.set(k, new Set()); return map.get(k); }
  function ensureSeqCr(s, userId) {
    if (!s.seq.has(userId)) s.seq.set(userId, { lot: 1, tx: 1, rb: 1, st: 1, nft: 1 });
    const seq = s.seq.get(userId);
    for (const k of ['lot','tx','rb','st','nft']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }
  function saveCrypto() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best-effort: ignore */ }
    }
  }

  const CHAIN_OPTIONS = ['ethereum', 'solana', 'bitcoin', 'polygon', 'base', 'arbitrum', 'optimism', 'sui', 'avalanche'];
  const TX_KINDS = ['buy', 'sell', 'receive', 'send', 'swap', 'stake', 'unstake', 'reward', 'fee'];

  // Fetch live prices from CoinGecko. Returns { [symbolLower]: priceUsd }. No invented prices.
  async function fetchLivePrices(symbols) {
    if (!symbols || symbols.length === 0) return {};
    try {
      const ids = symbols.map(s => String(s).toLowerCase()).join(',');
      const data = await safeFetchJson(`/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd`);
      const out = {};
      for (const [id, val] of Object.entries(data)) {
        if (val && typeof val.usd === 'number') out[id] = val.usd;
      }
      return out;
    } catch (_e) {
      return {};
    }
  }

  // ── Holdings (FIFO cost-basis lots) ───────────────────────────

  registerLensAction("crypto", "holdings-add", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || params.coingeckoId || "").trim().toLowerCase();
    const qty = Number(params.qty);
    const costBasisUsd = Number(params.costBasisUsd);
    if (!symbol || !Number.isFinite(qty) || qty <= 0) return { ok: false, error: "symbol + positive qty required" };
    if (!Number.isFinite(costBasisUsd) || costBasisUsd < 0) return { ok: false, error: "non-negative costBasisUsd required" };
    const chain = CHAIN_OPTIONS.includes(params.chain) ? params.chain : 'ethereum';
    const seq = ensureSeqCr(s, userId);
    const lot = {
      id: uidCr('lot'),
      number: `H-${String(seq.lot).padStart(5, '0')}`,
      symbol,
      ticker: String(params.ticker || symbol).toUpperCase(),
      chain,
      qty,
      qtyRemaining: qty,
      costBasisUsd,          // total cost (USD) for this lot
      unitCostUsd: qty > 0 ? costBasisUsd / qty : 0,
      acquiredAt: String(params.acquiredAt || dayCr()),
      source: String(params.source || 'manual'),
      walletId: params.walletId ? String(params.walletId) : null,
      notes: String(params.notes || ''),
    };
    seq.lot++;
    listCr(s.holdings, userId).push(lot);
    // Mirror as a transaction.
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind: 'buy',
      symbol, ticker: lot.ticker, chain,
      qty,
      priceUsd: lot.unitCostUsd,
      totalUsd: costBasisUsd,
      at: lot.acquiredAt,
      lotId: lot.id,
      notes: lot.notes,
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { lot, transaction: tx } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("crypto", "holdings-list", async (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const walletFilter = params.walletId ? String(params.walletId) : null;
    const lots = listCr(s.holdings, userId)
      .filter(l => l.qtyRemaining > 0)
      .filter(l => !walletFilter || l.walletId === walletFilter);
    // Aggregate by symbol so the UI can show portfolio rows.
    const bySymbol = new Map();
    for (const lot of lots) {
      const cur = bySymbol.get(lot.symbol) || { symbol: lot.symbol, ticker: lot.ticker, chains: new Set(), qty: 0, totalCost: 0, lots: [] };
      cur.chains.add(lot.chain);
      cur.qty += lot.qtyRemaining;
      cur.totalCost += lot.unitCostUsd * lot.qtyRemaining;
      cur.lots.push({ id: lot.id, qty: lot.qtyRemaining, unitCostUsd: lot.unitCostUsd, acquiredAt: lot.acquiredAt });
      bySymbol.set(lot.symbol, cur);
    }
    // Fetch live prices in one call.
    const symbols = Array.from(bySymbol.keys());
    const prices = await fetchLivePrices(symbols);
    const holdings = Array.from(bySymbol.values()).map(h => {
      const priceUsd = prices[h.symbol] || null;
      const marketValueUsd = priceUsd !== null ? Math.round(h.qty * priceUsd * 100) / 100 : null;
      const avgCostUsd = h.qty > 0 ? Math.round((h.totalCost / h.qty) * 10000) / 10000 : 0;
      const unrealizedPnlUsd = priceUsd !== null ? Math.round((marketValueUsd - h.totalCost) * 100) / 100 : null;
      const unrealizedPnlPct = priceUsd !== null && h.totalCost > 0 ? Math.round(((marketValueUsd - h.totalCost) / h.totalCost) * 10000) / 100 : null;
      return {
        symbol: h.symbol,
        ticker: h.ticker,
        chains: Array.from(h.chains),
        qty: h.qty,
        avgCostUsd,
        totalCostUsd: Math.round(h.totalCost * 100) / 100,
        priceUsd,
        marketValueUsd,
        unrealizedPnlUsd,
        unrealizedPnlPct,
        lotCount: h.lots.length,
      };
    }).sort((a, b) => (b.marketValueUsd || 0) - (a.marketValueUsd || 0));
    return { ok: true, result: { holdings, priceSource: Object.keys(prices).length > 0 ? 'coingecko' : 'unavailable' } };
  });

  // FIFO sell — closes oldest lots first; emits realized G/L on the transaction.
  registerLensAction("crypto", "holdings-sell", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || "").toLowerCase();
    const sellQty = Number(params.qty);
    const proceedsUsd = Number(params.proceedsUsd);
    if (!symbol || !Number.isFinite(sellQty) || sellQty <= 0) return { ok: false, error: "symbol + positive qty required" };
    if (!Number.isFinite(proceedsUsd) || proceedsUsd < 0) return { ok: false, error: "non-negative proceedsUsd required" };
    const lots = listCr(s.holdings, userId).filter(l => l.symbol === symbol && l.qtyRemaining > 0).sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt));
    const totalAvail = lots.reduce((sum, l) => sum + l.qtyRemaining, 0);
    if (sellQty > totalAvail + 1e-9) return { ok: false, error: `only ${totalAvail} ${symbol} available, cannot sell ${sellQty}` };
    let remainingToSell = sellQty;
    let costOfSold = 0;
    const closedLots = [];
    for (const lot of lots) {
      if (remainingToSell <= 0) break;
      const take = Math.min(lot.qtyRemaining, remainingToSell);
      costOfSold += take * lot.unitCostUsd;
      lot.qtyRemaining = Math.max(0, lot.qtyRemaining - take);
      closedLots.push({ lotId: lot.id, qty: take, unitCostUsd: lot.unitCostUsd });
      remainingToSell -= take;
    }
    const realizedPnlUsd = Math.round((proceedsUsd - costOfSold) * 100) / 100;
    const seq = ensureSeqCr(s, userId);
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind: 'sell',
      symbol,
      ticker: lots[0]?.ticker || symbol.toUpperCase(),
      chain: lots[0]?.chain || 'ethereum',
      qty: sellQty,
      priceUsd: Math.round((proceedsUsd / sellQty) * 10000) / 10000,
      totalUsd: proceedsUsd,
      costBasisUsd: Math.round(costOfSold * 100) / 100,
      realizedPnlUsd,
      at: String(params.at || dayCr()),
      closedLots,
      notes: String(params.notes || ''),
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { transaction: tx, totalCostOfSold: Math.round(costOfSold * 100) / 100 } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("crypto", "portfolio-summary", async (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const walletFilter = params.walletId ? String(params.walletId) : null;
    const lots = listCr(s.holdings, userId)
      .filter(l => l.qtyRemaining > 0)
      .filter(l => !walletFilter || l.walletId === walletFilter);
    const symbols = Array.from(new Set(lots.map(l => l.symbol)));
    const prices = await fetchLivePrices(symbols);
    // FIX-crypto-007: an unpriced lot is NOT a lot worth $0. The summary
    // used to value unpriced holdings at 0, so a price outage rendered
    // as "total value $0, unrealized PnL -100%" against a real cost
    // basis. Mirror holdings-list's honesty instead: totals are null
    // when nothing is priced, and PnL is computed only over the priced
    // lots' own cost (apples to apples) when some are.
    let totalCost = 0, totalValue = 0, pricedCost = 0, pricedLots = 0;
    const unpricedSymbols = new Set();
    const byChain = new Map();
    for (const lot of lots) {
      const cost = lot.unitCostUsd * lot.qtyRemaining;
      totalCost += cost;
      const price = prices[lot.symbol];
      const value = price != null ? price * lot.qtyRemaining : 0;
      if (price != null) { totalValue += value; pricedCost += cost; pricedLots += 1; }
      else unpricedSymbols.add(lot.symbol);
      const c = byChain.get(lot.chain) || { chain: lot.chain, valueUsd: 0, qtyLots: 0 };
      c.valueUsd += value;
      c.qtyLots += 1;
      byChain.set(lot.chain, c);
    }
    const anyPriced = pricedLots > 0;
    const txns = listCr(s.transactions, userId);
    const realizedYtd = txns.filter(t => t.kind === 'sell' && (t.at || '') >= `${new Date().getFullYear()}-01-01`).reduce((sum, t) => sum + (t.realizedPnlUsd || 0), 0);
    const stakingRewardsYtd = txns.filter(t => t.kind === 'reward' && (t.at || '') >= `${new Date().getFullYear()}-01-01`).reduce((sum, t) => sum + (t.totalUsd || 0), 0);
    return {
      ok: true,
      result: {
        totalValueUsd: anyPriced ? Math.round(totalValue * 100) / 100 : null,
        totalCostUsd: Math.round(totalCost * 100) / 100,
        unrealizedPnlUsd: anyPriced ? Math.round((totalValue - pricedCost) * 100) / 100 : null,
        unrealizedPnlPct: anyPriced && pricedCost > 0 ? Math.round(((totalValue - pricedCost) / pricedCost) * 10000) / 100 : null,
        unpricedSymbols: Array.from(unpricedSymbols),
        realizedPnlYtdUsd: Math.round(realizedYtd * 100) / 100,
        stakingRewardsYtdUsd: Math.round(stakingRewardsYtd * 100) / 100,
        lotCount: lots.length,
        symbolCount: symbols.length,
        byChain: Array.from(byChain.values()).sort((a, b) => b.valueUsd - a.valueUsd).map(c => ({ ...c, valueUsd: Math.round(c.valueUsd * 100) / 100 })),
        priceSource: Object.keys(prices).length > 0 ? 'coingecko' : 'unavailable',
      },
    };
  });

  // ── Transactions ──────────────────────────────────────────────

  registerLensAction("crypto", "transactions-list", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const kind = TX_KINDS.includes(params.kind) ? params.kind : null;
    const symbol = params.symbol ? String(params.symbol).toLowerCase() : null;
    const limit = Math.max(1, Math.min(500, Number(params.limit) || 100));
    let list = listCr(s.transactions, userId);
    if (kind) list = list.filter(t => t.kind === kind);
    if (symbol) list = list.filter(t => t.symbol === symbol);
    list = list.slice().sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, limit);
    return { ok: true, result: { transactions: list, total: list.length } };
  });

  registerLensAction("crypto", "transactions-record", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const kind = TX_KINDS.includes(params.kind) ? params.kind : null;
    if (!kind) return { ok: false, error: `kind must be one of: ${TX_KINDS.join(', ')}` };
    const symbol = String(params.symbol || '').toLowerCase();
    const qty = Number(params.qty);
    if (!symbol || !Number.isFinite(qty) || qty <= 0) return { ok: false, error: "symbol + positive qty required" };
    const seq = ensureSeqCr(s, userId);
    const totalUsd = Number(params.totalUsd) || 0;
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind,
      symbol,
      ticker: String(params.ticker || symbol).toUpperCase(),
      chain: CHAIN_OPTIONS.includes(params.chain) ? params.chain : 'ethereum',
      qty,
      priceUsd: qty > 0 ? Math.round((totalUsd / qty) * 10000) / 10000 : 0,
      totalUsd,
      at: String(params.at || dayCr()),
      counterparty: String(params.counterparty || ''),
      txHash: String(params.txHash || ''),
      notes: String(params.notes || ''),
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { transaction: tx } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Recurring buys (DCA) ─────────────────────────────────────

  registerLensAction("crypto", "recurring-buys-list", (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { recurringBuys: listCr(s.recurringBuys, aidCr(ctx)) } };
  });

  registerLensAction("crypto", "recurring-buys-create", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || '').toLowerCase();
    const amountUsd = Number(params.amountUsd);
    const cadence = ['daily', 'weekly', 'biweekly', 'monthly'].includes(params.cadence) ? params.cadence : 'monthly';
    if (!symbol || !Number.isFinite(amountUsd) || amountUsd <= 0) return { ok: false, error: "symbol + positive amountUsd required" };
    const seq = ensureSeqCr(s, userId);
    const startAt = String(params.startAt || dayCr());
    const rb = {
      id: uidCr('rb'),
      number: `DCA-${String(seq.rb).padStart(4, '0')}`,
      symbol,
      ticker: String(params.ticker || symbol).toUpperCase(),
      chain: CHAIN_OPTIONS.includes(params.chain) ? params.chain : 'ethereum',
      amountUsd,
      cadence,
      startAt,
      nextRunAt: startAt,
      active: true,
      lastRunAt: null,
      runCount: 0,
      createdAt: isoCr(),
    };
    seq.rb++;
    listCr(s.recurringBuys, userId).push(rb);
    saveCrypto();
    return { ok: true, result: { recurringBuy: rb } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("crypto", "recurring-buys-toggle", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listCr(s.recurringBuys, aidCr(ctx));
    const rb = list.find(x => x.id === String(params.id || ""));
    if (!rb) return { ok: false, error: "recurring buy not found" };
    rb.active = !rb.active;
    saveCrypto();
    return { ok: true, result: { recurringBuy: rb } };
  });

  registerLensAction("crypto", "recurring-buys-run-due", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const today = dayCr();
    const due = listCr(s.recurringBuys, userId).filter(rb => rb.active && rb.nextRunAt <= today);
    if (due.length === 0) return { ok: true, result: { ran: 0, lotsCreated: [] } };
    const symbols = Array.from(new Set(due.map(rb => rb.symbol)));
    const prices = await fetchLivePrices(symbols);
    const lotsCreated = [];
    const seq = ensureSeqCr(s, userId);
    for (const rb of due) {
      const price = prices[rb.symbol];
      if (!price || price <= 0) continue; // skip if price unavailable — never invent
      const qty = rb.amountUsd / price;
      const lot = {
        id: uidCr('lot'),
        number: `H-${String(seq.lot).padStart(5, '0')}`,
        symbol: rb.symbol,
        ticker: rb.ticker,
        chain: rb.chain,
        qty,
        qtyRemaining: qty,
        costBasisUsd: rb.amountUsd,
        unitCostUsd: price,
        acquiredAt: today,
        source: `dca:${rb.id}`,
      };
      seq.lot++;
      listCr(s.holdings, userId).push(lot);
      // Tx record
      const tx = {
        id: uidCr('tx'),
        number: `T-${String(seq.tx).padStart(6, '0')}`,
        kind: 'buy',
        symbol: rb.symbol, ticker: rb.ticker, chain: rb.chain,
        qty, priceUsd: price, totalUsd: rb.amountUsd,
        at: today, lotId: lot.id, source: `dca:${rb.id}`,
      };
      seq.tx++;
      listCr(s.transactions, userId).push(tx);
      rb.lastRunAt = today;
      rb.runCount += 1;
      const days = rb.cadence === 'daily' ? 1 : rb.cadence === 'weekly' ? 7 : rb.cadence === 'biweekly' ? 14 : 30;
      rb.nextRunAt = new Date(new Date(today).getTime() + days * 86_400_000).toISOString().slice(0, 10);
      lotsCreated.push({ lotId: lot.id, symbol: rb.symbol, qty, priceUsd: price });
    }
    saveCrypto();
    return { ok: true, result: { ran: lotsCreated.length, lotsCreated } };
  });

  // ── Staking positions ────────────────────────────────────────

  registerLensAction("crypto", "staking-positions-list", (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { positions: listCr(s.stakingPositions, aidCr(ctx)) } };
  });

  registerLensAction("crypto", "staking-stake", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || '').toLowerCase();
    const qty = Number(params.qty);
    const validator = String(params.validator || '').trim();
    const aprPct = Number(params.aprPct);
    if (!symbol || !Number.isFinite(qty) || qty <= 0) return { ok: false, error: "symbol + positive qty required" };
    const seq = ensureSeqCr(s, userId);
    const pos = {
      id: uidCr('st'),
      number: `S-${String(seq.st).padStart(4, '0')}`,
      symbol,
      ticker: String(params.ticker || symbol).toUpperCase(),
      chain: CHAIN_OPTIONS.includes(params.chain) ? params.chain : (symbol === 'solana' ? 'solana' : 'ethereum'),
      qty,
      validator,
      aprPct: Number.isFinite(aprPct) ? aprPct : null,
      stakedAt: String(params.stakedAt || dayCr()),
      unstakedAt: null,
      cumulativeRewardsUsd: 0,
      active: true,
    };
    seq.st++;
    listCr(s.stakingPositions, userId).push(pos);
    // Mirror as a tx
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind: 'stake',
      symbol, ticker: pos.ticker, chain: pos.chain,
      qty, priceUsd: 0, totalUsd: 0,
      at: pos.stakedAt,
      validator,
      stakingPositionId: pos.id,
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { position: pos, transaction: tx } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("crypto", "staking-unstake", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const pos = listCr(s.stakingPositions, userId).find(p => p.id === String(params.id || ""));
    if (!pos) return { ok: false, error: "position not found" };
    if (!pos.active) return { ok: false, error: "already unstaked" };
    pos.active = false;
    pos.unstakedAt = String(params.at || dayCr());
    const seq = ensureSeqCr(s, userId);
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind: 'unstake',
      symbol: pos.symbol, ticker: pos.ticker, chain: pos.chain,
      qty: pos.qty, priceUsd: 0, totalUsd: 0,
      at: pos.unstakedAt,
      stakingPositionId: pos.id,
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { position: pos, transaction: tx } };
  });

  registerLensAction("crypto", "staking-rewards-record", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const positionId = String(params.positionId || "");
    const rewardQty = Number(params.rewardQty);
    const rewardUsd = Number(params.rewardUsd);
    if (!Number.isFinite(rewardQty) || rewardQty <= 0 || !Number.isFinite(rewardUsd) || rewardUsd < 0) return { ok: false, error: "positive rewardQty + non-negative rewardUsd required" };
    const pos = listCr(s.stakingPositions, userId).find(p => p.id === positionId);
    if (!pos) return { ok: false, error: "position not found" };
    pos.cumulativeRewardsUsd = (pos.cumulativeRewardsUsd || 0) + rewardUsd;
    const seq = ensureSeqCr(s, userId);
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind: 'reward',
      symbol: pos.symbol, ticker: pos.ticker, chain: pos.chain,
      qty: rewardQty,
      priceUsd: Math.round((rewardUsd / rewardQty) * 10000) / 10000,
      totalUsd: rewardUsd,
      at: String(params.at || dayCr()),
      stakingPositionId: positionId,
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { position: pos, transaction: tx } };
  });

  // ── NFTs ──────────────────────────────────────────────────────

  registerLensAction("crypto", "nfts-list", (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { nfts: listCr(s.nfts, aidCr(ctx)) } };
  });

  registerLensAction("crypto", "nfts-add", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    if (moneyOrNull(params.costBasisUsd, 0) === null) return badNumber("costBasisUsd", "must be a finite amount >= 0");
    if (moneyOrNull(params.floorPriceUsd, 0) === null) return badNumber("floorPriceUsd", "must be a finite amount >= 0");
    const seq = ensureSeqCr(s, userId);
    const nft = {
      id: uidCr('nft'),
      number: `N-${String(seq.nft).padStart(5, '0')}`,
      name,
      collection: String(params.collection || ""),
      chain: CHAIN_OPTIONS.includes(params.chain) ? params.chain : 'ethereum',
      contractAddress: String(params.contractAddress || ""),
      tokenId: String(params.tokenId || ""),
      imageUrl: String(params.imageUrl || ""),
      acquiredAt: String(params.acquiredAt || dayCr()),
      costBasisUsd: Number(params.costBasisUsd) || 0,
      floorPriceUsd: Number(params.floorPriceUsd) || null,
      notes: String(params.notes || ""),
    };
    seq.nft++;
    listCr(s.nfts, userId).push(nft);
    saveCrypto();
    return { ok: true, result: { nft } };
  });

  registerLensAction("crypto", "nfts-delete", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listCr(s.nfts, aidCr(ctx));
    const i = list.findIndex(n => n.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "NFT not found" };
    list.splice(i, 1);
    saveCrypto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Watchlist ─────────────────────────────────────────────────

  registerLensAction("crypto", "watchlist-list", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const set = setCr(s.watchlist, userId);
    const symbols = Array.from(set);
    if (symbols.length === 0) return { ok: true, result: { watchlist: [] } };
    const prices = await fetchLivePrices(symbols);
    const watchlist = symbols.map(sym => ({
      symbol: sym,
      ticker: sym.toUpperCase(),
      priceUsd: prices[sym] ?? null,
    }));
    return { ok: true, result: { watchlist, priceSource: Object.keys(prices).length > 0 ? 'coingecko' : 'unavailable' } };
  });

  registerLensAction("crypto", "watchlist-add", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const symbol = String(params.symbol || "").toLowerCase().trim();
    if (!symbol) return { ok: false, error: "symbol required" };
    setCr(s.watchlist, aidCr(ctx)).add(symbol);
    saveCrypto();
    return { ok: true, result: { symbol, watching: true } };
  });

  registerLensAction("crypto", "watchlist-remove", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const symbol = String(params.symbol || "").toLowerCase().trim();
    setCr(s.watchlist, aidCr(ctx)).delete(symbol);
    saveCrypto();
    return { ok: true, result: { symbol, watching: false } };
  });

  // ── Tax report (calendar-year realized + staking income) ─────

  registerLensAction("crypto", "tax-report", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const year = Number(params.year) || new Date().getFullYear();
    const start = `${year}-01-01`;
    const end = `${year}-12-31`;
    const txs = listCr(s.transactions, userId).filter(t => (t.at || '') >= start && (t.at || '') <= end);
    const sells = txs.filter(t => t.kind === 'sell');
    const rewards = txs.filter(t => t.kind === 'reward');
    const realizedShortTerm = []; // <= 365 days
    const realizedLongTerm = []; // > 365 days
    let shortTermTotal = 0, longTermTotal = 0;
    for (const tx of sells) {
      for (const cl of tx.closedLots || []) {
        const lot = listCr(s.holdings, userId).find(l => l.id === cl.lotId);
        if (!lot) continue;
        const acq = new Date(lot.acquiredAt).getTime();
        const sold = new Date(tx.at).getTime();
        const heldDays = (sold - acq) / 86_400_000;
        const cost = cl.qty * cl.unitCostUsd;
        const proceeds = cl.qty * tx.priceUsd;
        const gain = proceeds - cost;
        const entry = {
          txId: tx.id, lotId: cl.lotId,
          symbol: tx.symbol, ticker: tx.ticker,
          qty: cl.qty,
          acquiredAt: lot.acquiredAt,
          soldAt: tx.at,
          heldDays: Math.round(heldDays),
          costUsd: Math.round(cost * 100) / 100,
          proceedsUsd: Math.round(proceeds * 100) / 100,
          gainUsd: Math.round(gain * 100) / 100,
        };
        if (heldDays > 365) { realizedLongTerm.push(entry); longTermTotal += gain; }
        else { realizedShortTerm.push(entry); shortTermTotal += gain; }
      }
    }
    const incomeFromStaking = rewards.reduce((sum, r) => sum + (r.totalUsd || 0), 0);
    return {
      ok: true,
      result: {
        year,
        realizedShortTerm,
        realizedLongTerm,
        shortTermGainUsd: Math.round(shortTermTotal * 100) / 100,
        longTermGainUsd: Math.round(longTermTotal * 100) / 100,
        totalRealizedUsd: Math.round((shortTermTotal + longTermTotal) * 100) / 100,
        stakingIncomeUsd: Math.round(incomeFromStaking * 100) / 100,
        stakingRewardEvents: rewards.length,
        form: '1099-DA + 1099-MISC (US reporting)',
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── AI portfolio insight (natural-language summary) ──────────

  registerLensAction("crypto", "ai-portfolio-insight", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const lots = listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0);
    if (lots.length === 0) return { ok: true, result: { insight: "(no holdings yet)", source: 'deterministic' } };
    const symbols = Array.from(new Set(lots.map(l => l.symbol)));
    const prices = await fetchLivePrices(symbols);
    const bySym = new Map();
    for (const l of lots) {
      const cur = bySym.get(l.symbol) || { symbol: l.symbol, ticker: l.ticker, qty: 0, cost: 0 };
      cur.qty += l.qtyRemaining;
      cur.cost += l.unitCostUsd * l.qtyRemaining;
      bySym.set(l.symbol, cur);
    }
    const rows = Array.from(bySym.values()).map(r => {
      const price = prices[r.symbol] || 0;
      const value = price * r.qty;
      const pnl = value - r.cost;
      const pnlPct = r.cost > 0 ? (pnl / r.cost) * 100 : 0;
      return { ...r, price, value, pnl, pnlPct };
    });
    rows.sort((a, b) => b.value - a.value);
    const totalValue = rows.reduce((s, r) => s + r.value, 0);
    const totalCost = rows.reduce((s, r) => s + r.cost, 0);
    const top = rows[0];
    const concentration = totalValue > 0 ? (top.value / totalValue) * 100 : 0;
    function deterministic() {
      const lines = [
        `Portfolio: $${totalValue.toFixed(2)} across ${rows.length} asset(s) on cost basis $${totalCost.toFixed(2)} (${totalCost > 0 ? (((totalValue - totalCost) / totalCost) * 100).toFixed(1) : '0'}% unrealized).`,
        `Top position: ${top.ticker} (${concentration.toFixed(0)}% of value), ${top.pnlPct >= 0 ? '+' : ''}${top.pnlPct.toFixed(1)}% PnL.`,
      ];
      if (concentration > 60) lines.push(`Heads up: >60% concentrated in ${top.ticker} — consider diversification.`);
      const losers = rows.filter(r => r.pnlPct < -20);
      if (losers.length > 0) lines.push(`${losers.length} position(s) down >20% — review thesis or tax-loss harvest candidates.`);
      return lines.join(' ');
    }
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function') return { ok: true, result: { insight: deterministic(), source: 'deterministic', stats: { totalValueUsd: totalValue, totalCostUsd: totalCost, concentrationPct: concentration } } };
    try {
      const context = rows.slice(0, 8).map(r => `${r.ticker}: ${r.qty} @ $${(r.cost / Math.max(1, r.qty)).toFixed(2)} avg cost, now $${r.price.toFixed(2)} (${r.pnlPct >= 0 ? '+' : ''}${r.pnlPct.toFixed(1)}%)`).join('\n');
      const r = await brain({
        messages: [
          { role: 'system', content: "You are a crypto portfolio analyst. Write 2-3 short sentences. Highlight concentration risk, biggest winner/loser, and one factual observation. NOT financial advice. Use only the facts provided." },
          { role: 'user', content: `Portfolio total value: $${totalValue.toFixed(2)} / cost: $${totalCost.toFixed(2)}\n\n${context}` },
        ],
        temperature: 0.2, maxTokens: 600,
      });
      const text = String(r?.content || r?.text || '').trim() || deterministic();
      return { ok: true, result: { insight: text, source: 'brain', stats: { totalValueUsd: totalValue, totalCostUsd: totalCost, concentrationPct: concentration } } };
    } catch (_e) {
      return { ok: true, result: { insight: deterministic(), source: 'deterministic_after_brain_error', stats: { totalValueUsd: totalValue, totalCostUsd: totalCost, concentrationPct: concentration } } };
    }
  });

  // ── Wallets / accounts (Coinbase + MetaMask multi-account) ────

  const WALLET_KINDS = ['hot', 'hardware', 'exchange', 'watch'];

  registerLensAction("crypto", "wallet-list", (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { wallets: listCr(s.wallets, aidCr(ctx)) } };
  });

  registerLensAction("crypto", "wallet-create", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "wallet name required" };
    const wallet = {
      id: uidCr('wal'), name: name.slice(0, 80),
      kind: WALLET_KINDS.includes(params.kind) ? params.kind : 'hot',
      address: String(params.address || '').trim().slice(0, 120) || null,
      createdAt: isoCr(),
    };
    listCr(s.wallets, aidCr(ctx)).push(wallet);
    saveCrypto();
    return { ok: true, result: { wallet } };
  });

  registerLensAction("crypto", "wallet-rename", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const wallet = listCr(s.wallets, aidCr(ctx)).find(w => w.id === params.id);
    if (!wallet) return { ok: false, error: "wallet not found" };
    if (params.name != null) wallet.name = String(params.name).trim().slice(0, 80) || wallet.name;
    if (params.kind != null && WALLET_KINDS.includes(params.kind)) wallet.kind = params.kind;
    saveCrypto();
    return { ok: true, result: { wallet } };
  });

  registerLensAction("crypto", "wallet-delete", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const arr = listCr(s.wallets, userId);
    const i = arr.findIndex(w => w.id === params.id);
    if (i < 0) return { ok: false, error: "wallet not found" };
    arr.splice(i, 1);
    // Holdings keep their now-dangling walletId; they fall back to "unassigned".
    saveCrypto();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Send (transfer crypto out — FIFO-debits holdings) ─────────

  // Shared FIFO debit: closes oldest lots first. Returns null if short.
  function cryFifoDebit(s, userId, symbol, qty) {
    const lots = listCr(s.holdings, userId)
      .filter(l => l.symbol === symbol && l.qtyRemaining > 0)
      .sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt));
    const avail = lots.reduce((sum, l) => sum + l.qtyRemaining, 0);
    if (qty > avail + 1e-9) return null;
    let remaining = qty, costBasis = 0;
    const closedLots = [];
    for (const lot of lots) {
      if (remaining <= 0) break;
      const take = Math.min(lot.qtyRemaining, remaining);
      costBasis += take * lot.unitCostUsd;
      lot.qtyRemaining = Math.max(0, lot.qtyRemaining - take);
      closedLots.push({ lotId: lot.id, qty: take, unitCostUsd: lot.unitCostUsd });
      remaining -= take;
    }
    return { costBasis: Math.round(costBasis * 100) / 100, closedLots, ticker: lots[0]?.ticker, chain: lots[0]?.chain };
  }

  registerLensAction("crypto", "send", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || "").trim().toLowerCase();
    const qty = Number(params.qty);
    const toAddress = String(params.toAddress || "").trim();
    if (!symbol || !Number.isFinite(qty) || qty <= 0) return { ok: false, error: "symbol + positive qty required" };
    if (!toAddress) return { ok: false, error: "destination address required" };
    const networkFeeUsd = Math.max(0, Number(params.networkFeeUsd) || 0);
    const debit = cryFifoDebit(s, userId, symbol, qty);
    if (!debit) return { ok: false, error: `insufficient ${symbol.toUpperCase()} balance` };
    const seq = ensureSeqCr(s, userId);
    const tx = {
      id: uidCr('tx'),
      number: `T-${String(seq.tx).padStart(6, '0')}`,
      kind: 'send',
      symbol, ticker: debit.ticker || symbol.toUpperCase(),
      chain: debit.chain || 'ethereum',
      qty,
      priceUsd: null,
      totalUsd: 0,
      costBasisUsd: debit.costBasis,
      networkFeeUsd,
      toAddress,
      at: String(params.at || dayCr()),
      closedLots: debit.closedLots,
      notes: String(params.notes || ''),
    };
    seq.tx++;
    listCr(s.transactions, userId).push(tx);
    saveCrypto();
    return { ok: true, result: { transaction: tx } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Limit orders (Coinbase Advanced Trade) ────────────────────

  registerLensAction("crypto", "order-create", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || "").trim().toLowerCase();
    const side = params.side === 'sell' ? 'sell' : 'buy';
    const qty = Number(params.qty);
    const limitPriceUsd = Number(params.limitPriceUsd);
    if (!symbol || !Number.isFinite(qty) || qty <= 0) return { ok: false, error: "symbol + positive qty required" };
    if (!Number.isFinite(limitPriceUsd) || limitPriceUsd <= 0) return { ok: false, error: "positive limitPriceUsd required" };
    const order = {
      id: uidCr('ord'),
      symbol,
      ticker: String(params.ticker || symbol).toUpperCase(),
      chain: CHAIN_OPTIONS.includes(params.chain) ? params.chain : 'ethereum',
      side, qty, limitPriceUsd,
      status: 'open',
      createdAt: isoCr(),
      filledAt: null,
      note: String(params.note || ''),
    };
    listCr(s.orders, userId).push(order);
    saveCrypto();
    return { ok: true, result: { order } };
  });

  registerLensAction("crypto", "order-list", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const status = ['open', 'filled', 'cancelled'].includes(params.status) ? params.status : null;
    let list = listCr(s.orders, aidCr(ctx));
    if (status) list = list.filter(o => o.status === status);
    return { ok: true, result: { orders: list.slice().reverse(), total: list.length } };
  });

  registerLensAction("crypto", "order-cancel", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const order = listCr(s.orders, aidCr(ctx)).find(o => o.id === params.id);
    if (!order) return { ok: false, error: "order not found" };
    if (order.status !== 'open') return { ok: false, error: `order is already ${order.status}` };
    order.status = 'cancelled';
    order.cancelledAt = isoCr();
    saveCrypto();
    return { ok: true, result: { order } };
  });

  // Fill engine — fills open limit orders when the live price crosses.
  registerLensAction("crypto", "orders-check", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const open = listCr(s.orders, userId).filter(o => o.status === 'open');
    if (open.length === 0) return { ok: true, result: { filled: [], stillOpen: 0, priceSource: 'n/a' } };
    const prices = await fetchLivePrices(Array.from(new Set(open.map(o => o.symbol))));
    if (Object.keys(prices).length === 0) {
      return { ok: true, result: { filled: [], stillOpen: open.length, priceSource: 'unavailable' } };
    }
    const seq = ensureSeqCr(s, userId);
    const filled = [];
    for (const order of open) {
      const price = prices[order.symbol];
      if (typeof price !== 'number') continue;
      const crosses = order.side === 'buy' ? price <= order.limitPriceUsd : price >= order.limitPriceUsd;
      if (!crosses) continue;
      if (order.side === 'buy') {
        const cost = Math.round(order.qty * order.limitPriceUsd * 100) / 100;
        const lot = {
          id: uidCr('lot'), number: `H-${String(seq.lot).padStart(5, '0')}`,
          symbol: order.symbol, ticker: order.ticker, chain: order.chain,
          qty: order.qty, qtyRemaining: order.qty,
          costBasisUsd: cost, unitCostUsd: order.limitPriceUsd,
          acquiredAt: dayCr(), source: 'limit-order', notes: `Filled order ${order.id}`,
        };
        seq.lot++;
        listCr(s.holdings, userId).push(lot);
        const tx = {
          id: uidCr('tx'), number: `T-${String(seq.tx).padStart(6, '0')}`,
          kind: 'buy', symbol: order.symbol, ticker: order.ticker, chain: order.chain,
          qty: order.qty, priceUsd: order.limitPriceUsd, totalUsd: cost,
          at: dayCr(), lotId: lot.id, notes: `Limit order fill`,
        };
        seq.tx++;
        listCr(s.transactions, userId).push(tx);
      } else {
        const debit = cryFifoDebit(s, userId, order.symbol, order.qty);
        if (!debit) { order.note = 'fill skipped — insufficient balance'; continue; }
        const proceeds = Math.round(order.qty * order.limitPriceUsd * 100) / 100;
        const tx = {
          id: uidCr('tx'), number: `T-${String(seq.tx).padStart(6, '0')}`,
          kind: 'sell', symbol: order.symbol, ticker: order.ticker, chain: order.chain,
          qty: order.qty, priceUsd: order.limitPriceUsd, totalUsd: proceeds,
          costBasisUsd: debit.costBasis,
          realizedPnlUsd: Math.round((proceeds - debit.costBasis) * 100) / 100,
          at: dayCr(), closedLots: debit.closedLots, notes: `Limit order fill`,
        };
        seq.tx++;
        listCr(s.transactions, userId).push(tx);
      }
      order.status = 'filled';
      order.filledAt = isoCr();
      order.fillPriceUsd = price;
      filled.push(order);
    }
    saveCrypto();
    return {
      ok: true,
      result: {
        filled,
        filledCount: filled.length,
        stillOpen: open.length - filled.length,
        priceSource: 'coingecko',
      },
    };
  });

  // ── Portfolio value snapshots / performance ───────────────────

  registerLensAction("crypto", "portfolio-snapshot", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const lots = listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0);
    const prices = await fetchLivePrices(Array.from(new Set(lots.map(l => l.symbol))));
    let totalValue = 0, totalCost = 0;
    for (const l of lots) {
      totalValue += (prices[l.symbol] || 0) * l.qtyRemaining;
      totalCost += l.unitCostUsd * l.qtyRemaining;
    }
    const snap = {
      date: dayCr(),
      totalValueUsd: Math.round(totalValue * 100) / 100,
      totalCostUsd: Math.round(totalCost * 100) / 100,
      capturedAt: isoCr(),
    };
    const series = listCr(s.valueSnapshots, userId);
    const sameDay = series.findIndex(x => x.date === snap.date);
    if (sameDay >= 0) series[sameDay] = snap; else series.push(snap);
    saveCrypto();
    return { ok: true, result: { snapshot: snap, priceSource: Object.keys(prices).length > 0 ? 'coingecko' : 'unavailable' } };
  });

  registerLensAction("crypto", "portfolio-history", (ctx, _a, _p = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const series = listCr(s.valueSnapshots, aidCr(ctx)).slice().sort((a, b) => a.date.localeCompare(b.date));
    if (series.length < 2) {
      return { ok: true, result: { series, points: series.length, message: series.length ? 'Capture more snapshots to see performance.' : 'No snapshots yet.' } };
    }
    const first = series[0], last = series[series.length - 1];
    let bestDay = null, worstDay = null;
    for (let i = 1; i < series.length; i++) {
      const delta = series[i].totalValueUsd - series[i - 1].totalValueUsd;
      if (!bestDay || delta > bestDay.delta) bestDay = { date: series[i].date, delta: Math.round(delta * 100) / 100 };
      if (!worstDay || delta < worstDay.delta) worstDay = { date: series[i].date, delta: Math.round(delta * 100) / 100 };
    }
    const change = last.totalValueUsd - first.totalValueUsd;
    return {
      ok: true,
      result: {
        series, points: series.length,
        startValueUsd: first.totalValueUsd, endValueUsd: last.totalValueUsd,
        changeUsd: Math.round(change * 100) / 100,
        changePct: first.totalValueUsd > 0 ? Math.round((change / first.totalValueUsd) * 10000) / 100 : 0,
        bestDay, worstDay,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Market overview (CoinGecko trending / gainers / losers) ───

  registerLensAction("crypto", "market-overview", async (_ctx, _a, _p = {}) => {
    try {
      const [trendingRead, marketsRead, globalRead] = await Promise.all([
        cgRead('/search/trending').catch(() => null),
        fetchAndShape('/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h').catch(() => null),
        cgRead('/global').catch(() => null),
      ]);
      const trendingRaw = trendingRead?.data ?? null;
      const markets = marketsRead?.tokens ?? [];
      const globalRaw = globalRead?.data ?? null;
      if (markets.length === 0 && !Array.isArray(trendingRaw?.coins)) {
        return { ok: false, error: "coingecko unreachable: market data unavailable" };
      }
      const trending = Array.isArray(trendingRaw?.coins)
        ? trendingRaw.coins.slice(0, 10).map(c => ({
          id: c.item?.id, symbol: (c.item?.symbol || '').toUpperCase(),
          name: c.item?.name, rank: c.item?.market_cap_rank || null, iconUrl: c.item?.small || null,
        }))
        : [];
      const withChange = markets.filter(m => Number.isFinite(m.change24h));
      const gainers = [...withChange].sort((a, b) => b.change24h - a.change24h).slice(0, 10);
      const losers = [...withChange].sort((a, b) => a.change24h - b.change24h).slice(0, 10);
      const g = globalRaw?.data || {};
      return {
        ok: true,
        result: {
          trending, gainers, losers,
          global: {
            totalMarketCapUsd: Number(g.total_market_cap?.usd) || null,
            totalVolume24hUsd: Number(g.total_volume?.usd) || null,
            marketCapChange24hPct: Number(g.market_cap_change_percentage_24h_usd) || null,
            btcDominancePct: Number(g.market_cap_percentage?.btc) || null,
            ethDominancePct: Number(g.market_cap_percentage?.eth) || null,
            activeCoins: Number(g.active_cryptocurrencies) || null,
          },
          source: 'coingecko',
          ...cgFreshness(trendingRead, marketsRead, globalRead),
        },
      };
    } catch (e) {
      return { ok: false, error: `coingecko unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Dashboard summary ────────────────────────────────────────

  registerLensAction("crypto", "dashboard-summary", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const lots = listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0);
    const symbols = Array.from(new Set(lots.map(l => l.symbol)));
    const prices = await fetchLivePrices(symbols);
    let totalValue = 0, totalCost = 0;
    for (const l of lots) {
      totalValue += (prices[l.symbol] || 0) * l.qtyRemaining;
      totalCost += l.unitCostUsd * l.qtyRemaining;
    }
    const recurring = listCr(s.recurringBuys, userId).filter(rb => rb.active);
    const staked = listCr(s.stakingPositions, userId).filter(p => p.active);
    const watchSize = setCr(s.watchlist, userId).size;
    const nftCount = listCr(s.nfts, userId).length;
    const alerts = (s.priceAlerts || []).filter(a => a.userId === userId).length;
    return {
      ok: true,
      result: {
        totalValueUsd: Math.round(totalValue * 100) / 100,
        unrealizedPnlUsd: Math.round((totalValue - totalCost) * 100) / 100,
        unrealizedPnlPct: totalCost > 0 ? Math.round(((totalValue - totalCost) / totalCost) * 10000) / 100 : 0,
        symbolCount: symbols.length,
        lotCount: lots.length,
        activeRecurringBuys: recurring.length,
        activeStakingPositions: staked.length,
        watchlistSize: watchSize,
        nftCount,
        priceAlertCount: alerts,
        priceSource: Object.keys(prices).length > 0 ? 'coingecko' : 'unavailable',
      },
    };
  });

  // ═══════════════════════════════════════════════════════════════
  //  2026 backlog — on-chain sync, price streaming, allocation +
  //  rebalancing, CSV cost-basis import, multi-chain filtering,
  //  push alert delivery.
  // ═══════════════════════════════════════════════════════════════

  // ── On-chain balance sync (read-only public RPC) ──────────────
  // Reads a wallet's native + ERC-20 balances from free keyless
  // public endpoints. Ethereum mainnet via the public Cloudflare /
  // ankr RPC (eth_getBalance), other native coins via free explorers.
  // No private keys, no signing — strictly read-only. Imports the
  // synced balances as cost-basis-zero observation lots tagged
  // source='onchain-sync' so they fold into the portfolio without
  // corrupting realized G/L (a synced lot has no purchase price).

  const RPC_ENDPOINTS = {
    ethereum: 'https://ethereum-rpc.publicnode.com',
    polygon: 'https://polygon-bor-rpc.publicnode.com',
    base: 'https://base-rpc.publicnode.com',
    arbitrum: 'https://arbitrum-one-rpc.publicnode.com',
    optimism: 'https://optimism-rpc.publicnode.com',
    avalanche: 'https://avalanche-c-chain-rpc.publicnode.com',
  };
  const CHAIN_NATIVE = {
    ethereum: { symbol: 'ethereum', ticker: 'ETH', decimals: 18 },
    polygon: { symbol: 'matic-network', ticker: 'MATIC', decimals: 18 },
    base: { symbol: 'ethereum', ticker: 'ETH', decimals: 18 },
    arbitrum: { symbol: 'ethereum', ticker: 'ETH', decimals: 18 },
    optimism: { symbol: 'ethereum', ticker: 'ETH', decimals: 18 },
    avalanche: { symbol: 'avalanche-2', ticker: 'AVAX', decimals: 18 },
  };

  async function rpcCall(endpoint, method, params) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 8000);
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!r.ok) throw new Error(`RPC HTTP ${r.status}`);
      const j = await r.json();
      if (j.error) throw new Error(`RPC ${j.error.code}: ${j.error.message}`);
      return j.result;
    } finally {
      clearTimeout(t);
    }
  }

  registerLensAction("crypto", "onchain-sync", async (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const address = String(params.address || '').trim();
    const chain = String(params.chain || 'ethereum').toLowerCase();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      return { ok: false, error: "valid 0x EVM address required" };
    }
    const endpoint = RPC_ENDPOINTS[chain];
    const native = CHAIN_NATIVE[chain];
    if (!endpoint || !native) {
      return { ok: false, error: `unsupported chain '${chain}' — one of: ${Object.keys(RPC_ENDPOINTS).join(', ')}` };
    }
    let weiHex;
    try {
      weiHex = await rpcCall(endpoint, 'eth_getBalance', [address, 'latest']);
    } catch (e) {
      return { ok: false, error: `RPC unreachable for ${chain}: ${e instanceof Error ? e.message : String(e)}` };
    }
    const wei = BigInt(weiHex || '0x0');
    const balance = Number(wei) / Math.pow(10, native.decimals);
    // Replace any prior onchain-sync lots for (address, chain, symbol)
    // so a re-sync reflects the current chain state, not the sum.
    const tag = `onchain-sync:${chain}:${address.toLowerCase()}`;
    const holdings = listCr(s.holdings, userId);
    for (let i = holdings.length - 1; i >= 0; i--) {
      if (holdings[i].source === tag) holdings.splice(i, 1);
    }
    let lot = null;
    if (balance > 0) {
      const seq = ensureSeqCr(s, userId);
      lot = {
        id: uidCr('lot'),
        number: `H-${String(seq.lot).padStart(5, '0')}`,
        symbol: native.symbol,
        ticker: native.ticker,
        chain,
        qty: balance,
        qtyRemaining: balance,
        costBasisUsd: 0,           // synced — no purchase price known
        unitCostUsd: 0,
        acquiredAt: dayCr(),
        source: tag,
        walletId: params.walletId ? String(params.walletId) : null,
        onchain: true,
        notes: `On-chain sync of ${address}`,
      };
      seq.lot++;
      holdings.push(lot);
    }
    // Track sync metadata per address so the UI can show "last synced".
    if (!s.onchainSyncs) s.onchainSyncs = new Map();
    const syncList = s.onchainSyncs.get(userId) || [];
    const existing = syncList.findIndex(x => x.address.toLowerCase() === address.toLowerCase() && x.chain === chain);
    const record = {
      address, chain,
      nativeTicker: native.ticker,
      balance: Math.round(balance * 1e8) / 1e8,
      syncedAt: isoCr(),
    };
    if (existing >= 0) syncList[existing] = record; else syncList.push(record);
    s.onchainSyncs.set(userId, syncList);
    saveCrypto();
    return {
      ok: true,
      result: {
        address, chain,
        nativeTicker: native.ticker,
        balance: record.balance,
        lot,
        syncedAt: record.syncedAt,
        notes: "Synced balance imported as a zero-cost observation lot. Set a cost basis via holdings-add to track realized P&L.",
      },
    };
  });

  registerLensAction("crypto", "onchain-syncs-list", (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.onchainSyncs) s.onchainSyncs = new Map();
    return { ok: true, result: { syncs: s.onchainSyncs.get(aidCr(ctx)) || [] } };
  });

  // ── Live price stream snapshot (poll-driven ticker) ───────────
  // The frontend polls this on a short interval to drive a live P&L
  // ticker. Returns each held symbol's current price plus the
  // portfolio's live total value + unrealized P&L computed against
  // FIFO cost basis. Real CoinGecko prices only — no synthetic ticks.

  registerLensAction("crypto", "price-stream", async (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const lots = listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0);
    // Optional extra symbols to track (e.g. watchlist) even with no holdings.
    const extra = Array.isArray(params.symbols)
      ? params.symbols.map(x => String(x).toLowerCase()).filter(Boolean)
      : [];
    const symbols = Array.from(new Set([...lots.map(l => l.symbol), ...extra]));
    if (symbols.length === 0) {
      return { ok: true, result: { ticks: [], totalValueUsd: 0, unrealizedPnlUsd: 0, at: isoCr() } };
    }
    const prices = await fetchLivePrices(symbols);
    if (Object.keys(prices).length === 0) {
      return { ok: true, result: { ticks: [], totalValueUsd: 0, unrealizedPnlUsd: 0, at: isoCr(), priceSource: 'unavailable' } };
    }
    // Aggregate holdings per symbol for the ticker.
    const bySym = new Map();
    for (const l of lots) {
      const cur = bySym.get(l.symbol) || { symbol: l.symbol, ticker: l.ticker, qty: 0, cost: 0 };
      cur.qty += l.qtyRemaining;
      cur.cost += l.unitCostUsd * l.qtyRemaining;
      bySym.set(l.symbol, cur);
    }
    let totalValue = 0, totalCost = 0;
    const ticks = symbols.map(sym => {
      const price = prices[sym] ?? null;
      const agg = bySym.get(sym);
      const qty = agg ? agg.qty : 0;
      const cost = agg ? agg.cost : 0;
      const value = price !== null ? price * qty : null;
      if (value !== null) { totalValue += value; totalCost += cost; }
      return {
        symbol: sym,
        ticker: agg ? agg.ticker : sym.toUpperCase(),
        priceUsd: price,
        qty,
        valueUsd: value !== null ? Math.round(value * 100) / 100 : null,
        unrealizedPnlUsd: value !== null ? Math.round((value - cost) * 100) / 100 : null,
      };
    });
    return {
      ok: true,
      result: {
        ticks,
        totalValueUsd: Math.round(totalValue * 100) / 100,
        totalCostUsd: Math.round(totalCost * 100) / 100,
        unrealizedPnlUsd: Math.round((totalValue - totalCost) * 100) / 100,
        unrealizedPnlPct: totalCost > 0 ? Math.round(((totalValue - totalCost) / totalCost) * 10000) / 100 : 0,
        at: isoCr(),
        priceSource: 'coingecko',
      },
    };
  });

  // ── Allocation breakdown + rebalancing suggestions ────────────
  // Computes current allocation vs an optional target allocation and
  // emits buy/sell suggestions to close the gap. Targets supplied as
  // { symbol: percentWeight }; if omitted, suggests an equal-weight
  // target across held symbols. All math against real live prices.

  registerLensAction("crypto", "allocation-breakdown", async (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const lots = listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0);
    if (lots.length === 0) {
      return { ok: true, result: { breakdown: [], totalValueUsd: 0, rebalance: [], message: "No holdings yet." } };
    }
    const bySym = new Map();
    for (const l of lots) {
      const cur = bySym.get(l.symbol) || { symbol: l.symbol, ticker: l.ticker, qty: 0, cost: 0 };
      cur.qty += l.qtyRemaining;
      cur.cost += l.unitCostUsd * l.qtyRemaining;
      bySym.set(l.symbol, cur);
    }
    const symbols = Array.from(bySym.keys());
    const prices = await fetchLivePrices(symbols);
    const priced = symbols.map(sym => {
      const agg = bySym.get(sym);
      const price = prices[sym] || 0;
      return { ...agg, price, value: price * agg.qty };
    }).filter(x => x.value > 0);
    const totalValue = priced.reduce((sum, x) => sum + x.value, 0);
    if (totalValue <= 0) {
      return { ok: false, error: "no live prices available — cannot compute allocation" };
    }
    // Target weights: supplied or equal-weight.
    const rawTargets = (params.targets && typeof params.targets === 'object') ? params.targets : null;
    const targetMap = new Map();
    if (rawTargets) {
      let sumT = 0;
      for (const [k, v] of Object.entries(rawTargets)) {
        const w = Number(v);
        if (Number.isFinite(w) && w > 0) { targetMap.set(String(k).toLowerCase(), w); sumT += w; }
      }
      // Normalise to 100 if the caller's numbers don't sum cleanly.
      if (sumT > 0 && Math.abs(sumT - 100) > 0.01) {
        for (const [k, v] of targetMap) targetMap.set(k, (v / sumT) * 100);
      }
    } else {
      const eq = 100 / priced.length;
      for (const x of priced) targetMap.set(x.symbol, eq);
    }
    const breakdown = priced.map(x => {
      const currentPct = (x.value / totalValue) * 100;
      const targetPct = targetMap.get(x.symbol) ?? 0;
      return {
        symbol: x.symbol,
        ticker: x.ticker,
        qty: x.qty,
        priceUsd: x.price,
        valueUsd: Math.round(x.value * 100) / 100,
        currentPct: Math.round(currentPct * 100) / 100,
        targetPct: Math.round(targetPct * 100) / 100,
        driftPct: Math.round((currentPct - targetPct) * 100) / 100,
      };
    }).sort((a, b) => b.valueUsd - a.valueUsd);
    // Rebalance suggestions: bring each position to its target value.
    const driftThreshold = Math.max(0, Number(params.driftThresholdPct) || 2);
    const rebalance = [];
    for (const b of breakdown) {
      const targetValue = (b.targetPct / 100) * totalValue;
      const deltaUsd = targetValue - b.valueUsd;
      if (Math.abs(b.driftPct) < driftThreshold) continue;
      const deltaQty = b.priceUsd > 0 ? deltaUsd / b.priceUsd : 0;
      rebalance.push({
        symbol: b.symbol,
        ticker: b.ticker,
        action: deltaUsd > 0 ? 'buy' : 'sell',
        deltaUsd: Math.round(Math.abs(deltaUsd) * 100) / 100,
        deltaQty: Math.round(Math.abs(deltaQty) * 1e8) / 1e8,
        currentPct: b.currentPct,
        targetPct: b.targetPct,
      });
    }
    rebalance.sort((a, b) => b.deltaUsd - a.deltaUsd);
    return {
      ok: true,
      result: {
        breakdown,
        totalValueUsd: Math.round(totalValue * 100) / 100,
        rebalance,
        targetMode: rawTargets ? 'custom' : 'equal-weight',
        driftThresholdPct: driftThreshold,
        priceSource: 'coingecko',
      },
    };
  });

  // ── Transaction CSV import (cost-basis accuracy) ──────────────
  // Parses an exchange-export CSV and creates holding lots / sell tx
  // so cost basis reflects the real trade history. Accepts a flexible
  // header set: columns matched case-insensitively. Required:
  // date, type (buy/sell), symbol, qty. Optional: price, total, fee.

  function parseCsv(text) {
    const rows = [];
    const lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim().length > 0);
    for (const line of lines) {
      const cells = [];
      let cur = '', inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (ch === '"') inQuotes = false;
          else cur += ch;
        } else {
          if (ch === '"') inQuotes = true;
          else if (ch === ',') { cells.push(cur); cur = ''; }
          else cur += ch;
        }
      }
      cells.push(cur);
      rows.push(cells.map(c => c.trim()));
    }
    return rows;
  }

  registerLensAction("crypto", "import-csv", (ctx, _a, params = {}) => {
  try {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const csv = String(params.csv || '');
    if (!csv.trim()) return { ok: false, error: "csv text required" };
    const rows = parseCsv(csv);
    if (rows.length < 2) return { ok: false, error: "CSV needs a header row and at least one data row" };
    const header = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const col = (...names) => {
      for (const n of names) {
        const idx = header.indexOf(n);
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const cDate = col('date', 'time', 'timestamp', 'createdat');
    const cType = col('type', 'side', 'transactiontype', 'action');
    const cSym = col('symbol', 'asset', 'currency', 'coin', 'token', 'pair');
    const cQty = col('qty', 'quantity', 'amount', 'size', 'units');
    const cPrice = col('price', 'unitprice', 'rate', 'priceusd');
    const cTotal = col('total', 'totalusd', 'value', 'subtotal', 'usd', 'cost', 'proceeds');
    const cFee = col('fee', 'fees', 'commission');
    if (cType < 0 || cSym < 0 || cQty < 0) {
      return { ok: false, error: "CSV must have type, symbol, and qty columns" };
    }
    const seq = ensureSeqCr(s, userId);
    const imported = [];
    const errors = [];
    let buyCount = 0, sellCount = 0;
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const rawType = String(row[cType] || '').toLowerCase();
      const kind = /sell|sold/.test(rawType) ? 'sell' : /buy|bought/.test(rawType) ? 'buy' : null;
      if (!kind) { errors.push({ row: r + 1, reason: `unrecognised type '${row[cType]}'` }); continue; }
      const symbol = String(row[cSym] || '').toLowerCase().replace(/[^a-z0-9-]/g, '').split(/[-/]/)[0];
      const qty = Number(String(row[cQty] || '').replace(/[^0-9.eE-]/g, ''));
      if (!symbol || !Number.isFinite(qty) || qty <= 0) {
        errors.push({ row: r + 1, reason: 'missing/invalid symbol or qty' });
        continue;
      }
      const price = cPrice >= 0 ? Number(String(row[cPrice] || '').replace(/[^0-9.eE-]/g, '')) : NaN;
      let total = cTotal >= 0 ? Number(String(row[cTotal] || '').replace(/[^0-9.eE-]/g, '')) : NaN;
      const fee = cFee >= 0 ? Number(String(row[cFee] || '').replace(/[^0-9.eE-]/g, '')) : 0;
      const feeUsd = Number.isFinite(fee) ? fee : 0;
      let totalSource;
      if (!Number.isFinite(total)) {
        if (Number.isFinite(price)) { total = price * qty; totalSource = 'price'; }
        else { errors.push({ row: r + 1, reason: 'no total and no price — cannot derive cost basis' }); continue; }
      } else {
        totalSource = 'total';
      }
      // Roll the trade fee into BUY cost basis for accuracy — a buy fee
      // raises what the position actually cost you. Sell rows use the
      // gross proceeds total as reported by the exchange (any sell-side
      // fee is already netted out of an exchange's "total"/"proceeds"
      // column, so folding it again would double-count).
      const buyCostUsd = total + feeUsd;
      const sellProceedsUsd = total;
      const at = cDate >= 0 && row[cDate]
        ? (new Date(row[cDate]).toString() !== 'Invalid Date' ? new Date(row[cDate]).toISOString().slice(0, 10) : dayCr())
        : dayCr();
      const ticker = symbol.toUpperCase();
      if (kind === 'buy') {
        const costBasisUsd = Math.round(buyCostUsd * 100) / 100;
        const lot = {
          id: uidCr('lot'),
          number: `H-${String(seq.lot).padStart(5, '0')}`,
          symbol, ticker, chain: 'ethereum',
          qty, qtyRemaining: qty,
          costBasisUsd,
          unitCostUsd: qty > 0 ? buyCostUsd / qty : 0,
          acquiredAt: at,
          feeUsd, totalSource,
          source: 'csv-import',
        };
        seq.lot++;
        listCr(s.holdings, userId).push(lot);
        const tx = {
          id: uidCr('tx'), number: `T-${String(seq.tx).padStart(6, '0')}`,
          kind: 'buy', symbol, ticker, chain: 'ethereum',
          qty, priceUsd: lot.unitCostUsd, totalUsd: lot.costBasisUsd,
          feeUsd,
          at, lotId: lot.id, source: 'csv-import',
        };
        seq.tx++;
        listCr(s.transactions, userId).push(tx);
        imported.push({ row: r + 1, kind, symbol, qty, totalUsd: lot.costBasisUsd });
        buyCount++;
      } else {
        // FIFO sell against existing lots.
        const debit = cryFifoDebit(s, userId, symbol, qty);
        if (!debit) { errors.push({ row: r + 1, reason: `sell ${qty} ${ticker} but insufficient lots` }); continue; }
        const proceedsUsd = Math.round(sellProceedsUsd * 100) / 100;
        const tx = {
          id: uidCr('tx'), number: `T-${String(seq.tx).padStart(6, '0')}`,
          kind: 'sell', symbol, ticker, chain: debit.chain || 'ethereum',
          qty, priceUsd: qty > 0 ? Math.round((proceedsUsd / qty) * 10000) / 10000 : 0,
          totalUsd: proceedsUsd,
          feeUsd,
          costBasisUsd: debit.costBasis,
          realizedPnlUsd: Math.round((proceedsUsd - debit.costBasis) * 100) / 100,
          at, closedLots: debit.closedLots, source: 'csv-import',
        };
        seq.tx++;
        listCr(s.transactions, userId).push(tx);
        imported.push({ row: r + 1, kind, symbol, qty, totalUsd: tx.totalUsd, realizedPnlUsd: tx.realizedPnlUsd });
        sellCount++;
      }
    }
    saveCrypto();
    return {
      ok: true,
      result: {
        importedCount: imported.length,
        buyCount, sellCount,
        errorCount: errors.length,
        imported,
        errors,
        detectedColumns: { type: cType >= 0, symbol: cSym >= 0, qty: cQty >= 0, price: cPrice >= 0, total: cTotal >= 0, fee: cFee >= 0 },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Push price-alert delivery ─────────────────────────────────
  // alert-deliver runs the existing price-alerts-check, then turns
  // freshly-triggered alerts into delivered notifications (persisted
  // per user) and emits a realtime 'crypto:alert' socket event so the
  // UI surfaces them without the user manually running a check.

  registerLensAction("crypto", "alert-deliver", async (ctx, _a, _p = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    if (!s.alertDeliveries) s.alertDeliveries = new Map();
    const active = (s.priceAlerts || []).filter(a => a.userId === userId && a.active && !a.triggeredAt && !a.delivered);
    if (active.length === 0) {
      return { ok: true, result: { delivered: [], checked: 0 } };
    }
    const uniqueIds = [...new Set(active.map(a => a.tokenId))];
    let prices = {};
    try {
      prices = await safeFetchJson(`/simple/price?ids=${encodeURIComponent(uniqueIds.join(","))}&vs_currencies=usd`) || {};
    } catch (_e) {
      return { ok: true, result: { delivered: [], checked: 0, message: "price fetch failed" } };
    }
    const delivered = [];
    const deliveries = s.alertDeliveries.get(userId) || [];
    for (const a of active) {
      const p = Number(prices?.[a.tokenId]?.usd) || 0;
      if (p <= 0) continue;
      if ((a.direction === "above" && p >= a.threshold) || (a.direction === "below" && p <= a.threshold)) {
        a.triggeredAt = isoCr();
        a.delivered = true;
        const note = {
          id: uidCr('notif'),
          alertId: a.id,
          symbol: a.symbol,
          direction: a.direction,
          threshold: a.threshold,
          currentPrice: p,
          message: `${a.symbol} is ${a.direction} $${a.threshold} — now $${p}`,
          deliveredAt: isoCr(),
          read: false,
        };
        deliveries.unshift(note);
        delivered.push(note);
      }
    }
    if (deliveries.length > 200) deliveries.length = 200;
    s.alertDeliveries.set(userId, deliveries);
    if (delivered.length > 0) {
      saveCrypto();
      // Best-effort realtime push so the UI can toast without polling.
      try {
        const emit = globalThis._concordRealtimeEmit || globalThis.realtimeEmit;
        if (typeof emit === 'function') {
          for (const d of delivered) emit('crypto:alert', d, { userId });
        }
      } catch (_e) { /* best effort */ }
    }
    return { ok: true, result: { delivered, checked: active.length } };
  });

  registerLensAction("crypto", "alert-deliveries-list", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.alertDeliveries) s.alertDeliveries = new Map();
    const userId = aidCr(ctx);
    let list = s.alertDeliveries.get(userId) || [];
    if (params.unreadOnly) list = list.filter(d => !d.read);
    return { ok: true, result: { deliveries: list, unreadCount: (s.alertDeliveries.get(userId) || []).filter(d => !d.read).length } };
  });

  registerLensAction("crypto", "alert-deliveries-mark-read", (ctx, _a, params = {}) => {
    const s = getCryptoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.alertDeliveries) s.alertDeliveries = new Map();
    const userId = aidCr(ctx);
    const list = s.alertDeliveries.get(userId) || [];
    const id = params.id ? String(params.id) : null;
    let marked = 0;
    for (const d of list) {
      if ((!id || d.id === id) && !d.read) { d.read = true; marked++; }
    }
    saveCrypto();
    return { ok: true, result: { marked, unreadCount: list.filter(d => !d.read).length } };
  });

  registerLensAction("crypto", "feed", async (ctx, _a, _params = {}) => {
    const STATE = globalThis._concordSTATE; if (!STATE) return { ok: false, error: "STATE unavailable" };
    if (!STATE.cryptoLens) STATE.cryptoLens = {};
    if (!(STATE.cryptoLens.feedSeen instanceof Set)) STATE.cryptoLens.feedSeen = new Set();
    const seen = STATE.cryptoLens.feedSeen;
    try {
      // Shared cache entry with market-overview's trending read (one upstream call per TTL).
      let data;
      try {
        const read = await cgRead("/search/trending");
        // Public "trending today" DTUs are only minted from a fresh read, never from a stale cache entry.
        if (read.stale) return { ok: false, error: "coingecko stale: trending data not refreshed", stale: true, fetchedAt: read.fetchedAt };
        data = read.data;
      } catch (e) { return { ok: false, error: `coingecko ${e?.reason || e?.message || "unavailable"}` }; }
      const coins = (data.coins || []).slice(0, 15);
      const day = new Date().toISOString().slice(0, 10);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const c of coins) {
        const it = c.item || {};
        const key = `${it.id}-${day}`;
        if (!it.id || seen.has(key)) { skipped++; continue; }
        const title = `Trending: ${it.name} (${String(it.symbol || "").toUpperCase()})`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${it.name} (${String(it.symbol || "").toUpperCase()})\nMarket-cap rank: ${it.market_cap_rank || "?"}\nTrending on CoinGecko, ${day}.`,
          tags: ["crypto", "feed", "trending", "coingecko"],
          source: "coingecko-trending-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { coinId: it.id, name: it.name, symbol: it.symbol, rank: it.market_cap_rank },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); seen.add(key); }
      }
      if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } }
      return { ok: true, result: { ingested, skipped, source: "coingecko-trending", dtuIds } };
    } catch (e) { return { ok: false, error: `coingecko unreachable: ${e instanceof Error ? e.message : String(e)}` }; }
  });

  // ═══════════════════════════════════════════════════════════════
  //  Coin Cabinet (approved look 2026-12-22, Tier 2 #7) — record only.
  //  Trading is not open: no buy/sell/swap/send/bridge/stake, no yield,
  //  no prediction, no advice. A holding card appears only from a
  //  recorded or synced balance — a typed price moves nothing: price
  //  observations value existing holdings, they never create one.
  //  Fiat value only from a sourced, timestamped observation; stale
  //  past STALE_HOURS is labelled, missing price = unvalued (never $0).
  //  Wallets are watch-only public addresses; seed/private-key input
  //  is refused and never stored. Legacy trading macros (send, orders,
  //  swap, staking, recurring-buys, allocation rebalance suggestions,
  //  AI insight) remain registered for their own tests but are NOT
  //  surfaced by the Cabinet UI while money is off.
  // ═══════════════════════════════════════════════════════════════
  const CAB_STALE_HOURS = 24;
  const CAB_HONESTY = "Trading is not open yet — this is a record of what you hold. Prices can fall as well as rise; this is not financial advice.";
  function cabState() {
    const s = getCryptoState(); if (!s) return null;
    if (!s.priceObservations) s.priceObservations = new Map();
    if (!s.cabinetApprovals) s.cabinetApprovals = new Map();
    if (!s.cabinetEvents) s.cabinetEvents = new Map();
    if (!s.cabinetWallets) s.cabinetWallets = new Map();
    return s;
  }
  function cabEvent(s, userId, group, text, provenance) {
    listCr(s.cabinetEvents, userId).push({ id: uidCr("cev"), group, text, provenance: provenance || "Recorded by you", at: isoCr() });
  }
  function cabSecretRefusal(params) {
    for (const k of ["privateKey", "seedPhrase", "seed", "mnemonic", "secretKey", "password"]) {
      if (params && params[k] != null && String(params[k]).trim() !== "") {
        return `refused: never enter a ${k === "password" ? "password" : "seed phrase or private key"} here — watch-only public addresses only, keys are never shown or stored here`;
      }
    }
    return null;
  }
  function cabLatestPrices(s, userId) {
    const latest = new Map();
    for (const o of listCr(s.priceObservations, userId)) {
      const cur = latest.get(o.symbol);
      if (!cur || o.observedAt > cur.observedAt) latest.set(o.symbol, o);
    }
    return latest;
  }
  function cabAggregate(s, userId) {
    const lots = listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0);
    const latest = cabLatestPrices(s, userId);
    const bySym = new Map();
    for (const lot of lots) {
      const cur = bySym.get(lot.symbol) || {
        symbol: lot.symbol, ticker: lot.ticker || lot.symbol.toUpperCase(), chains: new Set(),
        qty: 0, lots: [], sources: new Set(), walletIds: new Set(), synced: false,
      };
      cur.chains.add(lot.chain); cur.qty += lot.qtyRemaining;
      cur.lots.push({ id: lot.id, qty: lot.qtyRemaining, chain: lot.chain, source: lot.sourceLabel || lot.source || "Recorded by you", acquiredAt: lot.acquiredAt || null, walletId: lot.walletId || null, costKnown: lot.costKnown === true });
      cur.sources.add(lot.sourceLabel || lot.source || "Recorded by you");
      if (lot.walletId) cur.walletIds.add(lot.walletId);
      if (String(lot.source || "").startsWith("onchain-sync")) cur.synced = true;
      bySym.set(lot.symbol, cur);
    }
    let valuedTotal = 0, anyValued = false;
    const holdings = Array.from(bySym.values()).map(h => {
      const obs = latest.get(h.symbol) || null;
      const valueUsd = obs ? Math.round(h.qty * obs.priceUsd * 100) / 100 : null;
      if (valueUsd != null) { valuedTotal += valueUsd; anyValued = true; }
      const ageH = obs ? (Date.now() - new Date(obs.observedAt).getTime()) / 3600000 : null;
      return {
        symbol: h.symbol, ticker: h.ticker, chains: Array.from(h.chains), qty: h.qty,
        lots: h.lots, lotCount: h.lots.length, sources: Array.from(h.sources),
        statusWords: h.synced ? "Synced" : "Recorded by you",
        priceUsd: obs ? obs.priceUsd : null, priceSource: obs ? obs.source : null,
        priceObservedAt: obs ? obs.observedAt : null,
        priceStale: obs ? ageH > CAB_STALE_HOURS : null,
        valueUsd, sharePct: null,
      };
    }).sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1) || a.ticker.localeCompare(b.ticker));
    valuedTotal = Math.round(valuedTotal * 100) / 100;
    const allocation = [];
    if (anyValued && valuedTotal > 0) {
      let assigned = 0;
      const valued = holdings.filter(h => h.valueUsd != null);
      valued.forEach((h, i) => {
        // Last slice takes the remainder so shares sum to exactly 100.
        const pct = i === valued.length - 1 ? Math.round((100 - assigned) * 100) / 100
          : Math.round((h.valueUsd / valuedTotal) * 10000) / 100;
        assigned += pct; h.sharePct = pct;
        allocation.push({ symbol: h.symbol, ticker: h.ticker, valueUsd: h.valueUsd, pct });
      });
    }
    return {
      holdings, allocation,
      valuedTotalUsd: anyValued ? valuedTotal : null,
      unvaluedSymbols: holdings.filter(h => h.valueUsd == null).map(h => h.ticker),
    };
  }
  function cabMask(address) {
    const a = String(address || "");
    return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
  }
  function cabWalletView(w, full) {
    return {
      id: w.id, name: w.name, network: w.network, watchOnly: true,
      addressDisplay: full ? w.address : cabMask(w.address),
      masked: !full, syncStatus: w.syncStatus || "recorded",
      lastSyncedAt: w.lastSyncedAt || null, createdAt: w.createdAt,
      note: w.syncStatus === "synced" ? `Synced ${w.lastSyncedAt}` : "Recorded by you — not synced. Keys are never shown here.",
    };
  }
  function cabSeries(s, userId) {
    const bySym = new Map();
    for (const o of listCr(s.priceObservations, userId)) {
      if (!bySym.has(o.symbol)) bySym.set(o.symbol, []);
      bySym.get(o.symbol).push(o);
    }
    return Array.from(bySym.entries()).map(([symbol, obs]) => {
      const points = obs.slice().sort((a, b) => a.observedAt.localeCompare(b.observedAt))
        .map(o => ({ at: o.observedAt, priceUsd: o.priceUsd, source: o.source }));
      const first = points[0], last = points[points.length - 1];
      return {
        symbol, ticker: obs[0].ticker || symbol.toUpperCase(), points,
        source: last.source, updatedAt: last.at,
        changePct: points.length > 1 && first.priceUsd > 0
          ? Math.round(((last.priceUsd - first.priceUsd) / first.priceUsd) * 10000) / 100 : null,
        changeWords: points.length > 1
          ? `${last.priceUsd >= first.priceUsd ? "Up" : "Down"} ${Math.abs(Math.round(((last.priceUsd - first.priceUsd) / first.priceUsd) * 10000) / 100)}% across ${points.length} recorded price points (${first.at.slice(0, 10)} → ${last.at.slice(0, 10)}), source: ${last.source}. Past recorded prices do not predict future prices.`
          : "One recorded price point — no change can be computed yet.",
      };
    }).sort((a, b) => a.ticker.localeCompare(b.ticker));
  }

  registerLensAction("crypto", "cabinet-state", (ctx, _a, _p = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const agg = cabAggregate(s, userId);
    const alerts = s.priceAlerts.filter(a => a.userId === userId).map(a => ({
      id: a.id, symbol: a.symbol, ticker: a.ticker || a.symbol.toUpperCase(), direction: a.direction,
      thresholdUsd: a.threshold, status: a.triggeredAt ? "triggered" : (a.active ? "watching" : "off"),
      triggeredAt: a.triggeredAt || null, basis: a.basis || null, delivered: false,
      words: `Alert me in this cabinet if ${a.ticker || a.symbol.toUpperCase()} goes ${a.direction} $${Number(a.threshold).toLocaleString()} (sourced price check).`,
      createdAt: a.createdAt,
    }));
    const approvals = listCr(s.cabinetApprovals, userId);
    const syncs = (s.onchainSyncs && s.onchainSyncs.get(userId)) || [];
    const activity = [
      ...listCr(s.cabinetEvents, userId),
      ...syncs.map(x => ({ id: `sync_${x.chain}_${x.address}`, group: "Synced", text: `${x.nativeTicker} balance synced on ${x.chain}: ${x.balance}`, provenance: `On-chain RPC read ${x.syncedAt}`, at: x.syncedAt })),
      ...approvals.map(a => ({ id: `appr_${a.id}`, group: "Approvals", text: `${a.token} allowance to ${a.spender} — ${a.status}`, provenance: a.sourceLabel, at: a.recordedAt })),
      ...listCr(s.transactions, userId).slice(-50).map(t => ({ id: t.id, group: "Recorded", text: `${t.kind} ${t.qty} ${t.ticker || t.symbol} (legacy record)`, provenance: "Recorded by you", at: t.at })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return {
      ok: true,
      result: {
        moneyOff: true, honesty: CAB_HONESTY, staleThresholdHours: CAB_STALE_HOURS,
        ...agg,
        allocationBasis: agg.valuedTotalUsd != null
          ? `Shares of $${agg.valuedTotalUsd.toLocaleString()} valued holdings only${agg.unvaluedSymbols.length ? `; unvalued excluded: ${agg.unvaluedSymbols.join(", ")}` : ""}.`
          : "No holding has a sourced price yet — allocation cannot be computed, nothing is valued at $0.",
        series: cabSeries(s, userId),
        wallets: listCr(s.cabinetWallets, userId).map(w => cabWalletView(w, false)),
        alerts, approvals, activity,
        counts: { holdings: agg.holdings.length, wallets: listCr(s.cabinetWallets, userId).length, alerts: alerts.length, approvals: approvals.length },
      },
    };
  });

  registerLensAction("crypto", "cabinet-holding-record", (ctx, _a, params = {}) => {
    const secret = cabSecretRefusal(params); if (secret) return { ok: false, error: secret };
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || "").trim().toLowerCase();
    const qty = Number(params.qty);
    if (!symbol) return { ok: false, error: "symbol required (e.g. bitcoin)" };
    if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: "positive recorded quantity required — a typed price alone creates no holding" };
    const chain = CHAIN_OPTIONS.includes(params.chain) ? params.chain : null;
    if (!chain) return { ok: false, error: `network required, one of: ${CHAIN_OPTIONS.join(", ")}` };
    const costKnown = params.costBasisUsd != null && params.costBasisUsd !== "";
    const costBasisUsd = costKnown ? Number(params.costBasisUsd) : null;
    if (costKnown && (!Number.isFinite(costBasisUsd) || costBasisUsd < 0)) return { ok: false, error: "cost basis, if stated, must be a non-negative amount" };
    const seq = ensureSeqCr(s, userId);
    const lot = {
      id: uidCr("lot"), number: `H-${String(seq.lot).padStart(5, "0")}`,
      symbol, ticker: String(params.ticker || symbol).toUpperCase().slice(0, 12), chain,
      qty, qtyRemaining: qty, costKnown,
      costBasisUsd: costKnown ? costBasisUsd : 0, unitCostUsd: costKnown && qty > 0 ? costBasisUsd / qty : 0,
      acquiredAt: params.acquiredAt ? String(params.acquiredAt).slice(0, 10) : null,
      source: "cabinet-record", sourceLabel: String(params.sourceLabel || "Recorded by you").slice(0, 120),
      walletId: params.walletId ? String(params.walletId) : null, notes: String(params.notes || "").slice(0, 300),
      recordedAt: isoCr(),
    };
    seq.lot++;
    listCr(s.holdings, userId).push(lot);
    cabEvent(s, userId, "Recorded", `Holding recorded: ${qty} ${lot.ticker} on ${chain}`, lot.sourceLabel);
    saveCrypto();
    return { ok: true, result: { holding: { ...lot }, note: "Recorded balance only — nothing was bought, sold, or moved." } };
  });

  registerLensAction("crypto", "cabinet-holding-update", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const lot = listCr(s.holdings, aidCr(ctx)).find(l => l.id === String(params.id || ""));
    if (!lot) return { ok: false, error: "holding record not found" };
    if (params.qty != null) {
      const qty = Number(params.qty);
      if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: "corrected quantity must be positive (delete the record to remove it)" };
      lot.qty = qty; lot.qtyRemaining = qty;
      if (lot.costKnown) lot.unitCostUsd = lot.costBasisUsd / qty;
    }
    if (params.sourceLabel != null) lot.sourceLabel = String(params.sourceLabel).slice(0, 120);
    if (params.notes != null) lot.notes = String(params.notes).slice(0, 300);
    if (params.walletId !== undefined) lot.walletId = params.walletId ? String(params.walletId) : null;
    lot.correctedAt = isoCr();
    cabEvent(s, aidCr(ctx), "Recorded", `Holding record corrected: ${lot.qtyRemaining} ${lot.ticker}`, lot.sourceLabel || "Recorded by you");
    saveCrypto();
    return { ok: true, result: { holding: { ...lot } } };
  });

  registerLensAction("crypto", "cabinet-holding-delete", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const arr = listCr(s.holdings, userId);
    const i = arr.findIndex(l => l.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "holding record not found" };
    const [gone] = arr.splice(i, 1);
    cabEvent(s, userId, "Recorded", `Holding record deleted: ${gone.qtyRemaining} ${gone.ticker} (record only — nothing moved on-chain)`, "Recorded by you");
    saveCrypto();
    return { ok: true, result: { id: gone.id, deleted: true } };
  });

  registerLensAction("crypto", "cabinet-import", (ctx, _a, params = {}) => {
    const secret = cabSecretRefusal(params); if (secret) return { ok: false, error: secret };
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const csv = String(params.csv || "");
    if (!csv.trim()) return { ok: false, error: "csv text required: symbol,ticker,chain,qty,source" };
    const rows = parseCsv(csv);
    if (rows.length < 2) return { ok: false, error: "CSV needs a header row and at least one data row" };
    const header = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const col = (...names) => { for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; } return -1; };
    const ci = { symbol: col("symbol", "coin", "id"), ticker: col("ticker"), chain: col("chain", "network"), qty: col("qty", "quantity", "amount", "balance"), source: col("source"), date: col("date", "acquiredat") };
    if (ci.symbol < 0 || ci.qty < 0) return { ok: false, error: "CSV needs symbol and qty columns" };
    const existing = new Set(listCr(s.holdings, userId).map(l => l.importFingerprint).filter(Boolean));
    let added = 0, deduped = 0; const rejected = [];
    rows.slice(1).forEach((row, idx) => {
      const symbol = String(row[ci.symbol] || "").trim().toLowerCase();
      const qty = Number(row[ci.qty]);
      const chain = ci.chain >= 0 ? String(row[ci.chain] || "").trim().toLowerCase() : "";
      const sourceLabel = (ci.source >= 0 && String(row[ci.source] || "").trim()) || String(params.sourceLabel || "Imported by you");
      const date = ci.date >= 0 ? String(row[ci.date] || "").trim().slice(0, 10) : "";
      if (!symbol) { rejected.push({ row: idx + 2, reason: "missing symbol" }); return; }
      if (!Number.isFinite(qty) || qty <= 0) { rejected.push({ row: idx + 2, reason: "quantity must be positive" }); return; }
      if (!CHAIN_OPTIONS.includes(chain)) { rejected.push({ row: idx + 2, reason: `network '${chain || "(blank)"}' not supported — one of ${CHAIN_OPTIONS.join(", ")}` }); return; }
      const fp = [symbol, chain, qty, sourceLabel, date].join("|");
      if (existing.has(fp)) { deduped++; return; }
      existing.add(fp);
      const seq = ensureSeqCr(s, userId);
      listCr(s.holdings, userId).push({
        id: uidCr("lot"), number: `H-${String(seq.lot).padStart(5, "0")}`, symbol,
        ticker: (ci.ticker >= 0 && String(row[ci.ticker] || "").trim().toUpperCase()) || symbol.toUpperCase(),
        chain, qty, qtyRemaining: qty, costKnown: false, costBasisUsd: 0, unitCostUsd: 0,
        acquiredAt: date || null, source: "cabinet-import", sourceLabel: sourceLabel.slice(0, 120),
        importFingerprint: fp, walletId: null, notes: "", recordedAt: isoCr(),
      });
      seq.lot++; added++;
    });
    if (added) cabEvent(s, userId, "Recorded", `Imported ${added} holding record(s), ${deduped} duplicate(s) skipped, ${rejected.length} rejected`, String(params.sourceLabel || "Imported by you"));
    saveCrypto();
    return { ok: true, result: { added, deduped, rejected, note: "Any price column in the file was ignored — imported prices never value a holding. Record a sourced price or refresh from CoinGecko." } };
  });

  registerLensAction("crypto", "cabinet-price-record", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || "").trim().toLowerCase();
    const priceUsd = Number(params.priceUsd);
    const source = String(params.source || "").trim();
    const observedAt = String(params.observedAt || "").trim();
    if (!symbol) return { ok: false, error: "symbol required" };
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) return { ok: false, error: "positive price required" };
    if (!source) return { ok: false, error: "price source required — an unsourced typed price values nothing" };
    const t = Date.parse(observedAt);
    if (!observedAt || Number.isNaN(t)) return { ok: false, error: "observed-at timestamp required" };
    if (t > Date.now() + 5 * 60 * 1000) return { ok: false, error: "observed-at cannot be in the future" };
    const obs = { id: uidCr("px"), symbol, ticker: String(params.ticker || symbol).toUpperCase().slice(0, 12), priceUsd, source: source.slice(0, 120), observedAt: new Date(t).toISOString(), recordedAt: isoCr() };
    listCr(s.priceObservations, userId).push(obs);
    saveCrypto();
    return { ok: true, result: { observation: obs, note: "Price observation recorded. It values existing holdings only — it creates no holding and moves nothing." } };
  });

  registerLensAction("crypto", "cabinet-price-refresh", async (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const held = Array.from(new Set(listCr(s.holdings, userId).filter(l => l.qtyRemaining > 0).map(l => l.symbol)));
    const wanted = Array.isArray(params.symbols) && params.symbols.length
      ? params.symbols.map(x => String(x).toLowerCase()).filter(Boolean) : held;
    if (!wanted.length) return { ok: true, result: { updated: [], unavailable: [], note: "No recorded holdings to price yet." } };
    const prices = await fetchLivePrices(wanted);
    const updated = [], unavailable = [];
    for (const sym of wanted) {
      const p = prices[sym];
      if (p != null && p > 0) {
        const obs = { id: uidCr("px"), symbol: sym, ticker: sym.toUpperCase(), priceUsd: p, source: "CoinGecko", observedAt: isoCr(), recordedAt: isoCr() };
        listCr(s.priceObservations, userId).push(obs); updated.push(obs);
      } else unavailable.push(sym);
    }
    if (updated.length) { cabEvent(s, userId, "Synced", `Prices refreshed from CoinGecko for ${updated.map(o => o.symbol).join(", ")}`, "CoinGecko"); saveCrypto(); }
    return {
      ok: true,
      result: {
        updated, unavailable,
        note: unavailable.length
          ? `CoinGecko price unavailable for ${unavailable.join(", ")} — those holdings stay unvalued, no price was invented.`
          : "Prices recorded from CoinGecko with fetch timestamp.",
      },
    };
  });

  registerLensAction("crypto", "cabinet-wallet-record", (ctx, _a, params = {}) => {
    const secret = cabSecretRefusal(params); if (secret) return { ok: false, error: secret };
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const name = String(params.name || "").trim();
    const network = String(params.network || "").trim().toLowerCase();
    const address = String(params.address || "").trim();
    if (!name) return { ok: false, error: "wallet label required" };
    if (!CHAIN_OPTIONS.includes(network)) return { ok: false, error: `network required, one of: ${CHAIN_OPTIONS.join(", ")}` };
    if (!address) return { ok: false, error: "public watch-only address required — never a seed phrase or private key" };
    const shapeErr = addressShapeError(address, network);
    if (shapeErr) return { ok: false, error: `address does not match its network: ${shapeErr}` };
    // EVM mixed-case carries an EIP-55 checksum we cannot verify without
    // keccak here — say so rather than claim checksum validation.
    const checksumNote = EVM_CHAINS.includes(network) && /[a-f]/.test(address) && /[A-F]/.test(address)
      ? "Address format checked; mixed-case EIP-55 checksum not verified by Concord — confirm the address in your wallet before relying on it."
      : "Address format checked for the stated network.";
    const dup = listCr(s.cabinetWallets, userId).find(w => w.network === network && w.address.toLowerCase() === address.toLowerCase());
    if (dup) return { ok: false, error: `that address is already recorded as “${dup.name}” on ${network}` };
    const wallet = { id: uidCr("cwal"), name: name.slice(0, 80), network, address, watchOnly: true, syncStatus: "recorded", lastSyncedAt: null, createdAt: isoCr() };
    listCr(s.cabinetWallets, userId).push(wallet);
    cabEvent(s, userId, "Recorded", `Watch-only wallet recorded: ${wallet.name} (${network}, ${cabMask(address)})`, "Recorded by you");
    saveCrypto();
    return { ok: true, result: { wallet: cabWalletView(wallet, false), checksumNote, note: "Watch-only record. Keys are never shown here and nothing can be signed or sent from this cabinet." } };
  });

  registerLensAction("crypto", "cabinet-wallet-update", (ctx, _a, params = {}) => {
    const secret = cabSecretRefusal(params); if (secret) return { ok: false, error: secret };
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const w = listCr(s.cabinetWallets, aidCr(ctx)).find(x => x.id === String(params.id || ""));
    if (!w) return { ok: false, error: "wallet record not found" };
    if (params.name != null) w.name = String(params.name).trim().slice(0, 80) || w.name;
    saveCrypto();
    return { ok: true, result: { wallet: cabWalletView(w, params.reveal === true) } };
  });

  registerLensAction("crypto", "cabinet-wallet-delete", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const arr = listCr(s.cabinetWallets, userId);
    const i = arr.findIndex(w => w.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "wallet record not found" };
    const [gone] = arr.splice(i, 1);
    cabEvent(s, userId, "Recorded", `Watch-only wallet record deleted: ${gone.name} (record only)`, "Recorded by you");
    saveCrypto();
    return { ok: true, result: { id: gone.id, deleted: true } };
  });

  registerLensAction("crypto", "cabinet-wallet-sync", async (ctx, _a, params = {}) => {
    // Real balance sync only via the existing public-RPC onchain-sync
    // substrate (EVM native balance). Failure = honest recorded-only.
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const w = listCr(s.cabinetWallets, userId).find(x => x.id === String(params.id || ""));
    if (!w) return { ok: false, error: "wallet record not found" };
    if (!EVM_CHAINS.includes(w.network)) {
      return { ok: true, result: { wallet: cabWalletView(w, false), synced: false, note: `Balance sync is not wired for ${w.network} — this stays a recorded watch-only address, no balance was invented.` } };
    }
    const fn = null; // dispatch happens through the registered macro below via state flag
    void fn;
    return { ok: true, result: { wallet: cabWalletView(w, false), synced: false, needsMacro: "onchain-sync", address: w.address, chain: w.network, walletId: w.id, note: "Use Sync balance — it reads the public chain balance for this address. Nothing is signed." } };
  });

  registerLensAction("crypto", "cabinet-wallet-synced-mark", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const w = listCr(s.cabinetWallets, userId).find(x => x.id === String(params.id || ""));
    if (!w) return { ok: false, error: "wallet record not found" };
    const syncs = (s.onchainSyncs && s.onchainSyncs.get(userId)) || [];
    const rec = syncs.find(x => x.chain === w.network && x.address.toLowerCase() === w.address.toLowerCase());
    if (!rec) return { ok: false, error: "no on-chain sync record exists for this wallet — sync first, status is never claimed without it" };
    w.syncStatus = "synced"; w.lastSyncedAt = rec.syncedAt;
    saveCrypto();
    return { ok: true, result: { wallet: cabWalletView(w, false), balance: rec.balance, nativeTicker: rec.nativeTicker } };
  });

  registerLensAction("crypto", "cabinet-alert-create", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const symbol = String(params.symbol || "").trim().toLowerCase();
    const direction = params.direction === "below" ? "below" : params.direction === "above" ? "above" : null;
    const threshold = Number(params.thresholdUsd ?? params.threshold);
    if (!symbol || !direction) return { ok: false, error: "symbol and direction (above/below) required" };
    if (!Number.isFinite(threshold) || threshold <= 0) return { ok: false, error: "positive threshold in USD required" };
    const alert = {
      id: uidCr("alert"), userId, tokenId: symbol, symbol,
      ticker: String(params.ticker || symbol).toUpperCase().slice(0, 12),
      direction, threshold, active: true, triggeredAt: null, basis: null, createdAt: isoCr(),
    };
    s.priceAlerts.push(alert);
    cabEvent(s, userId, "Recorded", `Alert set: ${alert.ticker} ${direction} $${threshold.toLocaleString()}`, "Recorded by you");
    saveCrypto();
    return { ok: true, result: { alert: { ...alert, delivered: false }, note: "In-cabinet alert only. It is checked against sourced price observations when you press Check alerts; no message is sent anywhere." } };
  });

  registerLensAction("crypto", "cabinet-alert-evaluate", (ctx, _a, _p = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const latest = cabLatestPrices(s, userId);
    const triggered = [], unevaluated = [], watching = [];
    for (const a of s.priceAlerts.filter(x => x.userId === userId && x.active && !x.triggeredAt)) {
      const obs = latest.get(a.symbol);
      if (!obs) { unevaluated.push({ id: a.id, ticker: a.ticker || a.symbol, reason: "no sourced price observation for this symbol yet" }); continue; }
      const hit = a.direction === "above" ? obs.priceUsd >= a.threshold : obs.priceUsd <= a.threshold;
      if (hit) {
        a.triggeredAt = isoCr();
        a.basis = { priceUsd: obs.priceUsd, source: obs.source, observedAt: obs.observedAt, thresholdUsd: a.threshold, direction: a.direction };
        triggered.push({ id: a.id, ticker: a.ticker || a.symbol, basis: a.basis, delivered: false });
        cabEvent(s, userId, "Recorded", `Alert triggered: ${a.ticker || a.symbol} ${a.direction} $${Number(a.threshold).toLocaleString()} — sourced price $${obs.priceUsd.toLocaleString()} (${obs.source}, ${obs.observedAt})`, obs.source);
      } else watching.push({ id: a.id, ticker: a.ticker || a.symbol, priceUsd: obs.priceUsd, source: obs.source, observedAt: obs.observedAt });
    }
    if (triggered.length) saveCrypto();
    return { ok: true, result: { triggered, unevaluated, watching, note: "Checked only against sourced, timestamped price observations. Triggered is an in-cabinet state — nothing was delivered anywhere." } };
  });

  registerLensAction("crypto", "cabinet-alert-delete", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const i = s.priceAlerts.findIndex(a => a.id === String(params.id || "") && a.userId === userId);
    if (i < 0) return { ok: false, error: "alert not found" };
    s.priceAlerts.splice(i, 1); saveCrypto();
    return { ok: true, result: { id: params.id, deleted: true } };
  });

  registerLensAction("crypto", "cabinet-approval-record", (ctx, _a, params = {}) => {
    const secret = cabSecretRefusal(params); if (secret) return { ok: false, error: secret };
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const token = String(params.token || "").trim().toUpperCase();
    const spender = String(params.spender || "").trim();
    const network = String(params.network || "").trim().toLowerCase();
    const allowance = String(params.allowance || "").trim();
    const sourceLabel = String(params.sourceLabel || "").trim();
    if (!token || !spender) return { ok: false, error: "token and spender (who was approved) required" };
    if (!CHAIN_OPTIONS.includes(network)) return { ok: false, error: `network required, one of: ${CHAIN_OPTIONS.join(", ")}` };
    if (!allowance) return { ok: false, error: "allowance as recorded required (e.g. unlimited, or an amount you state)" };
    if (!sourceLabel) return { ok: false, error: "source required — where did you see this approval? Concord does not scan allowances without a provider key" };
    const unlimited = /unlimited|infinite|max/i.test(allowance);
    const approval = {
      id: uidCr("appr"), token: token.slice(0, 16), spender: spender.slice(0, 120), network,
      allowance: allowance.slice(0, 60), sourceLabel: sourceLabel.slice(0, 160),
      status: "recorded", recordedAt: isoCr(), revokeRecord: null, verifiedOnChain: false,
      riskWords: unlimited
        ? `Unlimited allowance recorded: ${spender} could move any amount of your ${token} on ${network} until you revoke it in your wallet. Concord cannot revoke it or guarantee any spender is safe.`
        : `Allowance of ${allowance} ${token} to ${spender} on ${network}, as you recorded it. Concord has not verified this on-chain and cannot guarantee any spender is safe.`,
    };
    listCr(s.cabinetApprovals, userId).push(approval);
    cabEvent(s, userId, "Approvals", `Approval recorded: ${token} → ${spender} (${allowance}) on ${network}`, sourceLabel);
    saveCrypto();
    return { ok: true, result: { approval, note: "Recorded from your source — not scanned or verified on-chain by Concord." } };
  });

  registerLensAction("crypto", "cabinet-approval-revoke-record", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const ap = listCr(s.cabinetApprovals, userId).find(a => a.id === String(params.id || ""));
    if (!ap) return { ok: false, error: "approval record not found" };
    const txHash = String(params.txHash || "").trim();
    const source = String(params.source || "").trim();
    const recordedAt = String(params.recordedAt || "").trim();
    if (!txHash || !source || !recordedAt || Number.isNaN(Date.parse(recordedAt))) {
      return { ok: false, error: "revoking takes you to your wallet to confirm — record it here only afterwards, with the transaction hash, where you saw it, and when. Nothing is spent or revoked by Concord." };
    }
    ap.status = "revoke-recorded";
    ap.revokeRecord = { txHash: txHash.slice(0, 120), source: source.slice(0, 160), recordedAt: new Date(recordedAt).toISOString() };
    ap.verifiedOnChain = false;
    cabEvent(s, userId, "Approvals", `Revoke recorded for ${ap.token} → ${ap.spender} (tx ${txHash.slice(0, 14)}…)`, source);
    saveCrypto();
    return { ok: true, result: { approval: ap, note: "Revoke recorded from your source — Concord did not submit or verify the transaction on-chain." } };
  });

  registerLensAction("crypto", "cabinet-approval-delete", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const arr = listCr(s.cabinetApprovals, userId);
    const i = arr.findIndex(a => a.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "approval record not found" };
    arr.splice(i, 1); saveCrypto();
    return { ok: true, result: { id: params.id, deleted: true, note: "Record deleted only — any on-chain allowance is unchanged." } };
  });

  registerLensAction("crypto", "cabinet-finance-handoff", (ctx, _a, _p = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const STATE = globalThis._concordSTATE;
    const userId = aidCr(ctx);
    const agg = cabAggregate(s, userId);
    if (!agg.holdings.length) return { ok: false, error: "no recorded holdings to hand off — record a holding first" };
    if (!STATE.financeLens) STATE.financeLens = { envelopes: new Map(), snapshots: new Map(), subscriptions: new Map(), monthlyIncome: new Map(), holdings: new Map() };
    const fin = STATE.financeLens;
    if (!fin.accounts) fin.accounts = new Map();
    if (!fin.accounts.has(userId)) fin.accounts.set(userId, []);
    const accounts = fin.accounts.get(userId);
    const latest = cabLatestPrices(s, userId);
    const priceBasis = agg.holdings.filter(h => h.valueUsd != null)
      .map(h => `${h.ticker} $${h.priceUsd.toLocaleString()} (${h.priceSource}, ${h.priceObservedAt})`).join("; ");
    const snapshot = {
      holdings: agg.holdings.map(h => ({ ticker: h.ticker, qty: h.qty, valueUsd: h.valueUsd })),
      valuedTotalUsd: agg.valuedTotalUsd, unvaluedSymbols: agg.unvaluedSymbols,
    };
    const version = crypto.createHash("sha256").update(JSON.stringify(snapshot)).digest("hex").slice(0, 16);
    const sourceLink = { product: "crypto", id: "cabinet-snapshot", version };
    const existing = accounts.find(a => a.sourceLink && a.sourceLink.product === "crypto" && a.sourceLink.id === "cabinet-snapshot");
    const fields = {
      institution: "Concord Crypto Cabinet", name: "Crypto holdings (recorded)", kind: "crypto",
      balance: agg.valuedTotalUsd ?? 0, currency: "USD", status: "manual",
      sourceLink, unvaluedSymbols: agg.unvaluedSymbols,
      valuationBasis: agg.valuedTotalUsd != null
        ? `Valued holdings only: ${priceBasis}.${agg.unvaluedSymbols.length ? ` Unvalued, excluded: ${agg.unvaluedSymbols.join(", ")}.` : ""}`
        : "Unvalued — no sourced price yet; balance recorded as 0 in Finance until a sourced price exists, holdings listed in Crypto.",
      asOf: isoCr(), provenance: "Handed off from Crypto Coin Cabinet recorded holdings; sender keeps the original records.",
    };
    if (existing && existing.sourceLink.version === version) {
      return { ok: true, result: { account: existing, deduped: true, note: "Same snapshot already in Finance — no duplicate, no double-count." } };
    }
    if (existing) {
      Object.assign(existing, fields, { updatedAt: isoCr() });
      cabEvent(s, userId, "Recorded", `Finance record updated from cabinet snapshot ($${fields.balance.toLocaleString()} valued)`, "Crypto → Finance handoff");
      saveCrypto();
      return { ok: true, result: { account: existing, deduped: false, updated: true, note: "Existing Finance crypto record updated in place — still one record, no double-count." } };
    }
    const account = { id: uidCr("acct"), mask: null, linkedAt: isoCr(), ...fields };
    accounts.push(account);
    cabEvent(s, userId, "Recorded", `Holdings snapshot handed to Finance ($${fields.balance.toLocaleString()} valued${agg.unvaluedSymbols.length ? `, unvalued: ${agg.unvaluedSymbols.join(", ")}` : ""})`, "Crypto → Finance handoff");
    saveCrypto();
    return { ok: true, result: { account, deduped: false, note: "Finance now carries one recorded crypto asset from this cabinet. Re-sending updates it; it never duplicates." } };
  });

  registerLensAction("crypto", "cabinet-export", (ctx, _a, params = {}) => {
    const s = cabState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCr(ctx);
    const format = params.format === "csv" ? "csv" : "json";
    const full = params.includeFullAddresses === true;
    const agg = cabAggregate(s, userId);
    const wallets = listCr(s.cabinetWallets, userId).map(w => cabWalletView(w, full));
    const provenance = `Exported ${isoCr()} from Crypto Coin Cabinet records. Prices carry source+timestamp; unvalued holdings have no fiat value. Wallet addresses ${full ? "included in full at your request" : "masked"}. No keys or secrets exist in this cabinet to export.`;
    if (format === "csv") {
      const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const lines = [
        `# ${provenance}`,
        "ticker,symbol,network(s),quantity,value_usd,share_pct,price_usd,price_source,price_observed_at,status,provenance",
        ...agg.holdings.map(h => [h.ticker, h.symbol, h.chains.join("+"), h.qty, h.valueUsd ?? "", h.sharePct ?? "", h.priceUsd ?? "", h.priceSource || "", h.priceObservedAt || "", h.statusWords, h.sources.join("; ")].map(esc).join(",")),
        "",
        "wallet,network,address,sync_status,provenance",
        ...wallets.map(w => [w.name, w.network, w.addressDisplay, w.syncStatus, w.note].map(esc).join(",")),
      ];
      return { ok: true, result: { format, filename: "coin-cabinet.csv", content: lines.join("\n"), provenance } };
    }
    const payload = {
      exportedAt: isoCr(), provenance, honesty: CAB_HONESTY,
      valuedTotalUsd: agg.valuedTotalUsd, unvaluedSymbols: agg.unvaluedSymbols,
      allocation: agg.allocation, holdings: agg.holdings, wallets,
      alerts: s.priceAlerts.filter(a => a.userId === userId).map(a => ({ ticker: a.ticker, direction: a.direction, thresholdUsd: a.threshold, triggeredAt: a.triggeredAt, basis: a.basis })),
      approvals: listCr(s.cabinetApprovals, userId),
      priceObservations: listCr(s.priceObservations, userId),
    };
    return { ok: true, result: { format, filename: "coin-cabinet.json", content: JSON.stringify(payload, null, 2), provenance } };
  });

  // ─────────────────────────────────────────────────────────────────
  //  Partially-homomorphic encrypted aggregation (Paillier)
  // ─────────────────────────────────────────────────────────────────
  // A real Paillier keypair + session substrate for computing an encrypted
  // sum/mean over multiple contributors' values without ever decrypting an
  // individual contribution — only the session owner (whoever generated
  // the keypair) can reveal the final aggregate, and that reveal is a
  // single decrypt call over the combined ciphertext, not over any one
  // person's number. See server/lib/crypto/paillier.js and
  // server/lib/crypto/encrypted-aggregate.js for the cryptography itself;
  // this section is just session bookkeeping + JSON-string (BigInt-free)
  // wire shapes on top of it.
  //
  // Honest scope notes (see also the module docstrings):
  //   - Only ADDITIVE aggregation is supported (sum / mean). There is no
  //     "product" or "variance over ciphertexts" mode — Paillier can't do
  //     that; see paillierMultiplyCiphertexts below for the explicit
  //     refusal path.
  //   - `paillierAggregate` requires the caller to supply `sensitivity`
  //     whenever they ask for DP noise (`params.epsilon`). This module
  //     deliberately does NOT invent a sensitivity heuristic from the
  //     contributions themselves — doing so would require decrypting
  //     individual contributions to bound their range, which defeats the
  //     entire point of this substrate. The caller (who defined what a
  //     "contribution" means, e.g. "a bounded rating 0-5") is the only
  //     party who can honestly state the global sensitivity.
  //   - Values are integers only (Paillier's plaintext space is Z_n). A
  //     caller aggregating fractional data should scale by a fixed factor
  //     before contributing and un-scale after reveal — this module does
  //     not silently round/truncate on their behalf.

  const PAILLIER_MACRO_DEFAULT_BITS = 1024; // responsive at macro/HTTP-request scale; see keygen doc below for the 2048 tradeoff
  const PAILLIER_MACRO_MIN_BITS = 512;
  const PAILLIER_MACRO_MAX_BITS = 3072;
  const PAILLIER_MAX_CONTRIBUTIONS_PER_SESSION = 5000;
  const PAILLIER_MAX_SESSIONS_PER_OWNER = 200;

  function crUid(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }

  function getPaillierState() {
    const STATE = globalThis._concordSTATE || (globalThis._concordSTATE = {});
    if (!STATE.cryptoLens) STATE.cryptoLens = {};
    if (!(STATE.cryptoLens.paillierSessions instanceof Map)) STATE.cryptoLens.paillierSessions = new Map();
    return STATE.cryptoLens.paillierSessions;
  }
  function savePaillierState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function paillierId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
  }

  /**
   * paillierKeygen
   * Generates a real Paillier keypair and opens an aggregation session.
   * The secret key NEVER leaves the server in this macro's result — it is
   * held in server-side session state and only ever used internally by
   * `paillierAggregate`, gated to the session owner. Ciphertexts (public
   * key + every contribution) are not secret in the same sense — Paillier's
   * semantic security means an observed ciphertext leaks nothing about its
   * plaintext even without hiding it.
   * params.bits — key size (default 1024 at macro scale for responsiveness
   *   under a synchronous request; pass bits:2048 for a production-grade
   *   key at the cost of a slower keygen call — pure-BigInt Miller-Rabin
   *   prime search in JS is meaningfully slower at 2048 than 1024).
   */
  registerLensAction("crypto", "paillierKeygen", (ctx, _artifact, params) => {
    try {
      const sessions = getPaillierState();
      const ownerId = crUid(ctx);
      const ownerSessionCount = [...sessions.values()].filter((s) => s.ownerId === ownerId).length;
      if (ownerSessionCount >= PAILLIER_MAX_SESSIONS_PER_OWNER) {
        return { ok: false, error: "too_many_sessions", limit: PAILLIER_MAX_SESSIONS_PER_OWNER };
      }
      let bits = Number(params?.bits) || PAILLIER_MACRO_DEFAULT_BITS;
      bits = Math.min(PAILLIER_MACRO_MAX_BITS, Math.max(PAILLIER_MACRO_MIN_BITS, bits));
      const { publicKey, secretKey } = paillierGenerateKeypair({ bits });
      const sessionId = paillierId("phe");
      const session = {
        sessionId,
        ownerId,
        label: params?.label ? String(params.label).slice(0, 120) : null,
        publicKey: publicKeyToJSON(publicKey),
        secretKey: secretKeyToJSON(secretKey), // server-side only; never returned by any macro result
        contributions: [], // [{ id, ciphertext: string, contributorId, createdAt }]
        createdAt: Date.now(),
      };
      sessions.set(sessionId, session);
      savePaillierState();
      return {
        ok: true,
        result: {
          sessionId,
          publicKey: session.publicKey,
          bits,
          ownerId,
          note: "The secret key stays server-side. Anyone with sessionId + publicKey can contribute an encrypted value; only the owner can call paillierAggregate to reveal the combined total.",
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  /**
   * paillierContribute
   * Encrypts params.value under the session's public key and adds it to
   * the session's contribution list. The plaintext value is never stored —
   * only the ciphertext. Integer values only (Paillier's plaintext space
   * is Z_n); see the module notes above re: scaling fractional data.
   * params.sessionId, params.value (integer, may be negative — see
   * paillier.js's documented n-wraparound convention).
   */
  registerLensAction("crypto", "paillierContribute", (ctx, _artifact, params) => {
    try {
      const sessions = getPaillierState();
      const session = sessions.get(String(params?.sessionId || ""));
      if (!session) return { ok: false, error: "session_not_found" };
      if (session.contributions.length >= PAILLIER_MAX_CONTRIBUTIONS_PER_SESSION) {
        return { ok: false, error: "too_many_contributions", limit: PAILLIER_MAX_CONTRIBUTIONS_PER_SESSION };
      }
      const raw = params?.value;
      if (raw === undefined || raw === null || raw === "") {
        return { ok: false, error: "value_required" };
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || !Number.isInteger(num)) {
        return { ok: false, error: "value_must_be_integer", message: "Paillier's plaintext space is integers mod n. Scale fractional data by a fixed factor before contributing." };
      }
      const pk = publicKeyFromJSON(session.publicKey);
      const ciphertext = paillierEncrypt(pk, BigInt(num));
      const contributionId = paillierId("phec");
      session.contributions.push({
        id: contributionId,
        ciphertext: ciphertextToString(ciphertext),
        contributorId: crUid(ctx),
        createdAt: Date.now(),
      });
      savePaillierState();
      return {
        ok: true,
        result: {
          sessionId: session.sessionId,
          contributionId,
          contributorCount: session.contributions.length,
          ciphertext: ciphertextToString(ciphertext),
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  /**
   * paillierAggregate
   * Owner-only. Homomorphically combines every contribution's ciphertext
   * (never decrypting any single one) and decrypts the resulting aggregate
   * exactly once — see server/lib/crypto/encrypted-aggregate.js#aggregate.
   * params.sessionId, params.mode = "sum" | "mean" (default "sum").
   * Optional DP release: params.epsilon + params.sensitivity — when both
   * are supplied, the revealed scalar is passed through the REAL Laplace
   * mechanism in server/domains/anon.js's `differentialPrivacy` macro
   * (via the documented globalThis.__concordLensActions cross-module call
   * path also used by chat-agent.js / hr.js / astronomy.js), so the same
   * mechanism and the same persisted epsilon ledger apply here as
   * everywhere else DP is used in Concord. `sensitivity` is REQUIRED for
   * DP release and is never guessed — see the module-level honest-scope
   * note above for why.
   */
  registerLensAction("crypto", "paillierAggregate", (ctx, _artifact, params) => {
    try {
      const sessions = getPaillierState();
      const session = sessions.get(String(params?.sessionId || ""));
      if (!session) return { ok: false, error: "session_not_found" };
      const callerId = crUid(ctx);
      if (session.ownerId !== callerId) {
        return { ok: false, error: "forbidden", reason: "only the session owner holds the secret key required to reveal the aggregate" };
      }
      if (session.contributions.length === 0) {
        return { ok: false, error: "no_contributions" };
      }
      const mode = params?.mode === "mean" ? "mean" : "sum";
      const pk = publicKeyFromJSON(session.publicKey);
      const sk = secretKeyFromJSON(session.secretKey);
      const ciphertexts = session.contributions.map((c) => ciphertextFromString(c.ciphertext));
      const agg = paillierAggregateCiphertexts({ pk, sk, ciphertexts, mode });
      const rawValue = mode === "mean" ? agg.mean : Number(agg.sum);

      let differentialPrivacy = null;
      const epsilon = Number(params?.epsilon);
      if (Number.isFinite(epsilon) && epsilon > 0) {
        const sensitivity = Number(params?.sensitivity);
        if (!Number.isFinite(sensitivity) || sensitivity <= 0) {
          return {
            ok: false,
            error: "sensitivity_required",
            reason: "DP release requires params.sensitivity (the max amount one contributor's value could change this aggregate) — this substrate never decrypts individual contributions, so it cannot infer sensitivity on your behalf; you must state it.",
          };
        }
        const lensActions = globalThis.__concordLensActions;
        const dpHandler = lensActions instanceof Map ? lensActions.get("anon.differentialPrivacy") : null;
        if (!dpHandler) {
          differentialPrivacy = { applied: false, reason: "anon.differentialPrivacy macro unavailable" };
        } else {
          const dpInput = {
            queries: [{ type: mode === "mean" ? "mean" : "sum", values: [rawValue], sensitivity }],
            purpose: params?.purpose ? String(params.purpose).slice(0, 120) : "paillierAggregate",
          };
          const virtualArtifact = { id: null, domain: "anon", type: "domain_action", data: dpInput, meta: {} };
          const dpParams = { epsilon, purpose: dpInput.purpose };
          const dpResult = dpHandler(ctx, virtualArtifact, dpParams);
          if (dpResult?.ok) {
            const r = dpResult.result?.results?.[0] || null;
            differentialPrivacy = {
              applied: true,
              mechanism: "laplace (server/domains/anon.js differentialPrivacy macro)",
              epsilon,
              sensitivity,
              noisyValue: r?.noisyAnswer ?? null,
              noise: r?.noise ?? null,
              confidenceInterval95: r?.confidenceInterval95 ?? null,
              budgetTracking: dpResult.result?.budgetTracking ?? null,
            };
          } else {
            differentialPrivacy = { applied: false, reason: dpResult?.error || "differentialPrivacy_call_failed" };
          }
        }
      }

      return {
        ok: true,
        result: {
          sessionId: session.sessionId,
          mode,
          contributorCount: session.contributions.length,
          rawValue,
          differentialPrivacy,
          note: "rawValue is the exact decrypted aggregate — Paillier gives confidentiality of individual inputs during computation, not privacy of the released output; use differentialPrivacy (params.epsilon + params.sensitivity) to bound what the release itself can leak.",
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  /**
   * paillierSessionStatus
   * Read-only session metadata (contributor count, public key, timestamps).
   * Never exposes the secret key or any individual contribution's value.
   */
  registerLensAction("crypto", "paillierSessionStatus", (ctx, _artifact, params) => {
    try {
      const sessions = getPaillierState();
      const session = sessions.get(String(params?.sessionId || ""));
      if (!session) return { ok: false, error: "session_not_found" };
      return {
        ok: true,
        result: {
          sessionId: session.sessionId,
          label: session.label,
          ownerId: session.ownerId,
          publicKey: session.publicKey,
          contributorCount: session.contributions.length,
          createdAt: session.createdAt,
          isOwner: session.ownerId === crUid(ctx),
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  /**
   * paillierMultiplyCiphertexts
   * Always refuses — there is no ciphertext x ciphertext operation in
   * Paillier. Exposed as a macro (rather than just a lib function) so the
   * frontend can surface the honest "why can't I do this" explanation
   * directly instead of a lens silently omitting the affordance. See
   * server/lib/crypto/paillier.js#multiplyCiphertexts.
   */
  registerLensAction("crypto", "paillierMultiplyCiphertexts", () => {
    return paillierRefuseMultiplyCiphertexts();
  });
}

// ─── helpers ────────────────────────────────────────────────────────────

// Every CoinGecko read goes through the shared feed-cache (lib/market-feed-sources.js): the same request asked
// by the realtime ticker, feed-manager and other lenses costs one upstream call per TTL. Takes "/path?query"
// (relative to the CoinGecko v3 API); throws `coingecko <reason>` when nothing truthful can be served.
async function safeFetchJson(pathWithQuery) {
  return coingeckoJson(pathWithQuery);
}

// { data, stale, fetchedAt } — for macros that report freshness alongside the value.
async function cgRead(pathWithQuery) {
  const r = await getCoinGecko(pathWithQuery);
  if (!r.ok) {
    const err = new Error(`coingecko ${r.reason}`);
    err.reason = r.reason;
    err.lastOkAt = r.lastOkAt;
    throw err;
  }
  return { data: r.data, stale: r.stale, fetchedAt: r.fetchedAt };
}

// Freshness fields a macro result carries: stale data is labelled, never passed off as live.
const cgFreshness = (...reads) => {
  const rs = reads.filter(Boolean);
  const stale = rs.some((x) => x.stale);
  const fetchedAt = rs.length ? Math.min(...rs.map((x) => x.fetchedAt)) : null;
  return { attribution: COINGECKO_ATTRIBUTION, ...(stale ? { stale: true } : {}), ...(fetchedAt ? { fetchedAt } : {}) };
};

async function fetchAndShape(pathWithQuery) {
  const read = await cgRead(pathWithQuery);
  const data = read.data;
  const tokens = !Array.isArray(data) ? [] : data.map(c => ({
    id: c.id,
    symbol: (c.symbol || "").toUpperCase(),
    name: c.name,
    iconUrl: c.image,
    priceUsd: Number(c.current_price) || 0,
    change24h: Number(c.price_change_percentage_24h) || 0,
    marketCap: Number(c.market_cap) || 0,
    rank: Number(c.market_cap_rank) || null,
  }));
  return { tokens, stale: read.stale, fetchedAt: read.fetchedAt };
}

function round(n, decimals) {
  const m = Math.pow(10, decimals);
  return Math.round(n * m) / m;
}
