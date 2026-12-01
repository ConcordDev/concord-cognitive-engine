# Lens dossier — Ledger

Filed under CB-1467 with the lens's CB-1451 fixes (FIX-ledger-001 ·
FIX-ledger-002), hand-walked live on concord-os.org 2026-11-29 (Tester
session, build lineage 9ff75eadd2). Ships in the same PR as the fixes.

## 1. Purpose

The Ledger lens is the analytical overlay that surfaces the economy flows
the Curtain hides: who funds both sides of a war (managed parity) and which
rescue loans hold collateral hostage (extraction liens). It is read-only by
design — an audit surface over the world books, not a place to move money.

## 2. Layout map

Frame: LensShell + NorthStarFrame — crumb "Concordia world ledger (game
world)"; subtitle "Concordia game-world economy. Faction funding and
extraction liens, read from the world books."

- **"Re-read the books"** (floating CTA, `data-testid="north-star-cta"`,
  BookOpen icon; title "Re-run the anomaly audit for \<world\>") — re-runs
  `ledger.anomalies` for the selected world. After the FIX-ledger-002 fix
  it also posts a visible re-read note (see below). Disabled while loading.
- **Workspace controls** (`role="group"`, aria-label "Ledger controls"):
  - **"World to audit"** (`select`, aria-label "World to audit") — worlds:
    sere · concordia-hub · tunya, plus any watched worlds. Selection is
    persisted in the URL (`?world=`) so a reload keeps it.
  - **Refresh** (button) — same re-read as the CTA; after the fix, also
    posts the re-read note.
  - **Watch/Unwatch this world** (button, `aria-pressed`) — persists the
    world on the lens watchlist.
  - **Export JSON** / **Export CSV** (buttons) — download the surfaced
    flows as a file; disabled when no flows are on record.
  - **Show/Hide global pulse** (button, `aria-pressed`) — toggles the
    Global flow pulse panel.
- **Re-read note** (`role="status"`, `aria-live="polite"`,
  `data-testid="reread-note"`; added by the FIX-ledger-002 fix) — "Re-read
  the books for \<world\> — N anomalous flows on record · \<time\>", shown
  after a manual re-read.
- **Global flow pulse** (panel) — platform-wide ledger totals by type
  (count + summed total per type), labelled in-panel as platform-wide, not
  world-scoped. Loading "Reading the ledger…"; error state with Retry.
- **Faction dossier** (`data-testid="faction-dossier"`) — opens when a
  funder, faction, creditor, or debtor name is clicked. Heading "Dossier —
  \<id\>"; **Close** button; after the FIX-ledger-002 fix, Escape also
  closes it and focus returns to the invoking button. Fields: Treasury ·
  Funded by · Liens against · Funds · Liens held · Funded treasuries
  (added by the FIX-ledger-001 fix). Loading "Following the money…";
  error state with Retry.
- **Watchlist line** (`data-testid="watchlist"`) — "Watching: \<worlds\>",
  shown when the watchlist is non-empty.
- **States**: Loading — "Reading the books…" (`role="status"`). Error —
  alert "Couldn't read the ledger for \<world\>" with the reason and a
  **Retry** button. Empty — "No anomalous flows surfaced for \<world\>. The
  record looks clean. (That is usually a sign you have not looked hard
  enough.)"
