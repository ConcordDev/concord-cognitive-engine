# Lens dossier — Death Insurance (Inheritance)

Filed by B9 on the close of the lens's CB-1451 tickets (2026-11-29), in the
CB-1467 template. Sources: the W1 hand-walk of 2026-11-29 against
concord-os.org (Tester account) plus a follow-up mention-search probe the
same morning, the FIX-death-insurance-008 hand re-walk, and code read from
main 9ff75eadd2 (`server/domains/insurance.js` pact actions,
`concord-frontend/components/death-insurance/`).

## 1. Purpose

Write inheritance pacts: a user pledges a sparks (⚡) payout to named
beneficiaries against a premium schedule; pacts arm 24 hours after writing,
expire by duration, and pay out on the insured's death signal. The lens also
shows pacts the user is a beneficiary of, an inheritance graph, and payout
history — all on the platform's Concord Coin rails.

## 2. Layout map

Route `/lenses/death-insurance`. Views: Pacts · Payouts (plus the shell's
Export menu and System Status).

**Pacts view:**
- **Write Inheritance Pact** form (`PactWriter`, open by default; also a
  floating "Write a pact" button bottom-right and a "Write a pact" button
  under the beneficiary-of panel):
  - Beneficiary rows: "Beneficiary N" text field (placeholder "Search by
    name or @handle, or paste a user id") with a live suggestion dropdown
    driven by /api/social/mention-search (rows show display name + @handle;
    picking stores the user ID), Share % spinbutton (default 100),
    "Remove beneficiary" (disabled with one beneficiary), "Add
    beneficiary", "Split evenly".
  - Payout ⚡ spinbutton (default 500), Premium ⚡ spinbutton (default 50),
    Days spinbutton (default 30), Premium schedule select (Up-front single /
    Recurring weekly / Recurring monthly), "Auto-renew before expiry"
    checkbox (unchecked), "Require beneficiary acceptance" checkbox
    (checked).
  - "Write Pact" button — disabled until a beneficiary is entered; submits
    via lensRun('insurance', 'pact-write'). Rejections render as a red
    inline banner ("Failed: beneficiary_unresolved") plus a toast
    ("beneficiary unresolved").
- **Pacts You Wrote**: pact cards (`PactCard`) — pact id, status (e.g.
  REVOKED), payout, beneficiaries/shares, "Remove pact" control.
- **You Are a Beneficiary Of** (`BeneficiaryPactCard` list): "No data yet."
  in the empty state.
- **Inheritance graph** (`InheritanceGraph`): nodes like "You insure
  <name> · 100% · revoked" — display-only; clicking a node does nothing.
- **Notifications**: "No notifications — nothing expiring or due." in the
  empty state.

**Payouts view:** "Payout History — PAID OUT (YOURS) 0⚡, INHERITED
(YOURS) 0⚡, No pacts have fired yet." in the empty state.

**Export** (shell menu): "Export as JSON — Full DTU bundle" / "Export as
CSV — Tabular data"; in the empty state the dialog states verbatim:
"Nothing to export yet. This menu exports saved lens items, and there are
none here. Records kept in this lens's own panels aren't included in this
export yet, so nothing was downloaded."

## 3. Data

Served by the insurance server domain — the frontend calls
`lensRun('insurance', 'pact-write' | 'pact-list' | …)` → POST /api/lens/run
(`server/domains/insurance.js`). People search: GET
/api/social/mention-search?q=&limit= (returns {userId, username,
displayName, avatar, isFollowing, isFollower}).

- Pact: {id (pct_…), insuredUserId, beneficiaries[{userId, sharePct}],
  payoutSparks, premiumSparks, premiumFrequency: upfront|weekly|monthly,
  autoRenew, requireHandshake, writtenAt, durationDays, expiresAt, armsAt
  (writtenAt + 24 h anti-abuse guard), status: active|revoked|…, renewCount,
  premiumPaidSparks, nextPremiumDueAt}. Stored in a per-writer bucket in
  the insurance lens state (PACT_CAP per writer).
- Resolution: beneficiaries are user IDs, checked against the users table;
  unknown → {ok:false, error:"beneficiary_unresolved"}. Guards: self-pact
  blocked BEFORE resolution ("self_pact_blocked: beneficiary cannot equal
  insured"), payout/premium must be > 0, duration ≥ 1 day.
- Fixture state on the walked account: four pre-existing REVOKED pacts
  (100⚡ each) render in Pacts You Wrote.

## 4. Core actions

1. **Write a pact to a real person** — WORKING up to the guards: the
   people picker resolves real users live (probe 2026-11-29: query "test"
   returned 6 real users and the dropdown rendered them; picking stores
   the ID the server accepts). A completed cross-user pact was not
   demonstrated in the walk (no second account was written to).
2. **Be protected from bad pacts** — WORKING [FIX-death-insurance-001]:
   nonexistent beneficiary rejected with "Failed: beneficiary_unresolved"
   + toast, nothing created; the writer's own pasted ID resolved and was
   refused by the self-pact rule, proving resolution is genuine.
3. **See your position** — WORKING: Pacts You Wrote lists the four fixture
   pacts with status; Beneficiary Of and Payouts render honest empty
   states.
4. **Export** — WORKING [NT-death-insurance-export_nothing-115]: with
   nothing exportable the dialog says so plainly and downloads nothing —
   no empty file, no error.

## 5. Check specs

Walker check specs (WALK_CHECKS.md format) for this lens's CB-1451 tickets
are filed in B9's CB-1451 record: `~/workspace/cb1451/w1-results.jsonl`
(ids CS-death-insurance-*). The FIX-death-insurance-008 re-walk (console/
network cleanliness on load + the 390×844 floating-button check) is filed
as an addendum to the same record.

## 6. Known gaps

- FIX-death-insurance-008 (audit, ex-B2 FIXED_PENDING_VERIFY, NOT_ATTEMPTED
  in the rerun) — hand re-walked 2026-11-29, SPLIT verdict: (a) the
  console-errors-on-load half is VERIFIED CLEAR — the 2026-11-09 finding
  (/api/lens/run 422 + 400s, social-post 404s) does not reproduce: clean
  load, no error banners, zero failed requests on the in-lens activity
  record, Payouts round-trip clean. (b) The 390×844 floating-button half
  is NOT directly verified: this seat's browser toolset has no viewport
  resize and zoom is inert in the environment. Code premise leans fixed —
  the shell CTA (NorthStarFrame) already carries the fleet fix for this
  exact defect class (offset beside the Help launcher; icon-only below
  sm, per FIX-achievements-004 / FIX-deities-007) and at desktop width the
  form's bottom fields are fully clear — but the exact phone-width
  form-bottom scroll position stays NEEDS_HUMAN for a 30-second
  phone-width confirmation rather than a claimed pass.
- Free-text beneficiary entry that matches nobody submits and fails
  server-side; the form does not force a picker selection first (the
  failure is honest and specific, but a step a redesign could remove).
- Inheritance-graph nodes are not interactive — unclear whether by design.
- The shell Export dialog's Close button was unclickable in the walk
  (covered); Escape closes it — shared shell behaviour, not this lens.
- Death-insurance building was paused by founder directive 2026-11-11;
  this dossier records verification state only.

## 7. Redesign notes

No visual decisions here — look and feel are the founder's call. What is
clunky or confusing, functionally:

- The trust-critical moment is beneficiary resolution: whether a typed
  name has actually resolved to a real person should be unmistakable
  before Write Pact submits (today free text can submit unresolved and
  fail server-side).
- The same pact machinery surfaces inside the Insurance lens (Pacts mode);
  the two entry points should stay one system, not diverge.
- The floating "Write a pact" button duplicates a form that is already
  open by default at the top of the same view — on a 390px screen it
  competes with the form it summons (see the 008 re-walk).

## 8. Since 2026-12-24: the Sealed Envelope

Sections 1 to 7 describe the page this replaced. Death Insurance is now a record a
person keeps for the people they leave behind. Nothing is sold, priced or advised,
and it is not a will. The older pact actions stay registered for their own tests
and are not on any screen. Opening them is the owner's decision.

**Rooms.** Plan (the envelope and how it opens), Beneficiaries, Documents, Wishes,
Keepers and review, Kept for others.

**How it opens.** Concord cannot know that somebody has died, so a person says so.
1. The owner asks up to five keepers by username. A keeper has to say yes, and sees
   nothing inside until it opens.
2. A keeper says the owner has died. With several keepers, the owner chose whether
   one is enough or all must say so.
3. The owner is told at once: bell, phone notification, and email when the server
   sends email. Then a wait of 14, 30, 60 or 90 days, with more reminders.
4. "I am here" stops it at any time, and closes it again if it had opened.
5. If the owner's account is used from a browser or the app during the wait, it
   stays sealed until a keeper explains who was using it, then waits 7 more days.
   (`noteOwnerSeen`, called where `server.js` signs a request in. An agent's key
   does not count.)

**Who sees what once it is open.** Keepers: people, contacts, papers and their files.
Each letter: only the people it is addressed to who have an account. A letter for
someone without one goes to the keepers to pass on.

**Letters** are locked with AES-256-GCM (`server/lib/sealed-envelope-crypto.js`) and
tied to their own envelope. Five versions are kept. Their words are never in a list,
the history, a notification or an email.

**Operator.** Set `CONCORD_ENVELOPE_ENCRYPTION_KEY` to a long random value and back it
up apart from the database. Without it letters cannot be written, and the page says
so; the rest works. If it is lost or changed, letters already sealed cannot be read.
`CONCORD_ENVELOPE_DAYS=0` stops the hourly check; nothing opens on its own then,
though a page view still moves an envelope whose wait is over.

**Connected apps.** "Bring them in" lists policies from Insurance and the current will
from Inheritance. The review day goes on Calendar and follows changes. Agents use the
same actions and ask first before anything another person sees, before opening a
letter, and before "I am here" (`server/lib/ask-first.js`). Closing an account removes
its envelope and files, and steps that person down as a keeper.

**Saved** in `insLens.envelopes`, so it is in the Insurance record store and export.

**Checks.** `server/tests/death-insurance-sealed-envelope.test.js`,
`concord-frontend/tests/death-insurance-lens-states.test.tsx`, and a three-person walk
in a real browser, desktop and phone, with the server's clock moved past the wait.
