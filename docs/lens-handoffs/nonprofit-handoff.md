# Handoff — Nonprofit · The Giving Tree (lens 26 refinement)

Local archive stack only. **Not ready** until independent audit,
split PR, merge, deploy, and an independent live second walk pass
(desktop + fresh-load 390px). Payments are not open; this is a
record of giving.

- Stack: `feature/lens-figma-refine-archive`, base `b90837755`,
  built on Security head `6038bb5ea` (queue 25/50, checkpoint 25).
- Main moved to `cbec1ecb6` during the build; stack rebase is owed
  at split/landing — do not merge from this stack as-is.
- Approved look: The Giving Tree (daylight cream/leaf-green/
  bark-brown, apricot sole primary, branch-per-campaign, aggregate
  canopy, verbatim leaf caption, payments-not-open banner).
- Design packet in Git: `design/component-specs/nonprofit.md`,
  `design/concept-boards/nonprofit.svg`, `--cn-nonprofit-c1…c6`
  tokens. External design tools mirror this packet; they never gate.
- Inventory: 57 actions, 43 wired, 14 unsurfaced named in the
  footer and dossier §9 (board-covered lists/benches, ranked
  leaderboard and acknowledgment bench off by design).
- Hardening + contract changes: dossier §9. Named: acknowledgment
  bench claims nothing sent/queued; suggested amounts are the
  organiser's own (no invented defaults); team goals not invented;
  ticket-price records refuse; giving-page slugs globally unique;
  receipt messages match a recorded gift; annual year is UTC;
  plain refusal wording replaces raw codes.
- Ecosystem counted: Calendar grant/shift reminders confirmed +
  deduped; Files export/receipt/annual downloads verified and
  import deduped. Messages link-only; Events peer-to-peer internal.
- Proof (builder, exact final code): hardening pins failed 0/9
  before the cure; server 54/54 + depth 54/54; frontend 24/24;
  ESLint touched files 0 errors (7 frontend + 2 server warnings);
  populated TEST walk 24/24 including fresh-load 390 every room
  overflow 0 and zero page errors. Full typecheck CI-owed.
- Held: manifest/Home label pass, concept binary for the PR,
  giving-page toggles with no record fields (no fake switches),
  amounts carry no currency field, comm success needs a linked
  mailbox, very large exports may need splitting on import.

## Split instruction

One app per PR. Rebase the stack onto current main first, preserve
both sides on conflicts, re-run nonprofit server/frontend suites
and a live walk of affected rooms, include the approved concept
picture, and carry the held list into the PR body. No shared
menu/top bar/Home changes in this lens commit.
