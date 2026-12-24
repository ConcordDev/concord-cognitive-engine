/**
 * Reading what a public address holds, from each network's own free public service.
 * Reading only: there are no keys here and nothing can be signed or sent.
 *
 * Every contract address below is written with its built-in checksum, and
 * tests/crypto-cabinet.test.js checks each one, so a mistyped address cannot ship.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { fetchPublicUrl } from "./public-fetch.js";

const UNLIMITED = 1n << 128n; // no real balance comes near this; apps ask for 2^256-1 or 2^160-1

const coin = (symbol, ticker, name, decimals, address) => ({ symbol, ticker, name, decimals, address });
const USDC = ["usd-coin", "USDC", "USDC", 6], USDT = ["tether", "USDT", "Tether", 6], WETH = ["weth", "WETH", "Wrapped Ether", 18];
const ETH = ["ethereum", "ETH", "Ethereum", 18];

/** Networks whose addresses start 0x. They all answer the same questions. */
export const EVM = {
  ethereum: { name: "Ethereum", rpc: "https://ethereum-rpc.publicnode.com", explorer: "https://etherscan.io", native: coin(...ETH), coins: [
    coin(...USDC, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"), coin(...USDT, "0xdAC17F958D2ee523a2206206994597C13D831ec7"),
    coin("dai", "DAI", "Dai", 18, "0x6B175474E89094C44Da98b954EedeAC495271d0F"), coin(...WETH, "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"),
    coin("wrapped-bitcoin", "WBTC", "Wrapped Bitcoin", 8, "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599"), coin("staked-ether", "STETH", "Lido Staked Ether", 18, "0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84"),
    coin("chainlink", "LINK", "Chainlink", 18, "0x514910771AF9Ca656af840dff83E8264EcF986CA"), coin("uniswap", "UNI", "Uniswap", 18, "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984"),
    coin("aave", "AAVE", "Aave", 18, "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9"), coin("shiba-inu", "SHIB", "Shiba Inu", 18, "0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE"),
    coin("pepe", "PEPE", "Pepe", 18, "0x6982508145454Ce325dDbE47a25d4ec3d2311933")] },
  base: { name: "Base", rpc: "https://base-rpc.publicnode.com", explorer: "https://basescan.org", native: coin(...ETH), coins: [coin(...USDC, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"), coin(...WETH, "0x4200000000000000000000000000000000000006")] },
  arbitrum: { name: "Arbitrum", rpc: "https://arbitrum-one-rpc.publicnode.com", explorer: "https://arbiscan.io", native: coin(...ETH), coins: [coin(...USDC, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831"), coin(...USDT, "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9"), coin(...WETH, "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1"), coin("arbitrum", "ARB", "Arbitrum", 18, "0x912CE59144191C1204E64559FE8253a0e49E6548")] },
  optimism: { name: "Optimism", rpc: "https://optimism-rpc.publicnode.com", explorer: "https://optimistic.etherscan.io", native: coin(...ETH), coins: [coin(...USDC, "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85"), coin(...USDT, "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58"), coin(...WETH, "0x4200000000000000000000000000000000000006"), coin("optimism", "OP", "Optimism", 18, "0x4200000000000000000000000000000000000042")] },
  polygon: { name: "Polygon", rpc: "https://polygon-bor-rpc.publicnode.com", explorer: "https://polygonscan.com", native: coin("polygon-ecosystem-token", "POL", "Polygon", 18), coins: [coin(...USDC, "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"), coin(...USDT, "0xc2132D05D31c914a87C6611C10748AEb04B58e8F")] },
  avalanche: { name: "Avalanche", rpc: "https://avalanche-c-chain-rpc.publicnode.com", explorer: "https://snowtrace.io", native: coin("avalanche-2", "AVAX", "Avalanche", 18), coins: [coin(...USDC, "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E"), coin(...USDT, "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7")] },
};
export const NETWORKS = { ...Object.fromEntries(Object.entries(EVM).map(([id, n]) => [id, n.name])), bitcoin: "Bitcoin", solana: "Solana", sui: "Sui" };
export const canRead = (network) => network in NETWORKS && network !== "sui";

/** Well-known apps that people let move their coins, and the networks each address is used on. */
const L2 = ["arbitrum", "optimism", "polygon", "avalanche"];
export const APPS = [
  { name: "Uniswap (Permit2)", address: "0x000000000022D473030F116dDEE9F6B43aC78BA3", on: ["ethereum", "base", "arbitrum", "optimism", "polygon", "avalanche"] },
  { name: "Uniswap V3", address: "0xE592427A0AEce92De3Edee1F18E0157C05861564", on: ["ethereum", "arbitrum", "optimism", "polygon"] },
  { name: "Uniswap", address: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45", on: ["ethereum", "arbitrum", "optimism", "polygon"] },
  { name: "Uniswap", address: "0x2626664c2603336E57B271c5C0b26F421741e481", on: ["base"] },
  { name: "Uniswap V2", address: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D", on: ["ethereum"] },
  { name: "SushiSwap", address: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F", on: ["ethereum"] },
  { name: "1inch", address: "0x111111125421cA6dc452d289314280a0f8842A65", on: ["ethereum", "base", ...L2] },
  { name: "1inch (older)", address: "0x1111111254EEB25477B68fb85Ed929f73A960582", on: ["ethereum", "base", ...L2] },
  { name: "0x", address: "0xDef1C0ded9bec7F1a1670819833240f027b25EfF", on: ["ethereum", "polygon", "avalanche"] },
  { name: "OpenSea", address: "0x1E0049783F008A0085193E00003D00cd54003c71", on: ["ethereum", "base", ...L2] },
  { name: "Aave", address: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2", on: ["ethereum"] },
  { name: "Aave", address: "0x794a61358D6845594F94dc1DB02A252b5b4814aD", on: L2 },
  { name: "Aave", address: "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5", on: ["base"] },
  { name: "CoW Swap", address: "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", on: ["ethereum", "base", "arbitrum"] },
];

/** The capital letters in a 0x address are a checksum. */
export function checksummed(address) {
  const low = String(address).slice(2).toLowerCase();
  const hash = Buffer.from(keccak_256(new TextEncoder().encode(low))).toString("hex");
  return `0x${[...low].map((c, i) => (parseInt(hash[i], 16) > 7 ? c.toUpperCase() : c)).join("")}`;
}
/** What is wrong with an address for its network, in plain words, or null. */
export function addressProblem(address, network) {
  if (EVM[network]) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return `A ${NETWORKS[network]} address starts with 0x and has 40 characters after it.`;
    const mixed = /[a-f]/.test(address.slice(2)) && /[A-F]/.test(address.slice(2));
    return mixed && checksummed(address) !== address ? "One of the characters in that address is wrong. Copy it again from your wallet." : null;
  }
  if (network === "bitcoin") return /^([13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[02-9ac-hj-np-z]{11,71})$/.test(address) ? null : "A Bitcoin address starts with 1, 3 or bc1.";
  if (network === "solana") return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ? null : "That is not a Solana address.";
  return /^0x[0-9a-fA-F]{64}$/.test(address) ? null : "A Sui address starts with 0x and has 64 characters after it.";
}

/** Whole coins from the smallest unit, without losing digits on the way. */
export function whole(raw, decimals) {
  const s = BigInt(raw).toString().padStart(decimals + 1, "0");
  return Number(`${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals) || "0"}`);
}

async function ask(url, body) {
  const stop = new AbortController(); const t = setTimeout(() => stop.abort(), 10_000);
  try {
    const r = await fetchPublicUrl(url, body ? { method: "POST", signal: stop.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { signal: stop.signal });
    if (!r.ok) throw new Error(`it answered ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}
/** Several questions in one request. Any that fail come back as null, so a gap is never read as zero. */
async function askMany(url, calls) {
  const out = [];
  for (let i = 0; i < calls.length; i += 40) {
    const part = calls.slice(i, i + 40);
    const got = await ask(url, part.map(([method, params], n) => ({ jsonrpc: "2.0", id: n, method, params })));
    const byId = new Map((Array.isArray(got) ? got : [got]).map((x) => [x?.id, x]));
    part.forEach((_, n) => { const r = byId.get(n); out.push(r && !r.error && r.result !== undefined ? r.result : null); });
  }
  return out;
}
const word = (address) => address.slice(2).toLowerCase().padStart(64, "0");
const call = (to, data) => ["eth_call", [{ to, data }, "latest"]];
const big = (hex) => (typeof hex === "string" && /^0x[0-9a-fA-F]+$/.test(hex) ? BigInt(hex) : null);

/** What an address holds now: { coins: [{symbol,ticker,name,qty}], missed: [ticker] }. Throws when the network cannot be reached. */
export async function readBalances(network, address) {
  if (EVM[network]) {
    const n = EVM[network];
    const got = (await askMany(n.rpc, [["eth_getBalance", [address, "latest"]], ...n.coins.map((c) => call(c.address, `0x70a08231${word(address)}`))])).map(big);
    if (got[0] === null) throw new Error("it did not give a balance");
    const all = [n.native, ...n.coins];
    return { coins: all.flatMap((c, i) => (got[i] ? [{ symbol: c.symbol, ticker: c.ticker, name: c.name, qty: whole(got[i], c.decimals) }] : [])), missed: all.filter((_, i) => got[i] === null).map((c) => c.ticker) };
  }
  if (network === "bitcoin") {
    const s = (await ask(`https://mempool.space/api/address/${address}`))?.chain_stats;
    if (!Number.isFinite(s?.funded_txo_sum) || !Number.isFinite(s?.spent_txo_sum)) throw new Error("it did not give a balance");
    const sats = s.funded_txo_sum - s.spent_txo_sum;
    return { coins: sats > 0 ? [{ symbol: "bitcoin", ticker: "BTC", name: "Bitcoin", qty: whole(sats, 8) }] : [], missed: [] };
  }
  if (network === "solana") {
    const url = "https://api.mainnet-beta.solana.com";
    const stable = [["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", USDC], ["Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", USDT]];
    const [sol, ...held] = await askMany(url, [["getBalance", [address]], ...stable.map(([mint]) => ["getTokenAccountsByOwner", [address, { mint }, { encoding: "jsonParsed" }]])]);
    if (!Number.isFinite(sol?.value)) throw new Error("it did not give a balance");
    const coins = sol.value > 0 ? [{ symbol: "solana", ticker: "SOL", name: "Solana", qty: whole(sol.value, 9) }] : [];
    held.forEach((h, i) => {
      const raw = (h?.value || []).reduce((sum, a) => sum + BigInt(a?.account?.data?.parsed?.info?.tokenAmount?.amount || 0), 0n);
      const [symbol, ticker, name, decimals] = stable[i][1];
      if (raw > 0n) coins.push({ symbol, ticker, name, qty: whole(raw, decimals) });
    });
    return { coins, missed: held.flatMap((h, i) => (h ? [] : [stable[i][1][1]])) };
  }
  throw new Error("Concord cannot read balances there yet");
}

/** Which well-known apps may move this address's coins, and how much. */
export async function readApprovals(network, address) {
  const n = EVM[network];
  if (!n) throw new Error("only 0x networks have approvals");
  const apps = APPS.filter((a) => a.on.includes(network));
  const pairs = n.coins.flatMap((c) => apps.map((app) => ({ c, app })));
  const got = (await askMany(n.rpc, pairs.map(({ c, app }) => call(c.address, `0xdd62ed3e${word(address)}${word(app.address)}`)))).map(big);
  if (got.every((g) => g === null)) throw new Error("it did not answer");
  return {
    checked: { coins: n.coins.length, apps: new Set(apps.map((a) => a.name)).size },
    missed: got.filter((g) => g === null).length,
    answers: pairs.map(({ c, app }, i) => ({ ticker: c.ticker, app: app.name, spender: app.address, raw: got[i], unlimited: got[i] !== null && got[i] >= UNLIMITED, qty: got[i] === null ? null : whole(got[i], c.decimals) })),
  };
}
