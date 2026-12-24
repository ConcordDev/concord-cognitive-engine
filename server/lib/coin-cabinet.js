/**
 * The Coin Cabinet: a record of the coins someone holds, what they are worth now,
 * what they paid, and what left. Concord cannot buy, sell, move or hold a coin here.
 *
 * A coin appears only from an amount the person wrote down or a balance read from the
 * network. A worth appears only from a price with a source and a time. A gain appears
 * only for coins whose cost is known.
 */
import { createNotification } from "../emergent/social-layer.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { boundedNum } from "./finite-input.js";
import { isRealDate } from "./insurance-folder.js";
import { refuseAnonWrite } from "./lens-authz.js";
import { findCoins, priceHistory, refreshPrices } from "./coin-prices.js";
import { COINGECKO_ATTRIBUTION } from "./market-feed-sources.js";
import { EVM, NETWORKS, addressProblem, canRead, readApprovals, readBalances } from "./coin-networks.js";

const OLD_HOURS = 24, DAY = 86_400_000, READ_AGAIN = 3_600_000, TINY = 1e-12;
export const WAYS_OUT = { sold: "Sold", swapped: "Swapped", spent: "Spent", gave: "Gave away", moved: "Moved out", lost: "Lost" };
/** Selling, swapping and spending settle a gain. Giving, moving and losing do not. */
const SETTLES = ["sold", "swapped", "spent"];

/** Coins people write by ticker, so a spreadsheet works even when the price service cannot be reached. */
const KNOWN = { BTC: ["bitcoin", "Bitcoin"], ETH: ["ethereum", "Ethereum"], SOL: ["solana", "Solana"], USDT: ["tether", "Tether"], USDC: ["usd-coin", "USDC"], BNB: ["binancecoin", "BNB"], XRP: ["ripple", "XRP"], ADA: ["cardano", "Cardano"], DOGE: ["dogecoin", "Dogecoin"], TRX: ["tron", "TRON"], AVAX: ["avalanche-2", "Avalanche"], LINK: ["chainlink", "Chainlink"], DOT: ["polkadot", "Polkadot"], POL: ["polygon-ecosystem-token", "Polygon"], MATIC: ["polygon-ecosystem-token", "Polygon"], LTC: ["litecoin", "Litecoin"], BCH: ["bitcoin-cash", "Bitcoin Cash"], XLM: ["stellar", "Stellar"], ATOM: ["cosmos", "Cosmos Hub"], UNI: ["uniswap", "Uniswap"], AAVE: ["aave", "Aave"], DAI: ["dai", "Dai"], SHIB: ["shiba-inu", "Shiba Inu"], PEPE: ["pepe", "Pepe"], SUI: ["sui", "Sui"], XMR: ["monero", "Monero"], ETC: ["ethereum-classic", "Ethereum Classic"], NEAR: ["near", "NEAR Protocol"], ARB: ["arbitrum", "Arbitrum"], OP: ["optimism", "Optimism"], WBTC: ["wrapped-bitcoin", "Wrapped Bitcoin"], WETH: ["weth", "Wrapped Ether"], STETH: ["staked-ether", "Lido Staked Ether"] };

const fail = (message) => ({ ok: false, error: message });
const done = (result = {}) => ({ ok: true, result });
/** A number from zero to max, or null. */
const num = (v, max) => boundedNum(v, { min: 0, max });
const blank = (v) => v === undefined || v === null || v === "";
const cents = (n) => Math.round(n * 100) / 100;
const text = (v, max) => String(v ?? "").trim().slice(0, max);
const today = () => new Date().toISOString().slice(0, 10);
const COIN_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;
export const say = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 8 });
const usd = (n) => `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 8 : 2 })}`;
const short = (a) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/** A recovery phrase or private key must never be kept, wherever it was typed. */
export function secretIn(params) {
  for (const [k, v] of Object.entries(params || {})) {
    if (v == null || v === "") continue;
    const s = String(v).trim();
    const phrase = /^([a-z]{3,8}\s+){11,23}[a-z]{3,8}$/.test(s);
    const key = /^(0x)?[0-9a-fA-F]{64}$/.test(s) && params.network !== "sui" || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s) || /^[1-9A-HJ-NP-Za-km-z]{86,88}$/.test(s);
    if (phrase || key || /^(private_?key|seed(_?phrase)?|mnemonic|secret_?key|password)$/i.test(k)) return "That looks like a recovery phrase or private key. Nothing was kept. Never type one here: anyone who has it can take your coins.";
  }
  return null;
}

function cabinet() {
  const STATE = globalThis._concordSTATE; if (!STATE) return null;
  const s = (STATE.cryptoLens ??= { priceAlerts: [], allowances: new Map(), addressBook: new Map() });
  for (const k of ["holdings", "seq", "priceObservations", "cabinetApprovals", "cabinetEvents", "cabinetWallets", "cabinetOut", "cabinetChecks", "coinPrices"]) if (!(s[k] instanceof Map)) s[k] = new Map();
  if (!Array.isArray(s.priceAlerts)) s.priceAlerts = [];
  return s;
}
const rows = (map, id) => { if (!map.has(id)) map.set(id, []); return map.get(id); };
const save = () => { try { globalThis._concordSaveStateDebounced?.(); } catch { /* the next save catches up */ } };
const newId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const lotsOf = (s, u) => rows(s.holdings, u);
export const fromNetwork = (lot) => String(lot.source || "").startsWith("onchain-sync");
/** Whether the person said what they paid. Records from the older wallet page always carried a cost. */
export const costOf = (lot) => (lot.costKnown ?? (!fromNetwork(lot) && lot.costBasisUsd > 0) ? lot.unitCostUsd || 0 : null);
/** Polygon renamed its coin; records kept under the old id follow it. */
export const coinId = (lot) => (lot.symbol === "matic-network" ? "polygon-ecosystem-token" : lot.symbol);
function note(s, u, kind, words) { const e = rows(s.cabinetEvents, u); e.push({ id: newId("cev"), group: kind, text: words, at: new Date().toISOString() }); if (e.length > 500) e.splice(0, e.length - 500); }

