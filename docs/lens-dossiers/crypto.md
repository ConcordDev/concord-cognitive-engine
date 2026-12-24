# Crypto lens dossier

## 1. What it is
A record of the coins someone holds, what they are worth, what they paid and what left. Money is off:
nothing here buys, sells, swaps, sends, bridges, stakes, predicts or advises.

## 2. Rooms
Coins, Prices, Wallets, Alerts, Approvals, Activity. One key each: C P W A O H.

## 3. Where the numbers come from
- **Holdings**: written down, added from a spreadsheet, or read from a public address.
- **Prices**: `server/lib/coin-prices.js`. One CoinGecko read covers the 250 largest coins and serves every
  person, search and alert check; smaller coins are read together; a coin's year is read once and kept for hours.
  Without a key the site gets 4 reads a minute and 400 a day, so a full worth chart can take a moment and says so.
  `COINGECKO_DEMO_API_KEY` (free) raises the reads per minute.
- **Gain**: only for coins whose cost is known. The oldest coins leave first.
- A coin without a price is left out of the worth and named. It is never counted as zero.

## 4. Wallets and approvals
`server/lib/coin-networks.js` reads Ethereum, Base, Arbitrum, Optimism, Polygon and Avalanche (own coin plus a
built-in list), Bitcoin, and Solana (SOL, USDC, Tether) from free public services. Sui can be kept, not read.
Each built-in contract address is checked against its own checksum by a test. A mistyped 0x address is caught.
The approvals check asks each built-in coin about 11 well-known apps; other coins and apps are not covered,
and the page says so. Taking an approval away happens in the person's own wallet, through the explorer.
Recovery phrases and private keys are refused in every field of every action and never stored.

## 5. Alerts
`coin-alert-sweep` checks waiting alerts against the shared board, about every ten minutes, and sends one
Concord notification. Off switch: `CONCORD_COIN_ALERTS=0`.

## 6. Connections
Finance: `cabinet-finance-handoff` keeps one crypto line up to date. It refuses when nothing has a price.

## 7. Registered but not shown
The older trading, swap, staking, recurring-buy, send, tax and NFT actions stay registered for their own tests
and stay off the page while money is off.

## 8. Not verified here
The live network and price services cannot be reached from the build machine. They are tested with stand-ins and
need one check on the live site: read a real wallet, check approvals, open a year chart.

## 9. Tests
`server/tests/crypto-cabinet.test.js`, `concord-frontend/tests/crypto-coincabinet.test.tsx`.
