// Coin Cabinet honesty pins (Tier 2 #7, money off).
// A holding card appears only from a recorded/synced balance; a typed
// price moves nothing. Fiat value only from a sourced, timestamped
// price observation. No trading/yield/prediction surface. Watch-only
// wallets: seed/private-key input refused, never stored.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCryptoActions from "../domains/crypto.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { _resetMarketFeedForTests } from "../lib/market-feed-sources.js";
__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));
const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`crypto.${name}`);
  assert.ok(fn, `crypto.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerCryptoActions(register); });
beforeEach(() => {
  _resetMarketFeedForTests();
  globalThis._concordSTATE = { dtus: new Map(), cryptoLens: { priceAlerts: [], allowances: new Map(), addressBook: new Map() } };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const nowIso = () => new Date().toISOString();

describe("cabinet holdings + typed price", () => {
  it("typed price alone creates no holding and no value", async () => {
    const p = await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 50000, source: "TEST exchange statement", observedAt: nowIso() });
    assert.equal(p.ok, true, JSON.stringify(p));
    const st = await call("cabinet-state", ctxA);
    assert.equal(st.result.holdings.length, 0);
    assert.equal(st.result.valuedTotalUsd, null);
  });
  it("price record requires source + valid non-future timestamp", async () => {
    assert.equal((await call("cabinet-price-record", ctxA, { symbol: "bitcoin", priceUsd: 1, observedAt: nowIso() })).ok, false);
    assert.equal((await call("cabinet-price-record", ctxA, { symbol: "bitcoin", priceUsd: 1, source: "x", observedAt: "2999-01-01T00:00:00Z" })).ok, false);
    assert.equal((await call("cabinet-price-record", ctxA, { symbol: "bitcoin", priceUsd: -1, source: "x", observedAt: nowIso() })).ok, false);
  });
  it("allocation sums 100 over valued only, unvalued named, stale labelled", async () => {
    await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", ticker: "BTC", chain: "bitcoin", qty: 0.5, sourceLabel: "TEST statement" });
    await call("cabinet-holding-record", ctxA, { symbol: "ethereum", ticker: "ETH", chain: "ethereum", qty: 4, sourceLabel: "TEST statement" });
    await call("cabinet-holding-record", ctxA, { symbol: "obscure-coin", ticker: "OBS", chain: "ethereum", qty: 10, sourceLabel: "TEST statement" });
    const old = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 60000, source: "TEST feed", observedAt: old });
    await call("cabinet-price-record", ctxA, { symbol: "ethereum", ticker: "ETH", priceUsd: 2500, source: "TEST feed", observedAt: nowIso() });
    const st = await call("cabinet-state", ctxA);
    assert.equal(st.result.valuedTotalUsd, 40000);
    assert.deepEqual(st.result.unvaluedSymbols, ["OBS"]);
    const sum = st.result.allocation.reduce((s, a) => s + a.pct, 0);
    assert.ok(Math.abs(sum - 100) < 0.01, `allocation sum ${sum}`);
    assert.deepEqual(st.result.allocation.map(a => a.ticker), ["BTC", "ETH"]);
    const btc = st.result.holdings.find(h => h.ticker === "BTC");
    assert.equal(btc.priceStale, true);
    assert.equal(btc.priceSource, "TEST feed");
    assert.ok(st.result.staleThresholdHours > 0);
    const obs = st.result.holdings.find(h => h.ticker === "OBS");
    assert.equal(obs.valueUsd, null);
    assert.equal(obs.sharePct, null);
  });
  it("holding record invents no cost/price; isolation holds", async () => {
    const r = await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", ticker: "BTC", chain: "bitcoin", qty: 1 });
    assert.equal(r.ok, true);
    assert.equal(r.result.holding.costKnown, false);
    const stB = await call("cabinet-state", ctxB);
    assert.equal(stB.result.holdings.length, 0);
    assert.equal((await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", qty: 0 })).ok, false);
    assert.equal((await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", qty: "abc" })).ok, false);
  });
  it("import dedupes, rejects with reasons, price column not stored as value", async () => {
    const csv = "symbol,ticker,chain,qty,source,price\nbitcoin,BTC,bitcoin,0.25,TEST import,99999\nbitcoin,BTC,bitcoin,0.25,TEST import,99999\n,XXX,ethereum,5,TEST import,1\nethereum,ETH,ethereum,-2,TEST import,1";
    const r = await call("cabinet-import", ctxA, { csv });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.added, 1);
    assert.equal(r.result.deduped, 1);
    assert.equal(r.result.rejected.length, 2);
    assert.ok(r.result.rejected.every(x => x.reason));
    const st = await call("cabinet-state", ctxA);
    assert.equal(st.result.holdings[0].valueUsd, null, "imported price must not value the holding");
    const again = await call("cabinet-import", ctxA, { csv });
    assert.equal(again.result.added, 0);
  });
  it("chart series only recorded observations, change computed from series", async () => {
    const t1 = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
    const t2 = new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString();
    await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 50000, source: "TEST feed", observedAt: t1 });
    await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 55000, source: "TEST feed", observedAt: t2 });
    const st = await call("cabinet-state", ctxA);
    const s = st.result.series.find(x => x.symbol === "bitcoin");
    assert.equal(s.points.length, 2);
    assert.equal(s.changePct, 10);
    assert.equal(s.source, "TEST feed");
  });
  it("price refresh offline is honest unavailable, invents nothing", async () => {
    await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", ticker: "BTC", chain: "bitcoin", qty: 1 });
    const r = await call("cabinet-price-refresh", ctxA, { symbols: ["bitcoin"] });
    assert.equal(r.ok, true);
    assert.equal(r.result.updated.length, 0);
    assert.ok(r.result.unavailable.length >= 1);
    const st = await call("cabinet-state", ctxA);
    assert.equal(st.result.holdings[0].valueUsd, null);
  });
});

describe("cabinet wallets watch-only", () => {
  const addr = "0x52908400098527886E0F7030069857D2E4169EE7";
  it("validates address shape per network, refuses seed/private key fields", async () => {
    assert.equal((await call("cabinet-wallet-record", ctxA, { name: "TEST watch", network: "ethereum", address: "not-an-address" })).ok, false);
    assert.equal((await call("cabinet-wallet-record", ctxA, { name: "TEST watch", network: "ethereum", address: addr, privateKey: "0xabc" })).ok, false);
    assert.equal((await call("cabinet-wallet-record", ctxA, { name: "TEST watch", network: "ethereum", address: addr, seedPhrase: "words" })).ok, false);
    const ok = await call("cabinet-wallet-record", ctxA, { name: "TEST watch", network: "ethereum", address: addr });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.result.wallet.watchOnly, true);
    assert.equal(ok.result.wallet.syncStatus, "recorded");
    assert.ok(!JSON.stringify(ok.result).includes("privateKey"));
  });
  it("masked by default in state/export, full only on explicit unmask record", async () => {
    await call("cabinet-wallet-record", ctxA, { name: "TEST watch", network: "ethereum", address: addr });
    const st = await call("cabinet-state", ctxA);
    assert.ok(!JSON.stringify(st.result.wallets).includes(addr), "full address must not ship masked");
    assert.match(st.result.wallets[0].addressDisplay, /…/);
    const ex = await call("cabinet-export", ctxA, { format: "json" });
    assert.ok(!ex.result.content.includes(addr));
    const exFull = await call("cabinet-export", ctxA, { format: "json", includeFullAddresses: true });
    assert.ok(exFull.result.content.includes(addr));
  });
});

describe("cabinet alerts + approvals", () => {
  it("alert evaluates only against sourced observation, trigger recorded with basis", async () => {
    const a = await call("cabinet-alert-create", ctxA, { symbol: "bitcoin", ticker: "BTC", direction: "above", thresholdUsd: 55000 });
    assert.equal(a.ok, true, JSON.stringify(a));
    let ev = await call("cabinet-alert-evaluate", ctxA);
    assert.equal(ev.result.triggered.length, 0);
    assert.ok(ev.result.unevaluated.length >= 1, "no price = unevaluated, not silently ok");
    await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 56000, source: "TEST feed", observedAt: nowIso() });
    ev = await call("cabinet-alert-evaluate", ctxA);
    assert.equal(ev.result.triggered.length, 1);
    assert.equal(ev.result.triggered[0].basis.source, "TEST feed");
    assert.equal(ev.result.triggered[0].delivered, false, "in-app state only, no delivery claim");
    const st = await call("cabinet-state", ctxA);
    assert.equal(st.result.alerts[0].status, "triggered");
  });
  it("approval risk words, revoke only recorded with tx hash/source/date", async () => {
    const ap = await call("cabinet-approval-record", ctxA, { token: "USDC", spender: "TEST spender", network: "ethereum", allowance: "unlimited", sourceLabel: "TEST wallet screenshot record" });
    assert.equal(ap.ok, true, JSON.stringify(ap));
    assert.match(ap.result.approval.riskWords, /unlimited/i);
    assert.equal(ap.result.approval.status, "recorded");
    assert.equal((await call("cabinet-approval-revoke-record", ctxA, { id: ap.result.approval.id })).ok, false);
    const rv = await call("cabinet-approval-revoke-record", ctxA, { id: ap.result.approval.id, txHash: "0x" + "a".repeat(64), source: "TEST explorer record", recordedAt: nowIso() });
    assert.equal(rv.ok, true, JSON.stringify(rv));
    assert.equal(rv.result.approval.status, "revoke-recorded");
    assert.equal(rv.result.approval.verifiedOnChain, false);
  });
});

describe("cabinet finance handoff + export", () => {
  it("handoff idempotent, provenance + unvalued named, updates same Finance record", async () => {
    await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", ticker: "BTC", chain: "bitcoin", qty: 0.5, sourceLabel: "TEST statement" });
    await call("cabinet-holding-record", ctxA, { symbol: "obscure-coin", ticker: "OBS", chain: "ethereum", qty: 3, sourceLabel: "TEST statement" });
    await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 60000, source: "TEST feed", observedAt: nowIso() });
    const h1 = await call("cabinet-finance-handoff", ctxA);
    assert.equal(h1.ok, true, JSON.stringify(h1));
    assert.equal(h1.result.account.balance, 30000);
    assert.deepEqual(h1.result.account.unvaluedSymbols, ["OBS"]);
    assert.equal(h1.result.account.sourceLink.product, "crypto");
    const h2 = await call("cabinet-finance-handoff", ctxA);
    assert.equal(h2.result.deduped, true);
    assert.equal(h2.result.account.id, h1.result.account.id);
    const fin = globalThis._concordSTATE.financeLens.accounts.get("user_a");
    assert.equal(fin.length, 1, "no double-count duplicate Finance record");
    // price moves -> same record updated, still one
    await call("cabinet-price-record", ctxA, { symbol: "bitcoin", ticker: "BTC", priceUsd: 70000, source: "TEST feed", observedAt: new Date(Date.now() + 1000).toISOString() });
    const h3 = await call("cabinet-finance-handoff", ctxA);
    assert.equal(h3.result.account.balance, 35000);
    assert.equal(globalThis._concordSTATE.financeLens.accounts.get("user_a").length, 1);
  });
  it("export JSON/CSV carries provenance, no secrets, activity grouped", async () => {
    await call("cabinet-holding-record", ctxA, { symbol: "bitcoin", ticker: "BTC", chain: "bitcoin", qty: 0.5, sourceLabel: "TEST statement" });
    const ex = await call("cabinet-export", ctxA, { format: "csv" });
    assert.equal(ex.ok, true);
    assert.match(ex.result.content, /BTC/);
    assert.match(ex.result.content, /provenance|source/i);
    assert.ok(!/private|seed/i.test(ex.result.content));
    const st = await call("cabinet-state", ctxA);
    assert.ok(st.result.activity.some(a => a.group === "Recorded"));
    assert.equal(st.result.moneyOff, true);
    assert.match(st.result.honesty, /Trading is not open yet/);
  });
});