/** The newest price for a coin: the live one, or one the person wrote down if that is newer. */
function priceOf(s, u, symbol) {
  const live = s.coinPrices.get(symbol);
  const own = rows(s.priceObservations, u).filter((o) => o.symbol === symbol).sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0];
  const best = live && (!own || live.at >= own.observedAt) ? { usd: live.usd, change24h: live.change24h, source: "CoinGecko", at: live.at } : own ? { usd: own.priceUsd, change24h: null, source: own.source, at: own.observedAt } : null;
  return best && { ...best, old: Date.now() - Date.parse(best.at) > OLD_HOURS * 3_600_000 };
}

function coinsOf(s, u) {
  const by = new Map();
  for (const lot of lotsOf(s, u)) {
    if (!(lot.qtyRemaining > TINY)) continue;
    const id = coinId(lot);
    const c = by.get(id) || { id, ticker: lot.ticker || id.toUpperCase(), name: s.coinPrices.get(id)?.name || lot.name || lot.ticker || id, qty: 0, paid: 0, paidQty: 0, lots: [] };
    c.qty += lot.qtyRemaining;
    if (costOf(lot) !== null) { c.paid += costOf(lot) * lot.qtyRemaining; c.paidQty += lot.qtyRemaining; }
    c.lots.push({
      id: lot.id, qty: lot.qtyRemaining, network: lot.chain || null, networkName: NETWORKS[lot.chain] || lot.chain || null, date: lot.acquiredAt || null, note: lot.notes && !fromNetwork(lot) ? lot.notes : null,
      paid: costOf(lot) === null ? null : cents(costOf(lot) * lot.qtyRemaining), read: fromNetwork(lot), costMoved: !!lot.costMoved,
      from: fromNetwork(lot) ? rows(s.cabinetWallets, u).find((w) => w.id === lot.walletId)?.name || "A wallet" : lot.sourceLabel && lot.sourceLabel !== "Recorded by you" ? lot.sourceLabel : null,
    });
    by.set(id, c);
  }
  const coins = [...by.values()].map((c) => {
    const price = priceOf(s, u, c.id);
    const worth = price ? cents(c.qty * price.usd) : null;
    const gain = price && c.paidQty > TINY ? cents(c.paidQty * price.usd - c.paid) : null;
    return { ...c, paid: c.paidQty > TINY ? cents(c.paid) : null, price, worth, gain, gainPct: gain !== null && c.paid > 0 ? cents((gain / c.paid) * 100) : null, share: null };
  }).sort((a, b) => (b.worth ?? -1) - (a.worth ?? -1) || a.ticker.localeCompare(b.ticker));
  const total = coins.reduce((n, c) => n + (c.worth || 0), 0);
  for (const c of coins) if (c.worth !== null && total > 0) c.share = Math.round((c.worth / total) * 1000) / 10;
  return coins;
}

function totals(coins) {
  const priced = coins.filter((c) => c.worth !== null), paid = coins.filter((c) => c.gain !== null), moved = priced.filter((c) => c.price.change24h !== null);
  const worth = priced.reduce((n, c) => n + c.worth, 0), cost = paid.reduce((n, c) => n + c.paid, 0), gain = paid.reduce((n, c) => n + c.gain, 0);
  return {
    worth: priced.length ? cents(worth) : null, unpriced: coins.filter((c) => c.worth === null).map((c) => c.ticker),
    paid: paid.length ? cents(cost) : null, gain: paid.length ? cents(gain) : null, gainPct: cost > 0 ? cents((gain / cost) * 100) : null, noCost: coins.filter((c) => c.paidQty < c.qty - TINY).map((c) => c.ticker),
    day: moved.length ? cents(moved.reduce((n, c) => n + (c.worth - c.worth / (1 + c.price.change24h / 100)), 0)) : null,
    pricedAt: priced.length ? priced.map((c) => c.price.at).sort()[0] : null, old: priced.some((c) => c.price.old),
  };
}

const alertView = (s, u, a) => ({ id: a.id, symbol: a.symbol, ticker: a.ticker || String(a.symbol).toUpperCase(), direction: a.direction, threshold: a.threshold, now: priceOf(s, u, a.symbol)?.usd ?? null, rang: a.triggeredAt ? { at: a.triggeredAt, price: a.basis?.priceUsd ?? null } : null });
const walletView = (w, full) => ({ id: w.id, name: w.name, network: w.network, networkName: NETWORKS[w.network] || w.network, address: full ? w.address : short(w.address), full: !!full, canRead: canRead(w.network), readAt: w.lastSyncedAt || null, trouble: w.trouble || null, missed: w.missed || [], hasApprovals: !!EVM[w.network] });
const approvalView = (a) => ({ id: a.id, token: a.token, app: a.app || a.spender, spender: a.spender, network: NETWORKS[a.network] || a.network, wallet: a.walletName || null, unlimited: a.unlimited ?? /unlimited/i.test(a.allowance || ""), allowance: a.allowance, read: !!a.read, at: a.recordedAt, gone: a.status === "gone" ? { at: a.goneAt, seen: !!a.goneSeen } : null, manage: a.owner && EVM[a.network] ? `${EVM[a.network].explorer}/tokenapprovalchecker?search=${a.owner}` : null });

