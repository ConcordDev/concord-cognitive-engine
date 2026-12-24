// The Coin Cabinet: what counts as a holding, a worth and a gain; what a wallet read may change;
// when an alert rings; and what is never kept.
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import registerCryptoActions from "../domains/crypto.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { _resetMarketFeedForTests, setMarketTransportForTests } from "../lib/market-feed-sources.js";
import { APPS, EVM, addressProblem, checksummed, whole } from "../lib/coin-networks.js";
import { _resetCoinPricesForTests } from "../lib/coin-prices.js";
import { sweepCoinAlerts, secretIn } from "../lib/coin-cabinet.js";

const ACTIONS = new Map(), A = { actor: { userId: "ada" } }, B = { actor: { userId: "ben" } };
const run = async (name, params = {}, ctx = A) => ACTIONS.get(name)(ctx, { data: {} }, params);
const ok = async (name, params, ctx) => { const r = await run(name, params, ctx); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const no = async (name, params, ctx) => { const r = await run(name, params, ctx); assert.equal(r.ok, false, `${name} should be refused`); return r.error; };
const state = (ctx) => ok("cabinet-state", {}, ctx);
const ADDR = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

let prices, chain, history, asked, busy;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } });
const market = async (url) => {
  const u = new URL(String(url)); asked.push(u.pathname + (u.searchParams.has("ids") ? "?ids" : "")); if (busy) return json({}, 503);
  if (u.pathname.endsWith("/coins/markets")) return json((u.searchParams.get("ids")?.split(",") || ["bitcoin", "ethereum", "usd-coin"]).filter((id) => prices[id]).map((id) => ({ id, symbol: id.slice(0, 3), name: id, current_price: prices[id], price_change_percentage_24h: 25 })));
  if (u.pathname.endsWith("/coins/list")) return json([{ id: "mill-token", symbol: "mill", name: "Mill Token" }, { id: "fake-bitcoin", symbol: "btc", name: "Bitcoin" }]);
  if (u.pathname.includes("/market_chart")) return json({ prices: history });
  return json({}, 404);
};
const network = async (url, init) => {
  if (!chain) throw new Error("offline");
  if (String(url).includes("mempool.space")) return json({ chain_stats: { funded_txo_sum: 150000000, spent_txo_sum: 25000000 } });
  return json(JSON.parse(init.body).map((q) => ({ id: q.id, ...chain(q) })));
};
before(() => { registerCryptoActions((_d, n, fn) => ACTIONS.set(n, fn)); });
const again = () => { _resetMarketFeedForTests(); _resetCoinPricesForTests(); setMarketTransportForTests(market); };
beforeEach(() => {
  again(); asked = []; busy = false; prices = { bitcoin: 50000, ethereum: 2000, "usd-coin": 1 }; chain = null; history = [];
  __setPublicFetchTestTransport((u, i) => (String(u).includes("coingecko") ? market(u) : network(u, i)));
  globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {};
});
after(() => { setMarketTransportForTests(null); __setPublicFetchTestTransport(null); });

