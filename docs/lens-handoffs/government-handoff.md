# Handoff — Government · The Town Clerk's Vault

One app per PR. **Not ready** until merge/deploy and an
independent live second walk passes (desktop + fresh-load
390px). Record only.

- Lens: Government (23/50 in the archive refinement queue)
- Approved look: The Town Clerk's Vault (approved concept,
  2026-12-22). Concept picture is not in this branch — attach
  it to the PR so the finish can be matched against it.
- Dossier: `docs/lens-dossiers/government.md` (§9 is this pass:
  inventory, hardening, contract updates, unsurfaced actions).
- Design packet: `design/component-specs/government.md`,
  `design/concept-boards/government.svg` (illustrative),
  `--cn-government-c1…c6` design tokens.

## What this change is

Rooms once: Oversight · Congress · 311/Permits · Case Files ·
Open Data. Bound register spread (index of record books +
ruled case register), stamp chips derived server-side from real
practice-record status, queue counts reconciling to the
register total, SANDBOX + "LOGGED — practice copy" stamps.

Practice space — not an official government site; nothing is
filed with any agency. 311 is prepare-only, FOIA draft-only,
voter record practice-only (name/address/date-of-birth never on
board or export), permits/inspections/fines/meetings/documents
are practice copies, offline fee recording charges no card,
online payments are not offered (record only, ledger read-only),
typed document signature is a fingerprint record not a legal
e-signature, notification subscriptions record preference only,
advocacy recording sends nothing. External feeds
(representatives/bills, federal spending, weather alerts,
elections/polling, open datasets) are sourced or plainly
unavailable — never invented, and errors never echo operator
configuration or raw upstream detail.

Hardening in this pass: signed-out/anon identities never read
per-user records (legacy anonymous bucket unreachable);
allowlist projection on board/export (nested arrays projected
field-by-field) and allowlist validation on import (secrets and
extra fields never travel, over-cap imports refuse instead of
truncating, paid/approved/issued/signed/minutes stamps downgrade
— never minted from a file edit); strict no-coercion
inputs (coordinates, amounts, ISO calendar dates, enums);
terminal records cannot change state; bench calculators refuse
fabricated defaults; refund records only on payment-processor
proof. Contract updates are named in dossier §9.

## Held / unbuilt

- Manifest/Home label and approved fonts (Home pass).
- Online payment checkout/intent/confirm/refund UI (record only).
- Pin-drop map reporter; old case-file artifact registers and
  bench calculators unsurfaced, records preserved (dossier §9).
- Notification sending (preference recording only).
- External success paths depend on operator configuration;
  unconfigured/unreachable states are plain and walked.

No shared menu/top bar/Home/manifest changes. No new font
(existing serif/sans/mono stacks).