function look(s, u) {
  const coins = coinsOf(s, u), t = totals(coins);
  const wallets = rows(s.cabinetWallets, u).map((w) => walletView(w));
  const approvals = rows(s.cabinetApprovals, u).map(approvalView).sort((a, b) => !!a.gone - !!b.gone || b.unlimited - a.unlimited || a.token.localeCompare(b.token));
  const alerts = s.priceAlerts.filter((a) => a.userId === u).map((a) => alertView(s, u, a));
  const open = approvals.filter((a) => !a.gone && a.unlimited).length, unread = wallets.filter((w) => w.canRead && !w.readAt);
  const next = open ? { room: "approvals", label: `${open === 1 ? "One app" : `${open} apps`} can move all of a coin. Check ${open === 1 ? "it" : "them"}.` }
    : unread.length ? { room: "wallets", label: `Read what is in “${unread[0].name}”.` }
      : coins.length && !alerts.length ? { room: "alerts", label: "Get told when a price moves." } : null;
  return {
    coins, totals: t, wallets, approvals, alerts, next, attribution: COINGECKO_ATTRIBUTION,
    out: [...rows(s.cabinetOut, u)].sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at)),
    activity: [...rows(s.cabinetEvents, u)].reverse().slice(0, 200).map(({ id, group, text: words, at }) => ({ id, group, text: words, at })),
    checks: s.cabinetChecks.get(u) || [], networks: Object.entries(NETWORKS).map(([id, name]) => ({ id, name, canRead: canRead(id) })), waysOut: Object.entries(WAYS_OUT).map(([id, name]) => ({ id, name, settles: SETTLES.includes(id) })),
    finance: financeRecord(u)?.asOf || null,
  };
}

/** Brings prices up to date for these coins. Returns the ones that still have none. */
async function fetchPrices(s, ids, age) {
  const want = [...new Set(ids)].filter((id) => COIN_ID.test(id));
  if (want.length) await refreshPrices(s.coinPrices, want, age);
  return want.filter((id) => !s.coinPrices.has(id));
}
const following = (s, u) => [...lotsOf(s, u).filter((l) => l.qtyRemaining > TINY).map(coinId), ...s.priceAlerts.filter((a) => a.userId === u && !a.triggeredAt).map((a) => a.symbol)];

/** The coin someone means by a name, a ticker or an id. */
async function whichCoin(s, said) {
  const q = text(said, 100).toLowerCase(); if (!q) return null;
  const ticker = Object.keys(KNOWN).find((k) => k.toLowerCase() === q || KNOWN[k].some((v) => v.toLowerCase() === q));
  if (ticker) return { id: KNOWN[ticker][0], name: KNOWN[ticker][1], ticker };
  return (await findCoins(s.coinPrices, q)).coins.find((c) => [c.id, c.ticker, c.name].some((v) => v.toLowerCase() === q)) || null;
}

/** Puts an amount in the cabinet. Returns the reason it cannot, or the record. */
function putIn(s, u, p, extra = {}) {
  const symbol = text(p.symbol, 100).toLowerCase();
  if (!COIN_ID.test(symbol)) return { error: "Choose which coin it is." };
  const qty = num(p.qty, 1e15);
  if (!(qty > 0)) return { error: "Say how much you have. A price on its own adds nothing." };
  const paid = num(p.paid, 1e13);
  if (paid === null && !blank(p.paid)) return { error: "What you paid has to be a number of dollars." };
  const date = text(p.date, 10) || null;
  if (date && (!isRealDate(date) || date > new Date(Date.now() + DAY).toISOString().slice(0, 10))) return { error: "That date has not happened, or is not a real date." };
  if (p.network && !NETWORKS[p.network]) return { error: `Concord does not know the network “${text(p.network, 30)}”.` };
  const seq = s.seq.get(u) || { lot: 1 }; seq.lot = Number.isFinite(seq.lot) ? seq.lot : 1; s.seq.set(u, seq);
  const lot = {
    id: newId("lot"), number: `H-${String(seq.lot++).padStart(5, "0")}`, symbol, ticker: text(p.ticker, 12).toUpperCase() || symbol.toUpperCase().slice(0, 12), name: text(p.name, 80) || null, chain: p.network || null,
    qty, qtyRemaining: qty, costKnown: paid !== null, costBasisUsd: paid ?? 0, unitCostUsd: paid === null ? 0 : paid / qty, acquiredAt: date, source: "cabinet-record", sourceLabel: "Recorded by you", walletId: null, notes: text(p.note, 300), recordedAt: new Date().toISOString(), ...extra,
  };
  lotsOf(s, u).push(lot);
  return { lot };
}

