# Lens dossier — Nonprofit

## 1. Purpose
Nonprofit is the organiser's record of giving: campaigns, donor CRM
with gifts/pledges/messages, giving pages, grants with report dates,
volunteers and shifts, peer-to-peer events/teams, receipts and
thank-yous, and ProPublica/IRS Form 990 research. Payments are not
open — amounts record giving received elsewhere, no money moves
here, no checkout, ticket sale, card charge or payout exists.

## 2. Layout map
The Giving Tree (approved 2026-12-22): bright
daylight cream/leaf-green/bark-brown, apricot sole primary. Rooms
once: Campaigns · Donors · Giving page · Grants · Volunteers ·
Receipts.

- **Campaigns** — aggregate campaign list (5 + "+N more — search to
  narrow", raised/goal/one %/deadline/status words), centre tree
  (branch per campaign, canopy density from recorded donations in
  aggregate, leaf caption verbatim), donors aggregate with primary
  segments summing to total + retention basis, giving-page designer
  summary, grants/volunteers/receipts summaries, plant campaign,
  record confirmed donation, status/goal/pace bench, events &
  peer-to-peer teams aggregate (no leaderboard), export/import.
- **Donors** — donor records (contact private, no donor wall),
  search, primary segment + overlapping tags, gift log with optional
  campaign link, giving history, pledge records with offline
  installment recording (card/processor refused), message
  compose-preview/send via linked Gmail with not-sent reasons and
  comm log, retention bench, arm/confirm delete with cascade copy.
- **Giving page** — draft/publish lifecycle, phone preview with
  disabled Give (preview — payments not open), editable headline/
  story/goal/suggested amounts, public-page check
  (`acceptsOnlinePayments: false`, no donor identities), record page
  gift received elsewhere (published pages only).
- **Grants** — grant records prospect→closed, report due state in
  words (overdue/due soon/upcoming/on track/closed/no date),
  deliverables check-off, metrics target/actual, reporting bench,
  Calendar report reminder confirmed + deduped, ProPublica search +
  EIN lookup sourced-or-plain-unavailable.
- **Volunteers** — sign-up, role aggregate (distinct sign-ups,
  shifts, logged hours), shift schedule, Calendar shift reminder
  confirmed + deduped, log hours (time given, never cash), match
  bench on stated skills/availability/program need, search.
- **Receipts** — queue axes reconciling to donor gifts
  (ready+issued, pending+acknowledged), issue/re-download receipt
  JSON (no tax-treatment representation), thank-you sweep
  (ack flips only on accepted Gmail delivery), annual statement
  download (recorded total, no tax claim).

## 3. Data
Server domain `nonprofit` (`server/domains/nonprofit.js`), per-user
state: campaigns (embedded donations), donors (gifts/comms/pledges),
donationPages, volunteers (shifts), events (teams), plus Giving Tree
grants and Calendar receipts. `givingtree-board` derives counts,
mutually exclusive primary donor segments, retention (rate null
without prior-year recorded donors), role aggregates, grant due
states and the receipt queue server-side; anonymous viewers get an
empty signed-out board. Campaign, donor, giving-page and event
totals are separate bases that may overlap and are never summed.
Export is `concord-givingtree` JSON with provenance warning that
donor contact details and comm log travel with the file; import
validates the whole file (campaign donations included) before
filing, dedupes as a multiset match on the whole projected record
(distinct same-signature rows all file; exact re-import adds
nothing) with donor-id remap, and a frozen filing bucket refuses
the whole import with nothing filed in any section. External facts:
ProPublica Nonprofit Explorer / IRS Form 990 (search + EIN filings),
plain-unavailable with sanitised errors when unreachable.

## 4. Core actions
Walked populated end-to-end in one TEST account on the VM dev server
(exact-final rewalk after second polish): empty honest tree →
campaign plant → $250 named + $50 anonymous donations ($300/30%) →
pace bench refuses young-campaign projection → donor Ana + prospect
→ $100 gift linked to campaign (campaign basis $400, donor basis
separate, segments sum 2/2, retention no basis) → $20 pledge +
offline check installment ($120 donor total, no charge) → message
preview + send not-sent (no email) ack pending → event/team/$75
team gift aggregate → giving page draft/preview-disabled/publish/
public check payments-off/$25 recorded gift → grant reporting due
soon, deliverables completed, reporting bench, Calendar confirmed +
deduped → ProPublica search + EIN sourced filings → volunteer
sign-up/shift/Calendar deduped/3 hrs logged/role aggregate/match
bench 100% stated inputs → receipt queue reconcile, thank-you sweep
0 sent/1 not sent, receipt + annual downloads content-verified
($120, 2 gifts, no tax claim) → export verified (4,677 bytes) →
import deduped counts unchanged → fresh-load true-390 every room
overflow 0 → zero page errors. 24/24.

## 5. Check specs
- `server/tests/nonprofit-givingtree-honesty.test.js` — board counts
  reconcile across bases, primary segments sum, retention null
  without prior basis, receipt/thank-you axes, grant due/overdue/
  deliverable progress, money-off refusals (unpublished page give,
  pledge card charge), public page payments-off/no identities,
  receipt no-tax-claim, export/import dedupe + anon refusal,
  Calendar grant/shift confirmed + deduped with real dispatch shape.
- `concord-frontend/tests/nonprofit-givingtree.test.tsx` — rooms
  once, payments banner + leaf caption, segment/receipt reconciled
  text, retention no-basis, no concept inventions, preview Give
  disabled/no card fields, publish dispatch, board failure alert +
  working Retry.
- Existing suites kept green: server campaign/domain parity,
  set-007-009-012 (009/012 re-pinned to the Giving Tree shell/Gmail
  route), depth behaviour; frontend explorer/honesty/coverage,
  delete-confirm, a11y-names, slice-b6.

## 6. Known gaps
- Giving-page Recurring/Anonymous/Peer-to-peer toggles held: no such
  fields on the page record, so no fake switches. Old
  Overview/Workbench/Campaigns/Analysis/Explorer panels unmounted;
  records preserved in the same per-user state.
- `send-acknowledgment` (claims queued, sends nothing) and ranked
  `p2p-leaderboard` unsurfaced by design. Artifact benches
  `view-giving-history`/`grant-deadline-check`/`impact-report` and
  list/dashboard macros are covered by the board; the dashboard
  recurring-donor count's double-count basis is not presented.
- Amounts have no currency field; shown as recorded, no conversion/
  fee/processing. Volunteer dollar-value estimate not shown (assumed
  rate); hours only. Pledge next-due is fixed-day record arithmetic,
  not billing. Annual statement year uses local calendar year of
  gift date. Export can exceed the ~10k lens-input cap for very
  large trees; import of a large export may need splitting.
- Comm/thank-you success needs the user's linked Gmail; ProPublica
  needs server egress — both plain/sanitised on refusal. Manifest/
  Home label and concept binary held for the PR/Home pass. Full
  typecheck not claimed.

## 7. Redesign notes
Identity distinct from Security Night Watch Desk (daylight tree, no
dark desk/log/lamp) and from Database/Government cream registers
(living canopy hero, aggregate leaves). Concept inventions,
overlapping segment basis and receipt-count contradiction not
reproduced — see build critique. Walk-caught fixes: grant
deliverable label shape, flat bench dispatch shapes, pace-projection
guard, deliverable checkbox async state, delete arm/confirm parity,
Gmail connect route, canopy distribution. Second polish then
exact-final rewalk.

## 8. Product Standard classification
Standalone shelf product: a person who never heard of Concord can
run a small nonprofit's giving records — campaigns, donors, pages,
grants, volunteers, receipts — with reconciled bases and honest
payments-off state. Ecosystem: Calendar grant/shift reminders
confirmed + deduped and Files giving-tree export
download-verified/import-deduped are counted; Messages donors is
link-only (donor email sends only through linked Gmail in Donors),
Events peer-to-peer is the internal team surface. Money: off —
record only, no buying/selling/payouts/fees. Readiness: Not ready
until a later push choice after Home/stack clears,
merge/deploy, and an independent live second walk on desktop +
fresh-load 390px.

## 9. Inventory and hardening (lens 26 refinement)
57 actions; the Giving Tree wires 43. Unsurfaced 14, named in the
footer: campaign-list, comm-log, donation-page-list, donor-list,
donor-segment, event-list, grant-deadline-check, impact-report,
nonprofit-dashboard, p2p-leaderboard, pledge-list,
send-acknowledgment, view-giving-history, volunteer-list (the board
carries these records; the ranked leaderboard and the
acknowledgment bench stay off by design — the bench now claims
nothing sent or queued).
Hardening: placeholder identities (anon/anonymous/guest, any case,
spacing or zero-width spelling, non-string ids, and trim-alias ids
with surrounding whitespace) never read or write a per-user bucket —
legacy placeholder rows are unreachable, signed-out board/lists are
empty, and stateful actions whose names are not write-shaped refuse
too; strict no-coercion inputs (non-string/over-long text, string
numbers, negative or fractional-cent amounts, enum defaults,
rollover dates, header newlines, cover-image schemes/credentials,
processor gift methods all refuse); updates validate before
mutating, so a refused campaign/donor/page/grant/pledge update
changes nothing; board/list/export/public-page project typed
allowlists (legacy extra fields and malformed rows never travel or
throw) and every total derives from records, never a stored
raised/totalHours figure; giving-page slugs are unique across
organisers so the public address is never ambiguous, and suggested
amounts are the organiser's own with no invented defaults (contract
change named, depth pin updated); team goals are not invented;
ticket-price records refuse while payments are closed; receipt
messages must match a recorded gift; calendar and thank-you sweep
claim before any await so parallel calls file/send once, with the
claim released on failure; the calendar receipt key carries the
reminder date, so a moved grant/shift date files a new reminder
and names the earlier one instead of deduping onto a stale date;
import validates and projects the whole file before filing,
reconciles added/skipped, refuses over-cap files whole, and skips
a page whose slug is owned elsewhere rather than filing it
ambiguous; frozen/sealed/non-writable nested rows and buckets
refuse plainly before any mutation or mail delivery, so no gift,
pledge installment, comm log or import partially files; accessor
nested buckets (ephemeral or stable getters, inherited buckets)
refuse too — a nested bucket must provably be the row's stored
bucket, re-reading as the identical array, and every filed record
is verified stored; the comm/thank-you log entry and the calendar
receipt are reserved before the async delivery/dispatch (comm
status "sending", calendar ":pending" receipt) and flipped/
finalised in place on confirmation, so a freeze during delivery
leaves an honest logged state — never a false "nothing changed",
never a duplicate on retry (an unconfirmed sending log or pending
receipt blocks a blind resend/re-dispatch and is named as such);
stored state is plain data only — proxy rows/buckets and
non-plain buckets refuse before mutation or mail, reads snapshot
stored buckets through descriptors, filings use intrinsic array
operations verified against independent stored state, import
refuses whole into a non-plain section bucket (no false added
counts, no partial filing) and remaps comm giftIds through
regenerated gift ids so imported sending thank-you coverage
survives; reserves are re-verified against the current bucket
after async delivery/dispatch — a swapped bucket or deleted
reservation re-files honestly as sending/pending, and the
in-process outcome registry is consulted on every retry whether
or not the reservation survived; deletes resolve record identity
to the stored index (a sparse bucket's compacted snapshot index
never splices the wrong row, calendar clearPending included);
donor-delete verifies removal by record identity and id/record
counts, so legacy duplicate-id twins delete one row honestly; its
cascade plan walks campaign, giving-page and event-team credits
with the raw donors section/entry and cascade top-level sections
and their buckets proven plain before planning or any
normalisation (a present non-Map section, non-array entry or
non-plain bucket refuses intact rather than hiding a basis, an
accessor section refuses with its getter uncalled, an absent
donors basis refuses donor-not-found with nothing materialised),
credit
donorId read through the own data descriptor only (accessor
donorId refuses before mutation, data target cascades on every
basis — non-plain credit rows included — absent/unrelated kept,
stored page/team raised reconciled), leaving no orphan credit,
any failure rolls back donor and cascade together, and a
non-spliceable bucket
(non-writable/non-configurable index) refuses before mutation
instead of partially splicing under a nothing-changed refusal;
reserves re-verify against the current donor row re-read by
stable id from state after delivery, and the disturbed registry
is keyed by user+donor id, not row object; scalar fields project
through own data descriptors (accessor identity/contact/coverage
fields project absent and refuse/block named before mail — mail
goes only to the stored address shown, accessor giftIds never
resend); thank-you giftIds coverage is carried whole and deduped
on export/import (no 500 truncation), snapshotted intrinsically
through descriptors (a proxy lying filter cannot erase it), and
a deduped re-import repairs lost giftIds/auto coverage onto the
stored twin or refuses whole; legacy
cover-image URLs with embedded credentials project as null on
board, export and the public page; a complete campaign refuses
donor-gift-log links (by id or unique name) as well as
donation-log; null-id legacy donors/volunteers count distinct
per row in retention and role sign-ups; the public slug lookup
skips malformed published twins and serves the valid page; a
cancelled pledge cannot be updated or reactivated, and the
retention/match benches claim no rate/score without a basis
(contract change named, depth pin updated); campaign-create
validates and honours a stated status instead of ignoring it; external lookup failures are plain and
sanitised; inlineError everywhere with humanised refusals;
dirty-form guard. Contract changes named: send-acknowledgment
acknowledged/queued true → false with nothing-sent copy (depth pins
updated), suggested-amount defaults removed (depth pin updated),
annual statement year is UTC.
