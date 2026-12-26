# F5 Town Square — independent re-audit 3 (Pass 3 defects + fresh)

**Verdict: trust it — small Pass 4, then F6. Not quite generational
yet; nothing HIGH, no private leak.** All four audit-2 defect
classes closed as claimed. Fresh probes found the truncation class
at one more address: a citizen whose newest runs are unavailable
(private/deleted outputs — an expected state) has every older
verified story unreachable behind empty show-more pages, while the
panel says none of them can be opened any more. Plus a corrupt-row
count mismatch on orphan votes. F4's cap was link-filter only;
these loop once more.

Worktree clean at `bc653c9ffa` before and after; probes scratch
only (`f5-audit3-tmp/probe.mjs`), in-memory DBs, workspace TMPDIR.
No push/PR/merge/deploy/Tailscale/deletion. Money off, local held,
not merged/deployed/live.

## Reruns exact

- Server touched **98/98** single run from `server/` (town 23,
  council-engine, councils-sit-when-asked, council-petition-effects,
  domain-logic-council-votes, autonomy-proof-run,
  conkay-lab-notebook). Note: running from repo root fails the
  cross-process pin on `better-sqlite3` resolution — invocation
  cwd, not product.
- Frontend **16/16** (panel 9, CouncilPanel 2, society-lens-states 5).
- ESLint changed server + frontend files clean.
- Pass-3 diff 5 files +191/−25, cumulative 13 files +2,640/−56
  exact; `f5.patch` 165,229 B sha256 `7f40845c…f9aa7`,
  `f5-pass3.patch` 24,924 B sha256 `ae793865…bf10`, both
  reverse-apply OK. Fail-before server 19 pass / 4 fail, frontend
  8 pass / 1 fail, logs match. Live main `5e5a737579` unchanged
  (`git ls-remote`).
- Greps clean on the pass-3 diff: no safe/certified/guaranteed
  claims, no prices.
- Walk reconciles: 8/8 assertions in `f5/walk-pass3-log.json`
  (archived decision shown, petition to archived realm waits,
  decision stays, citizen Showing 20 of 1502 → 1020 of 1502 past
  1000, overflow 0 desktop + fresh 390), screenshots 01–05
  PNG+WebP; 01 + 05 viewed (archived decision, phone council
  picker as claimed). Console 10×401 + 1×409 in the log.
- Scoped tsc alias-unresolved as claimed; full-app tsc owed CI.

## Audit-2 defects closed, re-executed

Probe 27 pass / 2 fail; both fails are the Pass-4 defects below.
Verified holding beyond the builder suite:

- Archived history: open refused (status + closed_at untouched),
  realm petition waits on next season, session-targeted filing
  refused `session_not_open`, same-season cycle skips (waiting
  stays scheduled), next-season cycle opens the waiting sitting
  and its vote lands, close archived refused, vote on a petition
  inside the archive refused.
- Citizen bounds: 1,501 petitions at offsets 0/950/1000/1450/
  1481/1500 — total 1501 exact at every offset, page lengths and
  hasMore truthful, no empty show-more page; offset 2000 honest
  empty, hasMore false.
- Week lower bound: 501 unavailable candidates →
  `unavailableIsLowerBound: true`, weekLine "At least 500 things
  were made…"; exact small count (1) stays exact, no "At least".
  Panel carries the same "At least" on the stories-present line.
- Tested-note authorship: person-authored, other-citizen-authored,
  researcher-authored-but-person-owned, and case-variant notes
  all drop the DTU link (evidence stands, no SECRET/person id in
  payload); real researcher + owner-null note links; person note
  with no evidence counts unavailable, story absent.
- Fresh: double petition one row, vote spoof refused, vote change
  one row tally moves, guest petition refused.

## Pass-4 defects, executed

1. **Verified citizen stories unreachable behind an unavailable
   head.** 600 newest `use_lens` runs with deleted outputs, then
   30 older verified worked examples: offset 0/20/100/500 all
   return `activity: []`, `total: 0` lower-bound, `hasMore: true`;
   offset 1000 returns `total: 30`, still `activity: []`,
   `hasMore: false`. The 30 verified stories are on no page —
   the fetch bound (`max(500, offset+limit)`) is spent on
   unavailable runs and the slice offset then skips past every
   verified row the larger fetch finally includes. Panel reads
   "Showing 0 of 0 or more… Things were made here, but none of
   them can be opened any more" while 30 openable stories exist.
   Same unreachable-page class as audit-1 defect 3 / audit-2
   defect 2, runs address; private/deleted outputs are an
   expected state, so this is reachable in production shape, and
   it hits the resident page the same way. Fix: page over
   verified activity (fetch until the asked verified page fills
   or sources exhaust, bounded by asked page + unavailable
   skipped), total/hasMore truthful; pin unavailable-head shapes
   beside the 1501-petition pin.
2. **Orphan vote counted, unreachable.** `votesTotal` counts every
   `council_votes` row for the citizen; the page query joins
   petitions, so a vote whose petition row is gone counts in
   `total` but appears on no page (`total: 2`, one row shown,
   `hasMore: false`). No FK on `council_votes.petition_id` and
   no petition-delete producer in tree, so today this needs a
   corrupt/manual row — small, but the exact-COUNT claim from
   Pass 3 should count what the page can show: join petitions in
   the count, pin the orphan shape.

## Trivial / seams, named not looped

Agenda carry (no `agenda_json` producer), featuring/madeCount
sort, new citizen acts, lens-uses additions, NPC voting, lobby
UI, realm picker 100 cap with count shown, citizen vote choice on
citizen page, week pagination window shifts, Kay chat unwalked
brains offline, signed-in reading named choice, full tsc CI,
final look/discovery Claude's.

## Pass 4 shape

Defects 1–2 only, pins fail-before/pass-after each
(unavailable-head citizen + resident reachable verified page,
total/hasMore truthful, panel wording; orphan vote count joined).
Walk: citizen with unavailable head shows verified stories,
desktop + fresh 390, screenshots. Then defects-only re-audit +
fresh sample. Generational starts F6.