/** Reads one wallet and replaces what it held before. What the person said they paid is kept. */
async function readWallet(s, u, w) {
  let got;
  try { got = await readBalances(w.network, w.address); }
  catch (e) { w.trouble = `${NETWORKS[w.network]} could not be read: ${text(e?.message || e, 120)}.`; return { error: w.trouble }; }
  if (!rows(s.cabinetWallets, u).includes(w)) return { error: "That wallet was removed." };
  const tag = `onchain-sync:${w.network}:${w.address.toLowerCase()}`, lots = lotsOf(s, u);
  const before = new Map(lots.filter((l) => l.source === tag).map((l) => [coinId(l), l]));
  // A coin the network did not answer for keeps its last balance.
  s.holdings.set(u, lots.filter((l) => l.source !== tag || got.missed.includes(l.ticker)));
  for (const c of got.coins) {
    const was = before.get(c.symbol), changed = was && Math.abs(was.qty - c.qty) > TINY;
    putIn(s, u, { ...c, network: w.network }, { source: tag, sourceLabel: "Read from the network", walletId: w.id, onchain: true, ...(was?.costKnown ? { costKnown: true, costBasisUsd: was.costBasisUsd, unitCostUsd: was.costBasisUsd / c.qty, costMoved: changed || was.costMoved } : {}), acquiredAt: was?.acquiredAt || null, recordedAt: was?.recordedAt || new Date().toISOString() });
  }
  const first = !w.lastSyncedAt;
  Object.assign(w, { lastSyncedAt: new Date().toISOString(), syncStatus: "synced", trouble: null, missed: got.missed });
  if (first || got.coins.length !== before.size || got.coins.some((c) => Math.abs((before.get(c.symbol)?.qty ?? 0) - c.qty) > TINY)) note(s, u, "Wallets", `Read “${w.name}”: ${got.coins.map((c) => `${say(c.qty)} ${c.ticker}`).join(", ") || "nothing in it"}`);
  return { coins: got.coins, missed: got.missed };
}

