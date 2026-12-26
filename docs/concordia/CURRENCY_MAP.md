# Concordia currency map (CI-01)

The map of record is `server/lib/currency-map.js`; the human statement
with the full file classification is `docs/economy/CURRENCY_MAP.md`
(founder-confirmed 2026-11-14). This page is the Concordia-surface
reading of the same map — it decides nothing new.

## The boundary at Concordia surfaces

| Surface | Provenance | Currency |
|---|---|---|
| Quest/objective/achievement rewards, repair, death penalty, wagers | gameplay | **Sparks** |
| Hub NPC vendors (CI-03, `server/routes/npc-shop.js`) | npc_vendor | **Sparks** only — CC is never accepted |
| Game-made items (incl. Meshy/Tripo-class, which are not tradeable) | game_made_item | **Sparks** |
| Creator storefronts (CI-04), skill listings, user DTU sales | user_dtu_sale / creator_storefront | **Concord Coin**, record-only while money is off |
| Price-0 free listings | any | no currency leg — always valid |

Enforcement helper: `currencyForProvenance` / `currencyBoundaryDenial`
in `server/lib/currency-map.js`, pinned by
`server/tests/concordia-currency-provenance.test.js`. Unknown
provenance is refused, never defaulted. `concordia_credits` is the
retired legacy column — it is not Concord Coin and nothing new may
write it as if it were.

## Remainder, labelled (not decided here)

- **Q5** — `concordia_credits` vs the coin ledger: the map above is the
  founder-confirmed answer; moving actual balances is SB-36/SB-37's
  approved mapping script behind its own gate. **No live-DB migration**
  happens in CI-01 or anywhere in Batch 2, and no ledger shape changes.
- **Q6** — Sparks-vs-CC provenance boundary: settled for the surfaces
  above by provenance; any *new* surface with mixed provenance (auctions
  and mail COD are the known SPLIT cases, SB-34/SB-35) must declare its
  provenance per flow before it prices anything.
- Money stays off: Concord Coin legs are record-only (licence/intent +
  labelled cascade estimate) until Ramaj turns money on. Sparks legs
  (NPC vendors) are gameplay and already live-shaped.
