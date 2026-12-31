# Creator — Creator Studio v2 dossier

## 1. Identity and approved look

Fan Club v1 was picked 2026-12-22 17:35 ET, then rejected by maintainer
at 17:39 ET ("Shouldn't say fan club, more like creator studio…").
Final line in `~/workspace/lens-redesign/creator/APPROVED-LOOK.md`:
**"Creator Studio v2 approved look 2026-12-22 17:41 ET."** Concept:
`concept-creatorstudio-v2.webp` (held outside repo; include in the
later PR). Warm off-white/charcoal studio dashboard, amber sole
action, one primary per room. No pennant/felt/membership-card/pin
language from the rejected v1, no waveform (Voice owns that), no
masthead. Tabs once: Overview · Creations · Feedback · Sales ·
Public profile · Plan · Audience · Media kit.

## 2. Product job and standalone use

A creator checks on their work in one place: creations grid with
recorded counters and stage filters, fan feedback grouped
Praise/Requests/Questions with recorded replies, a sales record
with source per row, public-profile draft editor with
preview-as-visitor, a plan board Idea → Making → Scheduled →
Posted, audience snapshots by platform, and a media kit whose
every number carries source + date. Someone who never heard of
Concord can run their studio from it; Concord DTU counts are shown
as their own half, never blended into outside audience.

## 3. Data model, provenance, and legacy preservation

Existing `server/domains/creator.js` substrate kept whole:
platforms, content pipeline (idea/scripted/in_production/
scheduled/published; views/clicks/conversions/citations counters),
audience snapshots, legacy revenue entries, demographics segments,
membership tiers/subscriptions, payout ledger, publish queue,
comments, goals. Studio adds `studio-board/settings/revenue-add/
profile-save/profile-publish/comment-category/comment-reply/
media-kit/export/import/calendar` in the same domain file:
per-user default currency, draft/published profile, feedback
category, sales sourceKind + currency, transfer receipts. Legacy
revenue rows keep currency/sourceKind unstated and are totalled in
their own unstated row — never merged into a currency or half.
App-own files only: creator domain, CreatorStudio component,
tests, this dossier. No shared menu/top/Home/manifest/hooks; no
new font. Old creator panels (cascade, leaderboard, keep menu,
audience/calendar/comments/demographics/membership/payout/
performance/pipeline/revenue/scheduled/followers/listings/
overview/profile/report) remain in tree unmounted do-not-rewire;
their records are preserved and surfaced through the approved
rooms where the substrate supports it. Export carries provenance;
import dedupes creations by title, names rejected rows, counters
start at zero.

## 4. Honesty, privacy, and money boundaries

- Record only everywhere: "Payments are not open yet — this is a
  record, no money moves here." No buy/charge/withdraw/payout
  action exists. Sales totals are per currency with On Concord vs
  received-elsewhere-you-entered halves apart; there is no grand
  total across currencies and no $0.00 balance row.
- Supporters are recorded supporters: charging is not open, tier
  prices are stated prices not charges, no MRR claimed as income.
  Payout ledger is a record of money received elsewhere; Concord
  pays nothing out; "completed" means the user recorded it.
- Profile: draft is not published until publish is confirmed;
  dirty state is draft-vs-published comparison; preview-as-visitor
  shows only the published profile (honest empty state when
  nothing is published), never the draft dressed as live. Links
  https-only, refused otherwise. Timestamps are real saved/
  published times only.
- Feedback is recorded here (entered/imported); replies are
  recorded, not sent — send them where feedback came from.
  Category counts reconcile to total; showing X of Y exact.
- Audience is entered/imported dated snapshots; latest per
  platform, growth first-to-latest stated, "Nothing here is pulled
  live." Concord DTUs kept apart; no blended donut total. Segment
  shares are of the logged segment total, denominator stated.
- Counters (views/clicks/conversions/citations) move only when the
  creator records them; draft/scheduled counters are labelled
  records, not audience. No saves, sparkline history, or referrer
  share is invented — referral segments appear only from logged
  counts. Publish queue flips studio records only; nothing posts
  to outside platforms. Goals check against recorded numbers.