describe("holdings", () => {
  it("knows a coin by its ticker, prices it, and works out the gain from what was paid", async () => {
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 2, paid: 60000, date: "2024-01-05" });
    const s = await state(), [btc] = s.coins;
    assert.deepEqual([btc.id, btc.qty, btc.worth, btc.paid, btc.gain, btc.gainPct, btc.share, btc.price.source], ["bitcoin", 2, 100000, 60000, 40000, 66.67, 100, "CoinGecko"]);
    assert.equal(s.totals.day, 20000); // up 25% to 100,000 means it was 80,000
    assert.deepEqual((await state(B)).coins, []);
  });
  it("leaves out what it does not know instead of calling it zero", async () => {
    await ok("cabinet-holding-record", { symbol: "ETH", qty: 1 });
    await ok("cabinet-holding-record", { symbol: "mill", qty: 10, paid: 5 });
    const s = await state(), mill = s.coins.find((c) => c.ticker === "MILL"), eth = s.coins.find((c) => c.ticker === "ETH");
    assert.deepEqual([mill.worth, mill.gain, mill.share, eth.gain], [null, null, null, null]);
    assert.deepEqual([s.totals.worth, s.totals.gain, s.totals.unpriced], [2000, null, ["MILL"]]);
  });
  it("adds nothing without an amount, and refuses a day that has not come", async () => {
    assert.match(await no("cabinet-holding-record", { symbol: "bitcoin", qty: 0 }), /how much/);
    assert.match(await no("cabinet-holding-record", { symbol: "bitcoin", qty: 1, date: "2999-01-01" }), /not happened/);
    assert.match(await no("cabinet-holding-record", { symbol: "bitcoin", qty: 1, paid: "lots" }), /number of dollars/);
    assert.equal((await run("cabinet-holding-record", { symbol: "bitcoin", qty: 1 }, {})).ok, false);
    assert.equal((await state()).coins.length, 0);
  });
  it("takes the oldest coins first, keeps their cost, and puts them back on undo", async () => {
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 1, paid: 10000, date: "2023-01-01" });
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 1, paid: 30000, date: "2024-01-01" });
    assert.match(await no("cabinet-out-record", { symbol: "bitcoin", qty: 1.5, date: "2023-06-01" }), /You had 1 BTC/);
    const { out } = await ok("cabinet-out-record", { symbol: "bitcoin", qty: 1.5, got: 60000, date: "2024-06-01", why: "sold" });
    assert.deepEqual([out.paid, out.gain, out.parts.map((p) => [p.qty, p.paid, p.got])], [25000, 35000, [[1, 10000, 40000], [0.5, 15000, 20000]]]);
    assert.equal((await state()).coins[0].paid, 15000);
    assert.equal((await ok("cabinet-out-record", { symbol: "bitcoin", qty: 0.1, got: 999, why: "gave" })).out.gain, null);
    const lot = (await state()).coins[0].lots[0];
    assert.match(await no("cabinet-holding-delete", { id: lot.id }), /Undo that first/);
    for (const o of (await state()).out) await ok("cabinet-out-delete", { id: o.id });
    assert.deepEqual([(await state()).coins[0].qty, (await state()).coins[0].paid], [2, 40000]);
  });
  it("changes the cost of what is left without rewriting what already left", async () => {
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 2, paid: 20000, date: "2023-01-01" });
    await ok("cabinet-out-record", { symbol: "bitcoin", qty: 1, got: 50000 });
    const { id } = (await state()).coins[0].lots[0];
    await ok("cabinet-holding-update", { id, qty: 0.5, paid: 9000, note: "Cold storage" });
    const s = await state(); assert.deepEqual([s.coins[0].qty, s.coins[0].paid, s.coins[0].lots[0].note, s.out[0].paid], [0.5, 9000, "Cold storage", 10000]);
  });
  it("reads a spreadsheet once and says which rows it left out", async () => {
    const rows = [{ coin: "BTC", qty: "0.25", paid: "5000", date: "2024-02-01" }, { coin: "Ethereum", qty: "3" }, { coin: "nope", qty: "1" }, { coin: "eth", qty: "none" }];
    const r = await ok("cabinet-import", { file: "coins.csv", rows });
    assert.deepEqual([r.added, r.repeated, r.rejected.map((x) => x.row)], [2, 0, [4, 5]]);
    assert.equal((await ok("cabinet-import", { file: "coins.csv", rows })).repeated, 2);
  });
  it("uses a price the person wrote down only with a source and a real time", async () => {
    await ok("cabinet-holding-record", { symbol: "mill", qty: 10 });
    assert.match(await no("cabinet-price-record", { symbol: "mill-token", priceUsd: 2 }), /where you saw/);
    assert.match(await no("cabinet-price-record", { symbol: "mill-token", priceUsd: 2, source: "x", observedAt: "2999-01-01" }), /not happened/);
    await ok("cabinet-price-record", { symbol: "mill-token", priceUsd: 2, source: "The mill's own site", observedAt: "2024-01-01" });
    const [c] = (await state()).coins; assert.deepEqual([c.worth, c.price.source, c.price.old], [20, "The mill's own site", true]);
  });
});

describe("one price board for everyone", () => {
  it("serves many people, searches and alerts from a single read", async () => {
    for (let i = 0; i < 12; i++) { const who = { actor: { userId: `p${i}` } }; await ok("cabinet-holding-record", { symbol: "BTC", qty: 1 }, who); await ok("cabinet-refresh", {}, who); await ok("cabinet-coin-search", { query: "bitc" }, who); }
    await ok("cabinet-alert-create", { symbol: "bitcoin", direction: "above", threshold: 60000 }); await sweepCoinAlerts();
    assert.deepEqual(asked, ["/api/v3/coins/markets"]);
  });
  it("puts the real coin before a copycat, and finds small ones in the full list", async () => {
    prices["mill-token"] = 3; const first = (await ok("cabinet-coin-search", { query: "bitcoin" })).coins; assert.deepEqual(first.map((c) => c.id), ["bitcoin"]);
    assert.equal((await ok("cabinet-coin-search", { query: "mill" })).coins[0].id, "mill-token");
    await ok("cabinet-holding-record", { symbol: "mill", qty: 2 }); assert.equal((await state()).coins[0].worth, 6);
    assert.deepEqual((await ok("cabinet-coin-search", { query: "" })).coins, []);
  });
  it("says a chart is on its way when the price service needs a moment", async () => {
    history = [[Date.now() - 1000, 5]]; const ids = ["a1", "b2", "c3", "d4", "e5", "f6"]; const got = [];
    for (const symbol of ids) got.push(await ok("cabinet-history", { symbol, days: 90 }));
    assert.ok(got[0].points.length); assert.deepEqual([got[5].points.length, got[5].waiting], [0, ["F6"]]);
  });
  it("keeps the last prices when the service cannot be reached", async () => {
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 1 }); again(); busy = true;
    assert.deepEqual((await ok("cabinet-refresh")).missing, []); assert.equal((await state()).coins[0].worth, 50000);
  });
});

