# Crypto lens dossier

## 1. What it is
A record of crypto holdings the user states, imports, or syncs watch-only.
Trading is not open; money is off. No buy/sell/swap/send/bridge/stake,
yield, prediction, or advice surface.

## 2. Rooms
Portfolio · Chart · Wallets · Alerts · Approvals · Activity (once).

## 3. Data provenance
Holdings only from recorded/imported/synced balances. Fiat value only from
sourced, timestamped price observations (user record or CoinGecko refresh);
stale >24h labelled; no sourced price = unvalued, never $0. Allocation sums
to 100 over valued holdings only, unvalued named. Chart plots recorded
points only. Alerts evaluate only against sourced observations, basis shown,
in-cabinet only (nothing delivered). Approvals are user records with source;
revoke is recorded only after the user revokes in their wallet and states
tx hash/source/date; Concord never submits or verifies it.

## 4. Wallets
Watch-only public addresses, format-checked per network (mixed-case EIP-55
checksum explicitly not verified). Seed/private-key input refused server-side,
never stored. Addresses masked by default in state/export. EVM native balance
sync via public RPC (existing onchain-sync); other networks stay recorded-only
and say so.

## 5. Connections
Finance: real snapshot handoff (`cabinet-finance-handoff`) — one Finance
crypto account record, sourceLink {product: crypto, id: cabinet-snapshot,
version: snapshot hash}, updated in place, deduped on identical snapshot,
unvalued symbols named, valuation basis with price source/time. Wallet/Docs/
Messages are links only and labelled as such. Export JSON/CSV download with
provenance, masked addresses unless explicitly included.

## 6. Unsurfaced macros (named, with reason)
Legacy trading substrate remains registered for its own tests but is not
surfaced while money is off: send, order-*, swap-quote/route, staking-*,
recurring-buys-*, holdings-sell, allocation-breakdown rebalance buy/sell
suggestions, ai-portfolio-insight, tax-report, nfts-*, watchlist/search/
market browse, estimateGas/verifyTransaction/detectPatterns/portfolioAnalysis
artifact analytics, Paillier aggregation (cryptography substrate, not a
cabinet surface), feed trending DTUs. Allowance scanning needs a provider
key (Etherscan/Alchemy) — approvals are user records until then.

## 7. Tests
Server `crypto-cabinet-honesty.test.js` (13 pins: typed price creates nothing,
allocation/unvalued/stale, import dedupe/reject/price-ignored, series change,
offline refresh honest, wallet validation/secret refusal/masking, alert basis,
approval revoke record, Finance handoff idempotent, export provenance).
Frontend `crypto-coincabinet.test.tsx` (5 pins). Live walk with labelled TEST
data incl. populated Finance handoff and fresh-load 390px.

## 8. Product Standard classification
The Coin Cabinet (approved 2026-12-22 18:24 ET): charcoal-navy cabinetry,
velvet trays, brass label holders, cream catalogue cards, muted mint sole
action. REAL_WORKSPACE. Not ready until merge/deploy + independent live
second walk (desktop + fresh true 390px).
