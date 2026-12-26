# F5 Town Square — independent audit 1

**Verdict: trust it — Pass 2 with material defects, then re-audit. Not
generational yet; F6 waits.** Core is real: privacy projection shape,
forced vote identity, idempotent petition, quiet/tried states, panel
error-never-quiet. But executed probes found a false-attribution
privacy hole, false-quiet shapes, truncation lies, and petition/vote
integrity bypasses on the legacy macros and around session close.
F4's cap was link-filter only; these are F5 material classes
(privacy, false quiet, truncation, vote/petition integrity) and loop.

Worktree clean at `c5372a7b49` before and after; probes scratch only
(`f5-audit1-tmp/probe.mjs`, `probe2.mjs`, `probe3.mjs`), in-memory /
scratch DBs, workspace TMPDIR. No push/PR/merge/deploy/Tailscale/
deletion. Money off, local held, not merged/deployed/live.

## Reruns exact

- Server touched **88/88** single run (town 13, council-engine,
  councils-sit-when-asked, council-petition-effects,
  domain-logic-council-votes, autonomy-proof-run, conkay-lab-notebook).
- Frontend **11/11** (panel 4, CouncilPanel 2, society-lens-states 5).
- ESLint changed server + frontend files clean.
- Diff 12 files +1,995/−23 exact; `f5.patch` 118,700 B sha256
  `61776367…bcff2` reverse-apply OK; fail-before import-missing log
  matches. Live main `5e5a737579` unchanged (`git ls-remote`).
- Greps clean: no safe/certified/guaranteed, no prices, lens-uses
  untouched, intensity untouched.
- Walk reconciles: 18/18 desktop assertions in `f5/walk-run.log`,
  fresh-390 week+council overflow 0, quiet-week separate DB desktop +
  390, screenshots 01–08 PNG+WebP; 01 week + 07 quiet viewed
  (bylines, tries line, quiet line all as claimed). Console 10×401 +
  1×409 named. Vote-change assertion regex matched a card with
  Aye 0 · Nay 1 while its detail string showed the first card's
  0/0/0 — own-vote-nay wait is the real proof, fine.