- **Managed parity** (`data-testid="managed-parity"`) — heading "Managed
  parity — wars funded on both sides (N)". Each row: the funder name as a
  button (opens its dossier), "funds both", each funded faction as a
  button (opens its dossier), and the detail line (e.g. "the_tessera funds
  both dovrane and keshar — the war is kept lit because resolution ends
  the revenue.").
- **Extraction liens** (`data-testid="extraction-liens"`) — heading
  "Extraction liens — rescue as acquisition (N)". Each row: creditor
  button (dossier), "holds a lien over", debtor button (dossier), amount
  and collateral when present, and the detail line.

## 3. Data

All reads go through lens macros (POST via `lensRun`); the lens itself
writes no DTUs.

- `ledger.anomalies { worldId }` → `{ ok, worldId, managedParity[],
  extractionLiens[], total }`, aggregated server-side from the
  `faction_funding` (active rows) and `extraction_loans` (status='active')
  tables. ManagedParity rows: `{ funder, fundsBothSidesOf[], detail }`.
  Lien rows: `{ creditor, debtor{kind,id}, amount, collateral, dueAt,
  detail }`.
- `ledger.faction_economy { worldId, factionId }` → `{ ok, factionId,
  treasury, fundedBy[], liensAgainst[], funds[], liensHeld[],
  fundedTreasuries[] }`. Treasury comes from the `realms` table (factions
  only — a funder holds no realm treasury); fundedBy/liensAgainst read the
  funding/loan tables from the faction's side; funds/liensHeld/
  fundedTreasuries read them from the funder/creditor side.
- `ledger.flow_summary { limit }` → `{ ok, byType[{type, n, total}] }`
  from the `economy_ledger` table (no per-row world id — platform-wide).
- The one write: the watchlist, stored as lens data (`ledger` /
  `watchlist` collection, item data `{ worldId }`) via the shared
  useLensData substrate.
- Exports are assembled in the browser from the anomalies result
  (JSON verbatim; CSV via the lens's `toCsv`) and downloaded as
  `ledger-<world>.json` / `ledger-<world>.csv`.
- Real data, world sere: one active parity row (the_tessera funding
  dovrane + keshar, seeded and maintained by the tessera-parity
  heartbeat); realm treasuries exist per faction; extraction loans vary
  with world state.

## 4. Core actions

1. **Audit a world's hidden flows** (pick a world, read the parity and
   lien rows) — WORKING. Live 2026-11-29: sere shows the managed-parity
   row verbatim with the funder and both funded factions; the world
   selection round-trips through the URL.
2. **Open a funder/faction dossier and read its economy** — FAILING on
   the funder's treasury side (FIX-ledger-001): live, the the_tessera
   dossier lists Funds dovrane/keshar but Treasury "unknown" and Funded
   by / Liens against "none on record". Fix stacked in this PR (funded
   factions' treasuries surfaced; funder treasury honestly labelled).
3. **Re-read the books** — FAILING on feedback (FIX-ledger-002): live,
   repeated clicks produced no popup, toast, or visible change when the
   books were unchanged. Fix stacked in this PR (visible re-read note
   with world, flow count, and time).
4. **Close the dossier from the keyboard (Escape)** — FAILING
   (FIX-ledger-002): live, Escape left the dossier open; only its Close
   button dismissed it. Fix stacked in this PR (Escape closes; focus
   returns to the invoking control).
5. **Export the surfaced flows (JSON/CSV)** — WORKING on the rerun
   record (the CB-1422 rerun smoke marked ledger export PASS, 2026-11-27;
   the hand-walk did not re-click it). The lens's export is client-side
   and carries exactly the rows on screen.

## 5. Check specs

- `CS-ledger-fix-ledger-001` — dossier from the managed-parity funder row
  shows the parity flow AND the funded factions' treasuries (not a
  blanket "unknown").
- `CS-ledger-fix-ledger-002` — Escape closes the dossier with focus
  returned; a manual re-read leaves visible evidence; at 390px the
  floating CTA does not overlap the parity card.
  (WALK_CHECKS.md format; filed with the CB-1451 hand-walk record,
  2026-11-29.)

## 6. Known gaps

- FIX-ledger-001 / FIX-ledger-002 fixes are stacked locally and ship in
  this PR; both tickets stay IN_PROGRESS until the shipped build passes
  the re-walk against the check specs above.
- The mobile leg of FIX-ledger-002 (floating CTA vs the parity card at
  390×844) is NOT RUN: this seat's browser window could not be resized.
  The CTA is `position: fixed` in the shared NorthStarFrame (icon-only
  below sm; two prior obstruction fixes of record), so it overlays
  scrolled content by construction; whether it blocks the parity card at
  390px settles on the re-walk's real mobile pass, not from this desk.
- For a top-of-chain funder, "Funded by: none on record" and "Liens
  against: none on record" are true but read identically to missing
  data; the funded-treasuries block (this PR) is the mitigation, not a
  full answer.
- The watchlist write path was not exercised in the 2026-11-29 hand-walk.
- Worlds other than sere were not walked; concordia-hub and tunya are
  expected to read as clean/empty, which the empty state covers.

## 7. Redesign notes

(No visual decisions — Ramaj decides look and feel.)

- The dossier opens inline above the sections and pushes the rows down;
  comparing two factions means close-and-reopen serially. A reader
  following money up a chain (funder → faction → its funder) loses the
  chain context each hop.
- "Re-read the books" (floating CTA) and "Refresh" (controls row) are
  the same action under two names in two places; the duplication already
  confused one ticket record into expecting a popup from the CTA.
- The empty state's joke ("…a sign you have not looked hard enough")
  lands oddly in worlds that are genuinely clean — it implies a missed
  flow where none exists.
- The global pulse is platform-wide while everything else on the page is
  world-scoped; despite its in-panel label it is easy to misread as the
  selected world's totals.