- Records are owner-scoped; isolation pinned server-side.

## 5. Ecosystem connections

Counted: Calendar scheduled post via existing
`calendar.events-create` dispatch — confirmed + deduped by
creation + date, receipt stored, stage moves to scheduled on
confirm; absent/failed dispatch is record-only and says nothing
was added; reminder only, nothing posts itself. Link-only,
labelled, not counted: Social, Marketplace shelf (nothing sold
here), Messages. Files via media-kit text + studio export
downloads, content-verified in the walk; import dedupe walked.

## 6. Unsurfaced and unbuilt, named

Royalty cascade + listings panels and `royalty-summary`
placeholder (echo only — never surfaced as earnings); leaderboard;
revenue chart/timeseries and mixed-currency dashboard/goal revenue
summaries (not shown — per-currency studio sales instead);
keep-menu DTU handoff panel; creator report; avatar/photo uploads
(no photo claimed); live platform analytics, saves, sparkline,
referrer shares without logged segments; sending feedback
replies; auto-posting to outside platforms; charging supporters,
payouts, withdraw/buy (record only); signed-out public profile
route; manifest label held for the Home pass; concept binary held
for the PR.

## 7. Verification

Pins: `server/tests/creator-studio-honesty.test.js`
(per-currency halves/no grand total, profile draft/publish/dirty/
https refusal, feedback categories/reply-not-sent, audience
latest/growth/nothing-live, media-kit source+date, export
provenance/import dedupe/counters-zero, Calendar confirm/dedupe/
impossible-date, isolation) plus checkpoint-10 standing pins
(strict non-string/over-long/boolean refusal atomic on content/
settings/revenue/profile, audience snapshot strict + identical
deduped, import cap/non-string rows reconciling to total,
Calendar stale-receipt heal exactly-one, generic export provider
own creations/sales/feedback/audience/profile once with supporter
identities excluded and raw state leg excluded). Frontend pins in
`creator-studio.test.tsx` incl. every call an inlineError spec;
panel suites green unmounted. Figma-refine pass (9/50): archetype
NEW "Studio Audience & Sales Record"; Figma section 09 gated on
Starter MCP limit (refused 2026-12-28 checkpoint-10, no retry) —
saved one-shot `~/workspace/lens-figma-refine/creator/figma-call1-creator.js`.
Archive f2eb3376e applied 3-way; main delta was a responsive
class in the replaced page header only. Proof exact final: server
creator suites 71/71, frontend related 16/16, live TEST walk
30/30 (sales halves, feedback reconcile, profile draft/publish,
audience dated, media-kit/export downloads verified, generic
export once, Calendar events-search count=1 total=1, fresh-load
true-390 every tab overflow 0, zero page errors), screenshots +
walk log in `~/workspace/lens-figma-refine/creator/`. Full tsc
CI-owed. Record only throughout.
Audit 7-10 pass 2 (2026-12-28): media kit published profile only
(draft name/bio never leak, absence named); legacy tier/payout/
content/revenue/queue/comment/demographic/goal/track paths share
strict guards (number-only money, enum bogus refuses, civil dates),
revenue-add preserves currency; import nested strict and every
export bucket (platforms/audience/revenue/comments/tiers/
subscriptions/profile-as-draft/settings) imported/deduped/rejected
by name; duplicate supporter rows count once in active/MRR/tier/
board/kit/export, same-date audience snapshot replaces and growth
collapses by date; profile featured ghost ids and bare https://
refused; generic export carries tier priceMonthly; Calendar
unverifiable receipt not confirmed. Fail-before pins 6 server.

## 8. Product Standard classification

**Not ready.** Local held build only. Readiness requires a later
push choice after the Home/stack clears, maintainer merge + deploy,
and an independent live second walk on desktop plus fresh-load
390px. Until then: built and proven locally, nothing more claimed.