describe("wallets", () => {
  it("every built-in contract address passes its own checksum", () => {
    const all = [...Object.values(EVM).flatMap((n) => n.coins), ...APPS].map((x) => x.address);
    assert.ok(all.length > 35); for (const a of all) assert.equal(checksummed(a), a);
  });
  it("catches a mistyped address, and takes the newer Bitcoin ones", () => {
    assert.equal(addressProblem(ADDR, "ethereum"), null); assert.equal(addressProblem(ADDR.toLowerCase(), "base"), null);
    assert.match(addressProblem(ADDR.replace("d8dA", "d8dB"), "ethereum"), /wrong/);
    assert.equal(addressProblem("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr", "bitcoin"), null);
    assert.match(addressProblem(ADDR, "bitcoin"), /starts with 1, 3 or bc1/);
  });
  it("turns the smallest unit into coins exactly", () => { assert.equal(whole("1234567890123456789", 18), 1.2345678901234567); assert.equal(whole(5n, 8), 5e-8); assert.equal(whole("0x0", 6), 0); });
  it("reads coins from the network, replaces them on the next read, and keeps the cost", async () => {
    const { wallet } = await ok("cabinet-wallet-record", { name: "Ledger", network: "ethereum", address: ADDR });
    assert.ok(!wallet.address.includes(ADDR.slice(8, 20)));
    let usdc = 5_000_000n, bad = false;
    chain = (q) => (q.method === "eth_getBalance" ? { result: "0x1bc16d674ec80000" } : q.params[0].to.startsWith("0xA0b8") ? (bad ? { error: { code: 1 } } : { result: `0x${usdc.toString(16)}` }) : { result: "0x0" });
    await ok("cabinet-wallet-sync", { id: wallet.id });
    let s = await state(); assert.deepEqual(s.coins.map((c) => [c.ticker, c.qty]), [["ETH", 2], ["USDC", 5]]);
    const eth = s.coins[0].lots[0]; await ok("cabinet-holding-update", { id: eth.id, paid: 3000 });
    assert.match(await no("cabinet-holding-update", { id: eth.id, qty: 9 }), /network/); assert.match(await no("cabinet-holding-delete", { id: eth.id }), /Remove the wallet/);
    assert.match(await no("cabinet-out-record", { symbol: "ethereum", qty: 1 }), /by itself/);
    bad = true; await ok("cabinet-wallet-sync", { id: wallet.id });
    s = await state(); assert.deepEqual([s.coins[0].paid, s.coins[0].gain, s.coins[1].qty, s.wallets[0].missed], [3000, 1000, 5, ["USDC"]]);
    chain = null; assert.match(await no("cabinet-wallet-sync", { id: wallet.id }), /could not be read/);
    s = await state(); assert.equal(s.coins[0].qty, 2); assert.match(s.wallets[0].trouble, /could not be read/);
    await ok("cabinet-wallet-delete", { id: wallet.id }); assert.deepEqual((await state()).coins, []);
  });
  it("reads Bitcoin, and says when it cannot read a network", async () => {
    chain = () => ({}); const w = await ok("cabinet-wallet-record", { network: "bitcoin", address: "1BoatSLRHtKNngkdXEeobR76b53LETtpyT" });
    await ok("cabinet-wallet-sync", { id: w.wallet.id }); assert.equal((await state()).coins[0].qty, 1.25);
    const sui = await ok("cabinet-wallet-record", { network: "sui", address: `0x${"a1".repeat(32)}` }); assert.match(await no("cabinet-wallet-sync", { id: sui.wallet.id }), /cannot read Sui/);
    assert.match(await no("cabinet-wallet-record", { network: "bitcoin", address: "1BoatSLRHtKNngkdXEeobR76b53LETtpyT" }), /already here/);
    assert.match(await no("cabinet-wallet-delete", { id: w.wallet.id }, B), /not in your cabinet/);
  });
  it("never keeps a recovery phrase or private key, wherever it is typed", async () => {
    const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow";
    for (const p of [{ name: phrase, network: "ethereum", address: ADDR }, { name: "x", network: "ethereum", address: "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318" }, { name: "x", network: "bitcoin", address: "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ" }, { privateKey: "x" }]) assert.match(await no("cabinet-wallet-record", p), /Nothing was kept/);
    assert.ok(!JSON.stringify([...globalThis._concordSTATE.cryptoLens?.cabinetWallets || []]).includes("legal")); assert.equal(secretIn({ note: "twelve ordinary words do not trip this" }), null);
  });
  it("finds apps that can move coins, and sees when one is gone", async () => {
    await ok("cabinet-wallet-record", { name: "Ledger", network: "ethereum", address: ADDR });
    let on = true; const permit = APPS[0].address.slice(2).toLowerCase();
    chain = (q) => ({ result: on && q.params[0].to.startsWith("0xA0b8") && q.params[0].data.endsWith(permit) ? `0x${"f".repeat(64)}` : "0x0" });
    assert.equal((await ok("cabinet-approvals-check")).found, 1);
    let s = await state(); assert.deepEqual(s.approvals.map((a) => [a.token, a.app, a.unlimited, a.read]), [["USDC", "Uniswap (Permit2)", true, true]]); assert.equal(s.next.room, "approvals"); assert.equal(s.checks[0].coins, 11);
    on = false; assert.equal((await ok("cabinet-approvals-check")).gone, 1);
    s = await state(); assert.equal(s.approvals[0].gone.seen, true); assert.notEqual(s.next?.room, "approvals");
    chain = null; assert.match(await no("cabinet-approvals-check"), /could not be read/);
    const own = await ok("cabinet-approval-record", { token: "dai", app: "An old game", network: "polygon" }); await ok("cabinet-approval-revoke-record", { id: own.approval.id });
    assert.equal((await state()).approvals.find((a) => a.token === "DAI").gone.seen, false);
  });
});

