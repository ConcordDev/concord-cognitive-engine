# Bounties: lens dossier

## 1. What it is
The Commission Board (look approved 2026-12-22). People pin up work they need and
other people pick it up: a poster, a bug, a translation, an afternoon of work.
Rooms: Board, My commissions, Milestones, Disputes, Finished, Post a commission.
Cream plaster, an oak frame, printed cards with coloured tabs, deep teal for the
one main action. Rokkitt and Cabin. No leaderboard.

## 2. Money
Rewards are not open, and the page says so. Nothing on the board shows, stores,
holds or moves an amount. Accepting work is a record, never a payment. The older
reward, payout, leaderboard and staking actions stay registered for their own
tests and are not on any screen. Opening them is the owner's decision.

## 3. How a commission moves
Open, claimed, in review, finished. The poster picks one of two ways to hand it
over: first person to claim it, or the poster chooses from people who ask. The
worker hands in versions; the poster accepts or asks for changes in words. The
worker can give it back; the poster can take it back with a reason, or take the
notice down. One person holds five at most. Once somebody has it, only the date
can change, and they are told. A finished or removed notice can be posted again.

## 4. Who sees what
- "Everyone, signed in or not": the notice, its questions, its milestones and how
  many versions were handed in. This is what a visitor without an account gets
  (`docs/audits/GUEST_READ_AUDIT.md`).
- "Only people I invite": nobody else can find it.
- Files, handed-in work, the private words between the two people, the claim note
  and disagreements are for the poster and the worker only. Files are shared with
  the worker on claiming and stop being shared if the work goes back.

## 5. Disagreements
Either person can open one. It ends when both agree to the same words and the
same outcome, or when the person who opened it drops it. Concord does not rule.
Work cannot be accepted or handed in while one is open.

## 6. Connected apps
One server action each, used by the button and by an agent: `board-send-to-projects`
(a task in the person's own project, kept up to date) and `board-to-calendar`
(moves when the date moves, goes when the work ends). Notifications open the
commission they are about. Agents ask first before anything another person sees
(`server/lib/ask-first.js`). Reports go to the site's moderators; a notice can be
held, restored or removed there. The page's Export includes commissions.

## 7. Advisories
"Security advisories" reads GitHub's published list through the `repos` product,
only when asked. The advisory's number, link and date stay on the notice.

## 8. Reminders
`commission-nudges` tells people about a date coming up, a date passed, and work
waiting for an answer, once each. Off switch: `CONCORD_COMMISSION_NUDGES=0`.

## 9. Checks
`server/tests/bounties-commission-board.test.js`,
`concord-frontend/tests/bounties-lens-states.test.tsx`, and a two-person walk in a
real browser, desktop and phone, through every button.