/** Rings the bell for every alert whose price has been reached. Each rings once. */
function ring(s, only) {
  const rang = [];
  for (const a of s.priceAlerts) {
    if (a.triggeredAt || a.active === false || (only && a.userId !== only)) continue;
    const p = priceOf(s, a.userId, a.symbol);
    if (!p || p.old || !(a.direction === "above" ? p.usd >= a.threshold : p.usd <= a.threshold)) continue;
    a.triggeredAt = new Date().toISOString(); a.basis = { priceUsd: p.usd, source: p.source, observedAt: p.at };
    const words = `${a.ticker || a.symbol} is ${a.direction} ${usd(a.threshold)}. It is ${usd(p.usd)} now.`;
    note(s, a.userId, "Alerts", words);
    try { createNotification(globalThis._concordSTATE, { userId: a.userId, type: "reminder", content: `Crypto: ${words}` }); } catch { /* the cabinet still shows it */ }
    rang.push(a);
  }
  if (rang.length) save();
  return rang;
}
/** Checks every waiting alert against today's prices. */
export async function sweepCoinAlerts() {
  const s = cabinet(); if (!s) return 0;
  const waiting = [...new Set(s.priceAlerts.filter((a) => !a.triggeredAt && a.active !== false).map((a) => a.symbol))];
  if (!waiting.length) return 0;
  await fetchPrices(s, waiting);
  return ring(s).length;
}
registerHeartbeat("coin-alert-sweep", {
  frequency: 20, // every five minutes
  scope: "global",
  handler: async () => {
    if (process.env.CONCORD_COIN_ALERTS === "0") return { ok: true, skipped: true };
    try { return { ok: true, rang: await sweepCoinAlerts() }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  },
});

/** How much of a coin was in the cabinet at a moment, from the days it came and went. */
function heldAt(s, u, symbol, ms) {
  const outs = rows(s.cabinetOut, u); let n = 0;
  for (const lot of lotsOf(s, u)) {
    if (coinId(lot) !== symbol || Date.parse(lot.acquiredAt || lot.recordedAt) > ms) continue;
    n += lot.qty;
    for (const o of outs) if (Date.parse(o.date) <= ms) for (const part of o.parts) if (part.lotId === lot.id) n -= part.qty;
  }
  return Math.max(0, n);
}

const financeRecord = (u) => { const a = globalThis._concordSTATE?.financeLens?.accounts; return (a instanceof Map ? a.get(u) || [] : []).find((x) => x.sourceLink?.product === "crypto" && x.sourceLink.id === "cabinet-snapshot") || null; };

export function registerCabinetActions(register) {
  /** Opens the person's own cabinet, refusing secrets and anyone not signed in. */
  const mine = (fn) => (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    const secret = secretIn(params); if (secret) return fail(secret);
    const s = cabinet(); if (!s) return fail("Your cabinet could not be opened. Try again.");
    return fn(s, ctx?.actor?.userId || ctx?.userId, params || {});
  };
  const one = (map, missing, fn) => mine((s, u, p) => { const list = map(s, u), row = list.find((x) => x.id === String(p.id || "")); return row ? fn(s, u, row, p, list) : fail(missing); });
  const wallet = (fn) => one((s, u) => rows(s.cabinetWallets, u), "That wallet is not in your cabinet.", fn);
  const approval = (fn) => one((s, u) => rows(s.cabinetApprovals, u), "That approval is not in your cabinet.", fn);

  register("crypto", "cabinet-state", (ctx) => { const s = cabinet(); return s ? done(look(s, ctx?.actor?.userId || ctx?.userId || "anon")) : fail("Your cabinet could not be opened. Try again."); });

  // Today's prices, and any wallet read before that was last read over an hour ago.
  register("crypto", "cabinet-refresh", mine(async (s, u, p) => {
    const due = rows(s.cabinetWallets, u).filter((w) => canRead(w.network) && w.lastSyncedAt && (p.wallets === true || Date.now() - Date.parse(w.lastSyncedAt) > READ_AGAIN)).slice(0, 10);
    const read = await Promise.all(due.map((w) => readWallet(s, u, w)));
    const ids = following(s, u), missing = await fetchPrices(s, ids, p.wallets === true ? 120_000 : undefined);
    ring(s, u); save();
    return done({ priced: new Set(ids).size - new Set(missing).size, missing: missing.map((id) => s.coinPrices.get(id)?.ticker || lotsOf(s, u).find((l) => coinId(l) === id)?.ticker || id), walletTrouble: read.map((r) => r.error).filter(Boolean) });
  }));

  register("crypto", "cabinet-holding-record", mine(async (s, u, p) => {
    const c = p.name && COIN_ID.test(String(p.symbol || "")) ? { id: p.symbol, name: p.name, ticker: p.ticker } : await whichCoin(s, p.symbol) || { id: p.symbol, name: p.name, ticker: p.ticker };
    const r = putIn(s, u, { ...p, symbol: c.id, name: c.name, ticker: c.ticker || p.ticker, paid: p.paid ?? p.costBasisUsd, network: p.network ?? p.chain, date: p.date ?? p.acquiredAt });
    if (r.error) return fail(r.error);
    note(s, u, "Coins", `Put in ${say(r.lot.qty)} ${r.lot.ticker}`);
    if (!s.coinPrices.has(r.lot.symbol)) await fetchPrices(s, [r.lot.symbol]);
    save();
    return done({ holding: { ...r.lot } });
  }));

  register("crypto", "cabinet-holding-update", one((s, u) => lotsOf(s, u), "That record is not in your cabinet.", (s, u, lot, p) => {
    const next = { ...lot };
    if (p.qty !== undefined) {
      if (fromNetwork(lot)) return fail("That amount comes from the network, so it cannot be changed here.");
      const left = num(p.qty, 1e15);
      if (!(left > 0)) return fail("Say how much you have, or remove the record.");
      next.qty = left + (lot.qty - lot.qtyRemaining); next.qtyRemaining = left;
      if (costOf(lot) !== null) next.unitCostUsd = lot.costBasisUsd / next.qty;
    }
    if (p.paid !== undefined) {
      const paid = num(p.paid, 1e13);
      if (paid === null && !blank(p.paid)) return fail("What you paid has to be a number of dollars.");
      // The person gives the cost of what is left; anything already taken out keeps the cost it had.
      Object.assign(next, { costKnown: paid !== null, unitCostUsd: paid === null ? 0 : paid / next.qtyRemaining, costBasisUsd: paid === null ? 0 : (paid / next.qtyRemaining) * next.qty, costMoved: false });
    }
    if (p.date !== undefined) {
      const date = text(p.date, 10) || null;
      if (date && (!isRealDate(date) || date > new Date(Date.now() + DAY).toISOString().slice(0, 10))) return fail("That date has not happened, or is not a real date.");
      next.acquiredAt = date;
    }
    if (p.note !== undefined && !fromNetwork(lot)) next.notes = text(p.note, 300);
    Object.assign(lot, next); note(s, u, "Coins", `Changed a ${lot.ticker} record`); save();
    return done({ holding: { ...lot } });
  }));

  register("crypto", "cabinet-holding-delete", one((s, u) => lotsOf(s, u), "That record is not in your cabinet.", (s, u, lot, _p, list) => {
    if (fromNetwork(lot)) return fail("That amount comes from a wallet. Remove the wallet to take it out.");
    if (rows(s.cabinetOut, u).some((o) => o.parts.some((x) => x.lotId === lot.id))) return fail("Some of this has been recorded as taken out. Undo that first, under Activity.");
    list.splice(list.indexOf(lot), 1); note(s, u, "Coins", `Removed the record of ${say(lot.qtyRemaining)} ${lot.ticker}`); save();
    return done({ deleted: true });
  }));

  // Coins that left. The oldest are taken first, which is how a gain is usually worked out.
  register("crypto", "cabinet-out-record", mine((s, u, p) => {
    const id = text(p.symbol, 100).toLowerCase(), why = String(p.why || "sold"), qty = num(p.qty, 1e15), date = text(p.date, 10) || today();
    if (!WAYS_OUT[why]) return fail(`Say how it left: ${Object.values(WAYS_OUT).join(", ").toLowerCase()}.`);
    if (!(qty > 0)) return fail("Say how much left.");
    if (!isRealDate(date) || date > new Date(Date.now() + DAY).toISOString().slice(0, 10)) return fail("That date has not happened, or is not a real date.");
    const settles = SETTLES.includes(why), got = settles ? num(p.got, 1e13) : null;
    if (settles && got === null && !blank(p.got)) return fail("What you got for it has to be a number of dollars.");
    const all = lotsOf(s, u).filter((l) => coinId(l) === id && !fromNetwork(l) && l.qtyRemaining > TINY).sort((a, b) => (a.acquiredAt || a.recordedAt).localeCompare(b.acquiredAt || b.recordedAt));
    const usable = all.filter((l) => !l.acquiredAt || l.acquiredAt <= date), have = usable.reduce((n, l) => n + l.qtyRemaining, 0);
    if (!all.length) return fail(lotsOf(s, u).some((l) => coinId(l) === id && l.qtyRemaining > TINY) ? "That coin is read from a wallet, so it goes down by itself when it leaves." : "That coin is not in your cabinet.");
    if (qty > have + TINY) return fail(`You had ${say(have)} ${all[0].ticker} of your own records on that day.`);
    let left = qty; const parts = [];
    for (const l of usable) {
      if (left <= TINY) break;
      const take = Math.min(l.qtyRemaining, left); left -= take;
      l.qtyRemaining = l.qtyRemaining - take < TINY ? 0 : l.qtyRemaining - take;
      parts.push({ lotId: l.id, qty: take, since: l.acquiredAt || null, paid: costOf(l) === null ? null : cents(costOf(l) * take), got: got === null ? null : cents((got * take) / qty) });
    }
    const known = parts.every((x) => x.paid !== null);
    const row = { id: newId("out"), symbol: id, ticker: all[0].ticker, qty, date, why, whyName: WAYS_OUT[why], got, paid: known ? cents(parts.reduce((n, x) => n + x.paid, 0)) : null, gain: known && got !== null ? cents(got - parts.reduce((n, x) => n + x.paid, 0)) : null, note: text(p.note, 300) || null, parts, at: new Date().toISOString() };
    rows(s.cabinetOut, u).push(row); note(s, u, "Coins", `${row.whyName} ${say(qty)} ${row.ticker}`); save();
    return done({ out: row });
  }));
  register("crypto", "cabinet-out-delete", one((s, u) => rows(s.cabinetOut, u), "That is not in your records.", (s, u, o, _p, list) => {
    const lots = lotsOf(s, u);
    for (const x of o.parts) { const l = lots.find((y) => y.id === x.lotId); if (l) l.qtyRemaining = Math.min(l.qty, l.qtyRemaining + x.qty); }
    list.splice(list.indexOf(o), 1); note(s, u, "Coins", `Put back ${say(o.qty)} ${o.ticker}`); save();
    return done({ deleted: true });
  }));

  register("crypto", "cabinet-import", mine(async (s, u, p) => {
    const input = Array.isArray(p.rows) ? p.rows.slice(0, 500) : [];
    if (!input.length) return fail("That file has no rows. It needs a coin column and an amount column.");
    const seen = new Set(lotsOf(s, u).map((l) => l.importFingerprint).filter(Boolean)), names = new Map(), rejected = []; let added = 0, repeated = 0;
    for (const [i, r] of input.entries()) {
      const said = text(r?.coin, 100).toLowerCase();
      if (!names.has(said)) names.set(said, await whichCoin(s, said));
      const c = names.get(said);
      if (!c) { rejected.push({ row: i + 2, reason: said ? `Concord does not know a coin called “${said}”.` : "It does not say which coin." }); continue; }
      const mark = [c.id, r.qty, r.paid ?? "", r.date ?? "", r.note ?? ""].join("|");
      if (seen.has(mark)) { repeated++; continue; }
      const made = putIn(s, u, { ...r, symbol: c.id, name: c.name, ticker: c.ticker, network: Object.keys(NETWORKS).find((k) => k === String(r.network || "").toLowerCase()) }, { importFingerprint: mark, source: "cabinet-import", sourceLabel: text(p.file, 80) || "A spreadsheet" });
      if (made.error) rejected.push({ row: i + 2, reason: made.error }); else { seen.add(mark); added++; }
    }
    if (added) { note(s, u, "Coins", `Added ${added} from ${text(p.file, 80) || "a spreadsheet"}`); await fetchPrices(s, following(s, u)); save(); }
    return done({ added, repeated, rejected });
  }));

  // A price for a coin the price service does not know.
  register("crypto", "cabinet-price-record", mine((s, u, p) => {
    const symbol = text(p.symbol, 100).toLowerCase(), priceUsd = num(p.priceUsd, 1e12), source = text(p.source, 120), at = Date.parse(p.observedAt ?? new Date().toISOString());
    if (!COIN_ID.test(symbol)) return fail("Choose which coin it is.");
    if (!(priceUsd > 0)) return fail("The price has to be more than zero.");
    if (!source) return fail("Say where you saw the price.");
    if (Number.isNaN(at) || at > Date.now() + 300_000) return fail("That time has not happened yet.");
    const list = rows(s.priceObservations, u); list.push({ id: newId("px"), symbol, ticker: text(p.ticker, 12).toUpperCase() || symbol.toUpperCase(), priceUsd, source, observedAt: new Date(at).toISOString(), recordedAt: new Date().toISOString() });
    if (list.length > 500) list.splice(0, list.length - 500);
    note(s, u, "Coins", `Wrote down a price: ${usd(priceUsd)}, from ${source}`); save();
    return done({ price: priceOf(s, u, symbol) });
  }));

  register("crypto", "cabinet-coin-search", mine(async (s, _u, p) => {
    const { coins, complete } = await findCoins(s.coinPrices, p.query);
    return coins.length || complete ? done({ coins }) : fail("CoinGecko's coin list could not be read.");
  }));

  // One coin's price, or what the whole cabinet was worth, over time. `waiting` names coins the price service has not got to yet.
  register("crypto", "cabinet-history", mine(async (s, u, p) => {
    const days = [1, 7, 30, 90, 365].includes(Number(p.days)) ? Number(p.days) : 30, from = Date.now() - days * DAY;
    const thin = (list) => { const step = Math.ceil(list.length / 240); return list.filter((_, i) => i % step === 0 || i === list.length - 1); };
    if (p.symbol) {
      const id = text(p.symbol, 100).toLowerCase(); if (!COIN_ID.test(id)) return fail("Choose which coin it is.");
      const live = await priceHistory(s.coinPrices, id, days), own = rows(s.priceObservations, u).filter((o) => o.symbol === id && Date.parse(o.observedAt) >= from).sort((a, b) => a.observedAt.localeCompare(b.observedAt)).map((o) => [Date.parse(o.observedAt), o.priceUsd]);
      if (live.wait) return done({ days, source: "CoinGecko", points: [], left: [], waiting: [s.coinPrices.get(id)?.ticker || id.toUpperCase()] });
      if (!live.points?.length && !own.length) return fail("CoinGecko did not give a price history for this coin. Try again later.");
      return done({ days, source: live.points?.length ? "CoinGecko" : "Prices you wrote down", points: thin(live.points?.length ? live.points : own), left: [], waiting: [] });
    }
    const all = coinsOf(s, u), coins = all.filter((c) => c.worth !== null).slice(0, 8), lines = [], waiting = [], left = all.filter((c) => !coins.includes(c)).map((c) => c.ticker);
    if (!coins.length) return fail("Nothing in the cabinet has a price yet.");
    for (const c of coins) { const h = await priceHistory(s.coinPrices, c.id, days); if (h.points?.length) lines.push({ c, list: h.points }); else (h.wait ? waiting : left).push(c.ticker); }
    if (!lines.length) return waiting.length ? done({ days, source: "CoinGecko", points: [], left, waiting }) : fail("CoinGecko did not give a price history. Try again later.");
    const at = lines.map(() => 0);
    const points = thin(lines.reduce((a, b) => (b.list.length > a.list.length ? b : a)).list).map(([ms]) => [ms, cents(lines.reduce((sum, { c, list }, i) => { while (at[i] + 1 < list.length && list[at[i] + 1][0] <= ms) at[i]++; return sum + heldAt(s, u, c.id, ms) * list[at[i]][1]; }, 0))]);
    points.push([Date.now(), cents(lines.reduce((n, { c }) => n + c.worth, 0))]); // the line always ends at what is there now
    const start = points.findIndex(([, v]) => v > 0);
    return done({ days, source: "CoinGecko", points: start < 0 ? [] : points.slice(Math.max(0, start - 1)), left, waiting, undated: lines.some(({ c }) => c.lots.some((l) => !l.date)) });
  }));

  register("crypto", "cabinet-wallet-record", mine((s, u, p) => {
    const network = String(p.network || "").toLowerCase(), address = text(p.address, 200), name = text(p.name, 60), list = rows(s.cabinetWallets, u);
    if (!NETWORKS[network]) return fail("Choose which network the wallet is on.");
    if (!address) return fail("Paste the wallet's public address.");
    const wrong = addressProblem(address, network); if (wrong) return fail(wrong);
    const twin = list.find((w) => w.network === network && w.address.toLowerCase() === address.toLowerCase());
    if (twin) return fail(`That address is already here as “${twin.name}”.`);
    if (list.length >= 50) return fail("A cabinet holds up to 50 wallets.");
    const w = { id: newId("cwal"), name: name || `${NETWORKS[network]} wallet`, network, address, watchOnly: true, syncStatus: "recorded", lastSyncedAt: null, createdAt: new Date().toISOString() };
    list.push(w); note(s, u, "Wallets", `Added “${w.name}”`); save();
    return done({ wallet: walletView(w) });
  }));
  register("crypto", "cabinet-wallet-update", wallet((s, u, w, p) => { if (p.name !== undefined) { w.name = text(p.name, 60) || w.name; save(); } return done({ wallet: walletView(w, p.reveal === true) }); }));
  register("crypto", "cabinet-wallet-delete", wallet((s, u, w, _p, list) => {
    list.splice(list.indexOf(w), 1);
    s.holdings.set(u, lotsOf(s, u).filter((l) => !(fromNetwork(l) && l.walletId === w.id)));
    s.cabinetApprovals.set(u, rows(s.cabinetApprovals, u).filter((a) => a.walletId !== w.id));
    s.cabinetChecks.set(u, (s.cabinetChecks.get(u) || []).filter((c) => c.walletId !== w.id));
    note(s, u, "Wallets", `Removed “${w.name}”`); save();
    return done({ deleted: true });
  }));
  register("crypto", "cabinet-wallet-sync", wallet(async (s, u, w) => {
    if (!canRead(w.network)) return fail(`Concord cannot read ${NETWORKS[w.network]} balances yet. Record what is in it yourself.`);
    const r = await readWallet(s, u, w);
    if (r.error) { save(); return fail(r.error); }
    if (r.coins.length) await fetchPrices(s, r.coins.map((c) => c.symbol));
    save();
    return done({ coins: r.coins, missed: r.missed });
  }));

  register("crypto", "cabinet-alert-create", mine(async (s, u, p) => {
    const symbol = text(p.symbol, 100).toLowerCase(), direction = p.direction, threshold = num(p.threshold ?? p.thresholdUsd, 1e12);
    if (!COIN_ID.test(symbol)) return fail("Choose which coin it is.");
    if (!["above", "below"].includes(direction)) return fail("Say whether to watch for above or below.");
    if (!(threshold > 0)) return fail("The price has to be more than zero.");
    if (s.priceAlerts.filter((a) => a.userId === u && !a.triggeredAt).length >= 50) return fail("You can have up to 50 alerts waiting.");
    if (!priceOf(s, u, symbol) || priceOf(s, u, symbol).old) await fetchPrices(s, [symbol]);
    const c = s.coinPrices.get(symbol), now = priceOf(s, u, symbol), ticker = c?.ticker || text(p.ticker, 12).toUpperCase() || symbol.toUpperCase();
    if (now && !now.old && (direction === "above" ? now.usd >= threshold : now.usd <= threshold)) return fail(`${ticker} is already ${direction} that. It is ${usd(now.usd)}.`);
    const a = { id: newId("alert"), userId: u, tokenId: symbol, symbol, ticker, direction, threshold, active: true, triggeredAt: null, basis: null, createdAt: new Date().toISOString() };
    s.priceAlerts.push(a); note(s, u, "Alerts", `Watching for ${ticker} ${direction} ${usd(threshold)}`); save();
    return done({ alert: alertView(s, u, a) });
  }));
  register("crypto", "cabinet-alert-delete", mine((s, u, p) => { const i = s.priceAlerts.findIndex((a) => a.id === String(p.id || "") && a.userId === u); if (i < 0) return fail("That alert is not in your cabinet."); s.priceAlerts.splice(i, 1); save(); return done({ deleted: true }); }));

  register("crypto", "cabinet-approvals-check", mine(async (s, u, p) => {
    const list = rows(s.cabinetWallets, u).filter((w) => EVM[w.network] && (!p.walletId || w.id === p.walletId)).slice(0, 10);
    if (!list.length) return fail("Add a wallet with a 0x address first.");
    const checks = [], troubles = []; let found = 0, gone = 0;
    for (const w of list) {
      let r; try { r = await readApprovals(w.network, w.address); } catch (e) { troubles.push(`${NETWORKS[w.network]} could not be read: ${text(e?.message || e, 120)}.`); continue; }
      const have = rows(s.cabinetApprovals, u), at = new Date().toISOString();
      for (const a of r.answers) {
        if (a.raw === null) continue;
        const row = have.find((x) => x.walletId === w.id && x.token === a.ticker && String(x.spender).toLowerCase() === a.spender.toLowerCase());
        if (a.raw > 0n) { found++; const f = { allowance: a.unlimited ? "All of it" : say(a.qty), unlimited: a.unlimited, read: true, recordedAt: at, status: "active", goneAt: null, goneSeen: false }; if (row) Object.assign(row, f); else have.push({ id: newId("appr"), token: a.ticker, app: a.app, spender: a.spender, network: w.network, walletId: w.id, walletName: w.name, owner: w.address, ...f }); }
        else if (row && !(row.status === "gone" && row.goneSeen)) { gone++; Object.assign(row, { status: "gone", goneAt: at, goneSeen: true }); note(s, u, "Approvals", `${row.app || row.spender} can no longer move ${row.token}`); }
      }
      checks.push({ walletId: w.id, name: w.name, network: NETWORKS[w.network], at, ...r.checked, missed: r.missed });
    }
    if (!checks.length) return fail(troubles[0]);
    s.cabinetChecks.set(u, [...(s.cabinetChecks.get(u) || []).filter((c) => !checks.some((n) => n.walletId === c.walletId)), ...checks]);
    note(s, u, "Approvals", `Checked ${checks.map((c) => `“${c.name}”`).join(", ")}: ${found || "no"} approval${found === 1 ? "" : "s"}`); save();
    return done({ found, gone, troubles });
  }));
  register("crypto", "cabinet-approval-record", mine((s, u, p) => {
    const token = text(p.token, 20).toUpperCase(), app = text(p.app ?? p.spender, 100), allowance = text(p.allowance, 60) || "All of it";
    if (!token || !app) return fail("Say which coin, and which app can move it.");
    const a = { id: newId("appr"), token, app, spender: app, network: NETWORKS[p.network] ? p.network : "ethereum", allowance, unlimited: /^(all of it|unlimited)$/i.test(allowance), read: false, status: "active", recordedAt: new Date().toISOString() };
    rows(s.cabinetApprovals, u).push(a); note(s, u, "Approvals", `Wrote down that ${app} can move ${token}`); save();
    return done({ approval: approvalView(a) });
  }));
  register("crypto", "cabinet-approval-revoke-record", approval((s, u, a) => { Object.assign(a, { status: "gone", goneAt: new Date().toISOString(), goneSeen: false }); note(s, u, "Approvals", `You took away ${a.app || a.spender}'s ${a.token} approval`); save(); return done({ approval: approvalView(a) }); }));
  register("crypto", "cabinet-approval-delete", approval((s, u, a, _p, list) => { list.splice(list.indexOf(a), 1); save(); return done({ deleted: true }); }));

  // Finance keeps one line for the whole cabinet. Sending again updates it.
  register("crypto", "cabinet-finance-handoff", mine((s, u) => {
    const coins = coinsOf(s, u), t = totals(coins), STATE = globalThis._concordSTATE;
    if (!coins.length) return fail("The cabinet is empty.");
    if (t.worth === null) return fail("None of your coins has a price yet, so there is no worth to send.");
    const fin = (STATE.financeLens ??= { envelopes: new Map(), snapshots: new Map(), subscriptions: new Map(), monthlyIncome: new Map(), holdings: new Map() });
    if (!(fin.accounts instanceof Map)) fin.accounts = new Map();
    const at = new Date().toISOString(), was = financeRecord(u);
    const row = { institution: "Concord Crypto", name: "Coin Cabinet", kind: "crypto", balance: t.worth, currency: "USD", status: "manual", sourceLink: { product: "crypto", id: "cabinet-snapshot", version: t.pricedAt }, unvaluedSymbols: t.unpriced, asOf: at };
    if (was) Object.assign(was, row, { updatedAt: at }); else rows(fin.accounts, u).push({ id: newId("acct"), mask: null, linkedAt: at, ...row });
    note(s, u, "Coins", `Sent a worth of ${usd(t.worth)} to Finance`); save();
    return done({ balance: t.worth, leftOut: t.unpriced, updated: !!was });
  }));

  register("crypto", "cabinet-export", mine((s, u, p) => {
    const v = look(s, u);
    return done({ exportedAt: new Date().toISOString(), totals: v.totals, coins: v.coins, out: v.out, alerts: v.alerts, approvals: v.approvals.map(({ manage: _m, ...a }) => a), wallets: rows(s.cabinetWallets, u).map((w) => walletView(w, p.includeFullAddresses === true)) });
  }));
}