describe("alerts", () => {
  it("rings once, by itself, when the price is reached", async () => {
    assert.match(await no("cabinet-alert-create", { symbol: "bitcoin", direction: "above", threshold: 40000 }), /already above/);
    await ok("cabinet-alert-create", { symbol: "bitcoin", direction: "above", threshold: 60000 });
    assert.equal(await sweepCoinAlerts(), 0);
    prices.bitcoin = 61000; again();
    assert.equal(await sweepCoinAlerts(), 1); assert.equal(await sweepCoinAlerts(), 0);
    const s = await state(); assert.equal(s.alerts[0].rang.price, 61000); assert.match(s.activity[0].text, /above \$60,000\. It is \$61,000 now/);
    assert.match(JSON.stringify([...globalThis._concordSTATE._social.notifications.values()].flat()), /BIT is above/);
    assert.match(await no("cabinet-alert-delete", { id: s.alerts[0].id }, B), /not in your cabinet/); await ok("cabinet-alert-delete", { id: s.alerts[0].id });
  });
});

describe("over time, and to Finance", () => {
  it("counts a coin only from the day it came", async () => {
    const day = 86_400_000, now = Date.now(), iso = (n) => new Date(now - n * day).toISOString().slice(0, 10);
    history = [20, 15, 10, 5, 0].map((n) => [now - n * day - 60_000, 100 + n]);
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 2, date: iso(12) }); await ok("cabinet-out-record", { symbol: "bitcoin", qty: 1, date: iso(7) });
    const h = await ok("cabinet-history", { days: 30 });
    assert.deepEqual(h.points.map(([, v]) => v), [0, 220, 105, 100, 50000, 50000]);
    assert.equal((await ok("cabinet-history", { symbol: "bitcoin", days: 30 })).points.length, 6); assert.equal(asked.filter((a) => a.includes("market_chart")).length, 1);
    history = []; again(); assert.match(await no("cabinet-history", { days: 7 }), /did not give/);
  });
  it("sends one line to Finance, and never a worth of zero", async () => {
    assert.match(await no("cabinet-finance-handoff"), /empty/);
    await ok("cabinet-holding-record", { symbol: "mill", qty: 10 }); assert.match(await no("cabinet-finance-handoff"), /no worth to send/);
    await ok("cabinet-holding-record", { symbol: "BTC", qty: 1 }); assert.deepEqual(await ok("cabinet-finance-handoff"), { balance: 50000, leftOut: ["MILL"], updated: false });
    assert.equal((await ok("cabinet-finance-handoff")).updated, true); assert.equal(globalThis._concordSTATE.financeLens.accounts.get("ada").length, 1);
    assert.ok((await state()).finance); assert.equal((await ok("cabinet-export")).coins.length, 2);
  });
});
