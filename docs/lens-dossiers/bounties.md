# Bounties — lens dossier

## 1. What it is
The Commission Board (approved look 2026-12-22 18:24 ET, Tier 2): a bright
civic board — cream plaster, pale oak frame, printed cards, category tabs,
deep teal sole action. Rooms once: Open · Claimed · In review · Milestones ·
Disputes · My commissions. No masthead, no leaderboard, no face wall.

## 2. Money state
Money is OFF. "Rewards are not open yet — commissions and submissions are a
record here." No amounts, payout, stake, escrow or fees anywhere in the
board layer; amount-like fields are stripped server-side and never stored.
Acceptance and milestone confirmation are records, never payments.

## 3. State machine (server-confirmed only)
open → claimed (first confirmed claim wins; poster cannot claim own) →
in_review (claimant submission, versioned, originals kept) → claimed
(request changes, note required) or accepted (poster review, recorded as
poster review; claimant can never review own submission). Release returns
to open. Deadline passed = expired, never shown open, claim/submit refused.
Private commissions visible only to poster and claimant. Duplicate title
warns before posting. Counts reconcile: category and difficulty aggregates
each sum to the board total; room list states showing X of Y of board total;
submission counts state waiting / changes-requested / accepted basis.

## 4. Milestones and disputes
Milestones confirmed by the poster only (claimant cannot confirm own);
progress is confirmed/total. Disputes are a calm recorded thread between
poster and claimant; resolution is a recorded agreement with reason, never
a ruling, adjudication or enforcement claim.

## 5. Advisories
Security advisories come only from the GitHub Advisory Database via the
repos domain, source + published date on every row, honest unavailable
state. Drafting a commission from an advisory carries the GHSA id, URL and
published date; the server refuses invented advisory shapes.

## 6. Ecosystem
Projects: real handoff (`board-send-to-projects`) — commission → task in the
caller's "Commissions" project (or a chosen project), sourceLink
{product: bounties, id: commissionId, version: updatedAt}, re-send updates
the same task, never duplicates. Export JSON/CSV download with provenance,
no amount columns. Code / Messages / Files are links only and labelled as
such; nothing is sent from this board, submission links/hashes/files are
recorded as supplied and never claimed merged, passing or verified.

## 7. Unsurfaced macros (named, with reason)
Legacy reward substrate remains registered for its own tests but is not
surfaced while rewards are off: create/list/get/submit/review with rewardCc,
release-milestone payout, dispute arbitration rulings, leaderboard earnings,
my-activity earnedCc, and the autofix staking surface (legacy `bounty`
domain). Rewiring any of these is a money-on decision.

## 8. Product Standard classification
The Commission Board: REAL_WORKSPACE (manifest corrected from REAL_LIVE).
Server `bounties-commissionboard-honesty.test.js` (12 pins), frontend
`bounties-commissionboard.test.tsx` (3 pins), live walk 31/31 with labelled TEST data (two TEST users: post → claim →
submit v1 → request changes → resubmit v2 → dispute → recorded resolution →
milestone confirm → accept-record → Projects COM-1 verified in Projects UI,
re-send deduped → export JSON/CSV content-verified), fresh-load true-390
all six rooms overflow 0, server 120/120, frontend 34/34, ESLint 0 errors.
data incl. second-user claim, populated Projects handoff and fresh-load
390px. Not ready until merge/deploy + independent live second walk
(desktop + fresh true 390px).
