# ADR 018: `@noble/hashes` as a direct server dependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-24                                     |
| Authors    | Crypto redesign (PR #3374)                     |
| Scope      | server runtime dependency                      |

## Context

Crypto lets a person watch a wallet by pasting its public address. An Ethereum
address carries its own spelling check: which letters are capitals depends on a
Keccak-256 hash of the address. Without that check, one mistyped letter means
someone quietly watches a stranger's wallet and believes the numbers are theirs.

## Decision

Declare **`@noble/hashes`** (MIT) in the server's `dependencies`.
`server/lib/coin-networks.js` is the only file that loads it, for one function,
`keccak_256`. The package was already installed as part of another package; this
makes our own use of it explicit, so it can't disappear when that one changes.

## Why not the alternatives

- **Node's own `crypto`:** it has SHA3-256, which pads its input differently from
  Keccak-256 and gives a different answer. Node doesn't offer Keccak.
- **Writing Keccak ourselves:** hash code is easy to get subtly wrong, and this
  one is widely used, audited and has no dependencies of its own.
- **`ethers` or `web3`:** large packages that can also sign and send. Crypto only
  reads, and should not carry code able to move money.

## Consequences

No new download for the server. Bitcoin, Solana and Sui addresses don't use it;
those are checked for their shape only.