- Scoped tsc not independently reproduced (alias-free invocation
  can't resolve `@/…`); full-app tsc owed CI, as claimed.

## Closed / verified by probe

Probe 8 pass / 12 fail; every fail is a Pass-2 defect below.
Verified holding: legacy open/close operator-only for member role;
migration 559 squat-on-other-table + expression index repaired,
down drops indexes, re-up repairs, absent tables no throw;
ask-first petition/vote HIGH both domains, reads not HIGH;
vote on waiting petition refused `session_not_open`; decisions
page-2 exact (25 total, 5 shown); resolution/session-status/vote
strings are CHECK-constrained in migration 183 (planted-secret
shapes cannot exist there). Builder suite pins re-verified by rerun:
person/spoofed-job runs excluded, private/deleted outputs drop with
unavailable count, source-private drops name only, spoofed memberId
refused unrecorded, change-is-one-row, closed/resolved/nonexistent
refused, cross-process same-key petition one id + vote race exact.

## Pass-2 defects, executed

1. **HIGH privacy/attribution — worked example trusts the run row.**
   A `use_lens` run with actor = citizen-1 pointing at a person's
   public DTU (`owner_user_id=person-9`, `meta.authoredBy=person-9`,
   planted title/summary) renders as "Wren, a Concord citizen" with
   the person's title and summary. `storyOfRun` re-verifies the DTU
   is public/global but never that the citizen authored it
   (use-lens DTUs carry `meta.authoredBy = emergent:<id>`, owner
   null). Fix: verify authorship matches the actor, else drop as
   unavailable; pin person-authored + other-citizen-authored shapes.
   Same class, smaller: `tries.byStatus` keys are raw
   `autonomy_runs.status` strings — planted `SECRETstatus` leaves
   the server in the week payload. Allowlist statuses, aggregate
   the rest as unknown/other.
2. **False quiet.** A week whose only made thing went private:
   `quiet=true`, quietLine "nothing was made", triesLine "tried 1
   time and kept 1", unavailable=1 hidden by the panel's quiet
   branch. Candidate cap same shape: 500 newest unavailable + 501st
   public story → total 0, quiet true, lower-bound flag set but
   quiet line still claims nothing made. Resident page total 0 +
   unavailable 1 renders "Nothing recorded yet" under its own
   unavailable line. Fix: quiet only when nothing made *and*
   nothing unavailable *and* not truncated; otherwise say what
   happened (made but no longer available / more than shown).
3. **Truncation and count lies.**
   - Citizen page: 501 NPC petitions → total 500,
     `totalIsLowerBound=false`, offset-500 page empty, hasMore
     false. Petition/vote caps (500 each) never flag truncation;
     panel renders "Showing X of {total}" exact and never renders
     the lower-bound flag at all.
   - `madeCount` counts done runs by actor across all three jobs:
     citizen art run counts 1, citizen page total 0; resident
     use_lens counts 1, resident page total 0. Count only
     page-showable job/actor pairs (basis line already promises
     the unavailable caveat, not this one).
   - Panel unreachable pages: citizens limit 50 (total shown, no
     showing-X-of-Y, no show-more), council open limit 20
     (showing X of Y, no show-more — petitions past 20 cannot be
     voted on from the screen), my-petitions limit 20 silent,
     decisions first 20 (showing X of Y, no show-more;
     `decisionsOffset` always 0). Council/my-petitions refresh
     failure with prior data shows stale with no label (week and
     citizen label theirs).
   - Evidence-only tested idea (supported, evidenceSha, no DTU)
     is a story with no openable link — panel renders title +
     verdict only; evidenceSha never rendered. "Every story links
     to the real thing" fails on this shape: link the evidence /
     notebook entry, or don't feature evidence-only claims.
4. **Petition/vote integrity around the edges.**
   - Legacy `realm_council.submit_petition` bypasses everything
     town built: anon and guest actors file petitions (ok=true),
     signed-in person files 7 in a row (no rate, no idempotency),
     topic cap 200 vs town 120. Route legacy submit through the
     same signed-in/rate/cap path or refuse it; pin anon/guest/
     rate shapes. (Legacy cast_vote already forces identity;
     open/close operator gate verified.)
   - Rate race cross-process: 4 filed today + 6 parallel distinct-
     key presses → 3 succeed, total 7 against cap 5. Rate check
     sits outside the immediate transaction. Move count inside.
   - Idempotency collision across kinds: NPC petition with
     petitioner_id = "person-1" and key K makes person-1's own
     petition with key K refuse `idempotency_key_reused`. Scope
     replay + unique index by petitioner_kind (index shape change
     is free, 559 unlanded) or equivalent.
   - Petition after close erases the decision: session closed with
     a decided petition in this week's decisions (total 1); a new
     town petition same season flips the session to `scheduled`,
     `closed_at=NULL` (petitionRealm upsert) — decisions total 0,
     decision gone from the paper until the council sits and
     closes again. Waiting petition must not rewrite a closed
     session's history.
   - `closeSession` has no status guard and is not transactional:
     closing a nonexistent session returns ok; closing a scheduled
     session resolves its waiting petition `tabled` (never sat);
     re-closing a 30-day-old closed session refreshes `closed_at`
     to now and the old decision reappears in this week's paper;
     reopening keeps the old `closed_at`, so decided petitions
     show as this week's decisions while the council sits again.
     Guard status (open only), one transaction, closed_at written
     once. Vote-during-close interleave is the same fix.

## Trivial / seams, named not looped

Featuring/quality ranking (chronological claimed; citizen roll
sorts by madeCount — a ranking of sorts, Claude's featuring seam,
name it in handoff), new citizen acts, lens-uses additions, NPC
voting, lobby UI, realm-picker search past 100 (sitting-first +
count shown is honest), citizen vote choice shown on citizen page
(activity, citizens are not people — Claude may prefer tally-only),
week pagination window shifts between pages, Kay chat unwalked
brains offline, signed-in reading named choice, full tsc CI,
final look/discovery Claude's.

## Pass 2 shape

Defects 1–4 only, pins fail-before/pass-after each (authorship +
byStatus allowlist; quiet unavailable/cap; citizen truncation +
madeCount + panel show-more/stale + evidence link; legacy submit
parity, rate-in-transaction cross-process, kind-scoped key,
petition-after-close, close guards). Walk: unavailable-only week,
>20 open petitions vote reachability, petition-after-close
decision stays, desktop + fresh 390, screenshots. Then
defects-only re-audit + fresh sample. Generational starts F6.
