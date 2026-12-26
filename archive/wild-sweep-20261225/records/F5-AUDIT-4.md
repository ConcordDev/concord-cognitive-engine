# F5 Town Square — independent re-audit 4 (Pass 4 defects + fresh)

**Verdict: GENERATIONAL for F5's scope — F6 starts, stop the F5
loop, no Pass 5.** Both audit-3 defects closed as claimed, and
fresh adversarial mixes (interleaved sources, exact boundaries,
non-story heads, same-timestamp ties, orphan-heavy votes,
attribution behind an unavailable head) all hold. Remaining items
are the named seams/trivial list only.

Worktree clean at `92e001b582` before and after; probes scratch
only (`f5-audit4-tmp/probe.mjs`), in-memory DBs, workspace
TMPDIR. No push/PR/merge/deploy/Tailscale/deletion. Money off,
local held, not merged/deployed/live. Generational here means
the headless scope (build + walk + independent audit loop), not
merged/deployed/proven live.

## Reruns exact

- Server touched **101/101** single run from `server/` (town 26,
  council-engine, councils-sit-when-asked, council-petition-effects,
  domain-logic-council-votes, autonomy-proof-run,
  conkay-lab-notebook).
- Frontend **17/17** (panel 10, CouncilPanel 2,
  society-lens-states 5).
- ESLint changed server + frontend files clean. Scoped tsc
  reproduces only the known alias error (`@/lib/lens-kit/api`
  unresolved); full-app tsc owed CI/memory.
- Pass-4 diff 4 files +157/−23, cumulative 13 files +2,774/−56
  exact; `f5.patch` 173,323 B sha256 `16776c0b…500c4`,
  `f5-pass4.patch` 16,352 B sha256 `36b57d31…db9`, both
  reverse-apply OK. Fail-before server 23 pass / 3 fail, log
  matches (all three new pins). Live main `5e5a737579` unchanged
  (`git ls-remote`).
- Greps clean on the pass-4 diff: no safe/certified/guaranteed
  claims, no prices.
- Walk reconciles: 7/7 assertions in `f5/walk-pass4-log.json`
  (Showing 20 of 21 or more, At least 600 unavailable, kept
  examples 0–19, show-more Showing 30 of 30 exact unavailable
  600, phone same first page, overflow 0 desktop 1440 + fresh
  390), screenshots 01–03 PNG+WebP; 01 + 03 viewed (verified
  stories past the unavailable head, truthful lower-bound line,
  no "none can be opened" wording, phone unclipped). Console
  10×401 + 1×409 in the log (pre-login probes / re-register).

## Audit-3 defects closed, re-executed

Independent probe **21 pass / 0 fail**, beyond the builder pins:

- **Interleaved mix:** 600 unavailable runs + 30 verified +
  25 citizen petitions + 25 joined votes + 40 orphan votes,
  timestamps interleaved. Sequential show-more collects exactly
  80 unique activity ids; page totals 71 lower-bound → 80 exact,
  unavailable 600 lower-bound → 600 exact, hasMore truthful with
  a nonempty next page every time, orphans on no page.
- **Resident:** 600 unavailable art/music + 30 verified mix —
  first page fills 20 (total 21 lower-bound, unavailable 600),
  collect 30 unique, final total/unavailable exact.
- **Exact boundaries:** 21 verified + 600 unavailable tail,
  20 + 600, 600 unavailable only (total 0, unavailable 600
  exact, hasMore false — "none can be opened" is true there),
  30 verified no unavailable. All collect exact, final totals
  exact, no empty show-more page.
- **Non-story heads:** 600 citizen art runs and 600 resident
  use_lens runs (neither story nor unavailable) skipped without
  stranding the 30 verified behind them; unavailable stays 0.
- **Same-timestamp ties:** 100 unavailable + 45 verified +
  25 petitions at one timestamp — collect 70 unique, total 70
  exact, unavailable 100 exact. Source tie order (activity id)
  matches the merged sort in practice.
- **Attribution behind the head:** person-owned, private, and
  other-citizen DTUs after 550 unavailable runs count
  unavailable (553 total), never stories, no person id in any
  page payload; the 25 real worked examples all reachable.
- **Orphan-heavy:** 30 joined + 500 orphan votes collect
  exactly 30, total 30 exact; far offset 1000 honest empty,
  total 30 exact, hasMore false.
- **Fresh:** double petition one row, vote spoof (memberId =
  citizen) refused, vote change one row tally moves aye→nay,
  person id is not a citizen page.

Panel wording verified in walk + screenshots: latest-page total
("21 or more" → "30 of 30"), "At least 600" while the scan is
truncated, exact once exhausted, never none-openable while
verified stories show.

## Trivial / seams, named not looped

Agenda carry (no `agenda_json` producer), featuring/madeCount
sort, new citizen acts, lens-uses additions, NPC voting, lobby
UI, realm picker 100 cap with count shown, citizen vote choice
on citizen page, week pagination window shifts, citizen-page
run scan bounded by asked page + skipped runs (a very large
unavailable history is scanned, not capped — the audit-3 fix
shape, named), Kay chat unwalked brains offline, signed-in
reading named choice, full tsc CI, final look/discovery
Claude's.

## Acceptance, F5 scope

Town Square inside Society (no 84th app): week of real resident
art/music, named-citizen worked examples, tested ideas with
authorship-verified note links; citizens labelled Concord
citizens, never people; people never appear; allowlist
projection only, outputs re-verified public at read time;
quiet/tried/unavailable/truncated states truthful with
lower-bound wording; citizen/resident pages reachable past any
unavailable head with exact final totals; petition idempotent,
rate-capped, waiting-vs-sitting truthful, archived history
never reopened or filed into; vote identity server-forced, one
vote per person, change replaces, spoof refused; ask-first HIGH
on petition/vote incl. legacy macros; migration 559
shape-repair. Money off, nothing featured or ranked beyond the
named madeCount roll sort seam.

Generational verdict starts F6 (real physics in Concordia web
world, migration 560 recheck, setting default off, Unity
archive untouched).
