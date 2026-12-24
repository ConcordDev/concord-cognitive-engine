/**
 * One price board for everyone, so a free price service is enough for the whole site.
 *
 * CoinGecko allows a few reads a minute and a few hundred a day without a key. One read
 * covers the 250 largest coins, so a person opening their cabinet, an alert check and a
 * coin search all share it. Smaller coins are read together, and a coin's history is read
 * once and kept for hours.
 */
import { getCoinGecko } from "./market-feed-sources.js";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const BOARD_AGE = 10 * MIN;
const SMALL_AGE = 30 * MIN, LONG_AGE = 12 * HOUR, SHORT_AGE = 3 * HOUR, TRIED_AGE = 10 * MIN, MAX_SERIES = 600;

const fresh = () => ({ boardAt: 0, boardTried: 0, smallAt: 0, reading: null, tried: new Map(), ranks: [], coins: null, coinsAt: 0, coinsTried: 0, series: new Map() });
let st = fresh();
export function _resetCoinPricesForTests() { st = fresh(); }

const read = (path) => getCoinGecko(path).catch(() => ({ ok: false, reason: "unreachable" }));
const clean = (v, max) => String(v ?? "").trim().slice(0, max);

function pin(board, r) {
  const at = new Date(r.fetchedAt || Date.now()).toISOString(), seen = [];
  for (const c of Array.isArray(r.data) ? r.data : []) {
    const usd = Number(c?.current_price);
    if (!c?.id || !(usd > 0)) continue;
    board.set(c.id, { usd, change24h: Number.isFinite(c.price_change_percentage_24h) ? c.price_change_percentage_24h : null, name: clean(c.name, 80), ticker: clean(c.symbol, 12).toUpperCase(), at });
    seen.push(c.id);
  }
  return seen;
}

async function readBoard(board, ids, age) {
  const now = Date.now();
  if (now - st.boardAt > age && now - st.boardTried > MIN) {
    st.boardTried = now;
    const r = await read("/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h");
    const seen = r.ok ? pin(board, r) : [];
    if (seen.length) { st.boardAt = now; st.ranks = seen; }
  }
  const big = new Set(st.ranks);
  const small = [...new Set(ids)].filter((id) => !big.has(id));
  const unseen = small.filter((id) => !board.has(id) && now - (st.tried.get(id) || 0) > TRIED_AGE);
  if (!unseen.length && !(small.length && now - st.smallAt > SMALL_AGE)) return;
  // Everyone's smaller coins go in one read, the ones never priced first.
  const all = [...unseen, ...small.filter((id) => !unseen.includes(id))].slice(0, 100);
  const r = await read(`/coins/markets?vs_currency=usd&ids=${encodeURIComponent(all.join(","))}&per_page=100&page=1&price_change_percentage=24h`);
  if (r.ok) { pin(board, r); if (all.length === small.length) st.smallAt = now; }
  if (r.ok) for (const id of all) st.tried.set(id, now);
  if (st.tried.size > 5000) st.tried.clear();
}
/** Brings the board up to date for these coins. People asking at the same moment share one read. */
export async function refreshPrices(board, ids, age = BOARD_AGE) {
  while (st.reading) await st.reading;
  st.reading = readBoard(board, ids, age).finally(() => { st.reading = null; });
  await st.reading;
}

/** Finds coins by name, ticker or id: the largest first, then CoinGecko's full list, which is read once a day. */
export async function findCoins(board, query, max = 8) {
  const q = clean(query, 100).toLowerCase();
  if (!q) return { coins: [], complete: true };
  await refreshPrices(board, []);
  const score = (c) => { const [id, t, n] = [c.id, c.ticker.toLowerCase(), c.name.toLowerCase()]; return t === q || n === q || id === q ? 3 : t.startsWith(q) || n.startsWith(q) ? 2 : n.includes(q) ? 1 : 0; };
  const pick = (list) => list.map((c, i) => ({ c, i, s: score(c) })).filter((x) => x.s).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, max).map((x) => x.c);
  const top = pick(st.ranks.map((id) => ({ id, ...board.get(id) })));
  if (top.some((c) => score(c) >= 2)) return { coins: top.map(({ id, ticker, name, usd }) => ({ id, ticker, name, usd })), complete: true };
  const now = Date.now();
  if (now - st.coinsAt > DAY && now - st.coinsTried > MIN) {
    st.coinsTried = now;
    const r = await read("/coins/list");
    if (r.ok && Array.isArray(r.data) && r.data.length) { st.coins = r.data.filter((c) => c?.id && c.name).map((c) => ({ id: String(c.id), ticker: clean(c.symbol, 12).toUpperCase(), name: clean(c.name, 80) })); st.coinsAt = now; }
  }
  const coins = [...top, ...pick(st.coins || []).filter((c) => !top.some((t) => t.id === c.id))].slice(0, max);
  return { coins: coins.map((c) => ({ id: c.id, ticker: c.ticker, name: c.name, usd: board.get(c.id)?.usd ?? null })), complete: !!(st.coins || st.ranks.length) };
}

/**
 * A coin's price over the last days: { points } , { wait: true } when the price service
 * needs a moment, or {} when it has none. A year is read once and cut to length.
 */
export async function priceHistory(board, id, days) {
  const long = days >= 30, key = `${id}|${long ? "long" : "short"}`, now = Date.now(), kept = st.series.get(key);
  let points = kept?.points, wait = false;
  if (!kept || now - kept.at > (long ? LONG_AGE : SHORT_AGE)) {
    const r = await read(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${long ? 365 : 7}`);
    const got = r.ok && Array.isArray(r.data?.prices) ? r.data.prices.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && x[1] > 0) : [];
    if (got.length) {
      points = got; st.series.delete(key); st.series.set(key, { at: now, points });
      if (st.series.size > MAX_SERIES) st.series.delete(st.series.keys().next().value);
    } else wait = !points && !r.ok && r.reason === "budget_exhausted";
  }
  if (!points) return wait ? { wait } : {};
  const live = board.get(id), out = points.filter(([ms]) => ms >= now - days * DAY);
  if (live && Date.parse(live.at) > (out[out.length - 1]?.[0] || 0)) out.push([Date.parse(live.at), live.usd]);
  return { points: out };
}
