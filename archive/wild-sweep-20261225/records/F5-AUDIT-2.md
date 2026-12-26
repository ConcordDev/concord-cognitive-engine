# F5 Town Square — independent re-audit 2 (Pass 2 defects + fresh)

**Verdict: trust it — small Pass 3, then F6. Not quite generational
yet; nothing HIGH, no private leak.** All four audit-1 defect classes
closed as claimed. Fresh probes found the same classes at new
addresses: the fourth CHECK-allowed session status (`archived`) is
unguarded, citizen activity past 1000 is unreachable behind an empty
show-more page, the week unavailable count is exact-claimed under
the candidate cap, and a tested idea links a person-owned DTU under
a "Tested by Concord" byline. F4's cap was link-filter only; these
are F5 material classes (session integrity, truncation, attribution)
and loop once more.

Worktree clean at `6da940b60d` before and after; probes scratch only
(`f5-audit2-tmp/probe.mjs`, `probe2.mjs`), in-memory DBs, workspace
TMPDIR. No push/PR/merge/deploy/Tailscale/deletion. Money off, local
held, not merged/deployed/live.

## Reruns exact

- Server touched **94/94** single run (town 19, council-engine,
  councils-sit-when-asked, council-petition-effects,
  domain-logic-council-votes, autonomy-proof-run, conkay-lab-notebook).
- Frontend **15/15** (panel 8, CouncilPanel 2, society-lens-states 5).
- ESLint changed server + frontend files clean.
- Pass-2 diff 8 files +558/−112, cumulative 13 files +2,474/−56
  exact; `f5.patch` 153,737 B sha256 `21b12c88…8775f`,
  `f5-pass2.patch` 70,220 B sha256 `1cd6a016…0c6b4e`, both
  reverse-apply OK. Fail-before server 13 pass / 6 fail, frontend
  4 pass / 3 fail, logs match. Live main `5e5a737579` unchanged
  (`git ls-remote`).
- Greps clean on the pass-2 diff: no safe/certified/guaranteed
  claims, no prices, lens-uses and intensity untouched.
- Walk reconciles: 10/10 assertions in `f5/walk-pass2-log.json`
  (unavailable week not quiet, decision before/after petition,
  council 20 of 21 → petition 21 votable, overflow 0 desktop +
  fresh 390), screenshots 01–05 PNG+WebP; 01 + 05 viewed
  (unavailable week line, decision, phone council picker as
  claimed). Console 10×401 + 1×409 in the log (handoff says 11×401;
  the 409 is the second registration, trivial record mismatch).
- Full-app tsc owed CI, as claimed.

## Audit-1 defects closed, re-executed

Probe 18 pass / 7 fail; fails are the Pass-3 defects below (one
probe expectation corrected: a tested-idea DTU id without the
`dtu_` shape is dropped by the notebook contract — good).
Verified holding beyond the builder suite:

- Attribution: owner-set, other-citizen, case-variant and
  trailing-space `authoredBy` worked examples all unavailable,
  deep-scan clean. `tries.byStatus` planted status aggregates
  `unknown`, planted reason renders plain words, no SECRET leaves.
- False quiet: candidate-cap week (501 unavailable) quiet=false,
  lower-bound flagged, weekLine says made-but-unavailable.
- Truncation/counts: 501-petition citizen counted and reachable
  (builder pin, rerun); panel show-more citizens/council/mine/
  decisions + stale labels + evidence link (frontend pins, rerun).
- Integrity: legacy submit scheduled-session files waiting,
  guest/anon refused, topic 121 refused; petition-after-close
  decision stays through same-season cycle, next-season cycle
  opens the waiting sitting and its vote lands; vote-after-close,
  reopen-closed, reclose all refused; migration kind-scoped
  dedupe keeps NPC + first player key, clears later player dup,
  old-shape unique index repaired and kind-scoped key files.

## Pass-3 defects, executed

1. **Archived session is unguarded history.** `archived` is the
   fourth CHECK-allowed status (migration 183); no in-tree writer
   sets it, but the guards treat only `closed` as history:
   `openSession` on an archived season resurrects it (`ok`,
   status open, `closed_at` nulled — the audit-1 reopen defect at
   a new address); `petitionRealm`/town/legacy petition into an
   archived season files **into the archived session** with
   `waiting: false`, where vote and close both refuse
   `session_not_open` — stranded, reachable only by resurrection;
   `openSessionsWithBusiness` moves waiting business into and
   resurrects the archived session. Fix: treat every non-open,
   non-scheduled status as history like `closed` — open refuses,
   realm petition waits on the next season, session-targeted
   filing refuses, cycle skips it. Pin archived shapes beside the
   closed ones.
2. **Citizen activity past 1000 unreachable.** 1,501 NPC petitions:
   offset 0 total 500 lower-bound, offset 950 shows 50 with
   hasMore, offset 1000 shows **0** with hasMore false, offset
   1450 shows 0. The 1000/source fetch bound makes show-more lead
   to an empty page and everything past 1000 unreachable, while
   total changes with offset (500 → 1000). Audit-1 defect 3 was
   unreachable pages; 501 is fixed, 1001 is the same address.
   Fix page-aware reachability for the asked offset (bounded by
   the asked page) or an honest hard bound with hasMore false
   before the empty page; pin offset 1450 of 1501.
3. **Week unavailable count exact-claimed under truncation.**
   501 unavailable candidates: `unavailable: 500`,
   `totalIsLowerBound: true`, but weekLine says "500 things were
   made this week but are no longer available" and the panel
   repeats the exact count — the 501st is unread, so 500 is a
   lower bound said as exact. Citizen page got
   `unavailableIsLowerBound` + "At least"; the week did not.
   Fix both server field/wording and panel.
4. **Tested idea links a person-owned DTU.** A supported claim
   whose `dtuId` points at a public DTU with
   `meta.authoredBy = person-9`, `owner_user_id = person-9`
   renders "Tested by Concord, by itself" linking that DTU.
   Real published notes carry `authoredBy = concord-solver-research`
   (RESEARCHER), owner null (solver-research-cycle composeDtu).
   Same attribution class as audit-1 defect 1, tested-idea
   address: verify authorship + no person owner, else unavailable
   (or drop the DTU link and keep evidence only); pin
   person/other-authored shapes.

## Trivial / seams, named not looped

Agenda carry: waiting `agenda_json` is lost when the target
session already has an agenda (COALESCE carry) and the emptied
scheduled row is deleted — but nothing in server code writes
`agenda_json`, so there is no producer to lose real business;
named seam if agenda authoring lands. Art/music "Started from"
shows a person's **public** source DTU title — honest attribution,
not claimed as Concord-made; intended. `madeCount` counts
unavailable outputs (citizen with 4 unavailable runs shows 4);
the countBasis line discloses exactly that. Featuring/quality
(citizen roll sorts by madeCount — Claude's featuring seam), new
citizen acts, lens-uses additions, NPC voting, lobby UI, realm
picker 100 cap with count shown, citizen vote choice on citizen
page, week pagination window shifts, Kay chat unwalked brains
offline, signed-in reading named choice, full tsc CI, final
look/discovery Claude's.

## Pass 3 shape

Defects 1–4 only, pins fail-before/pass-after each (archived
open/petition/cycle guards; citizen offset 1450 of 1501 reachable
or honest bound; week unavailable lower-bound wording server +
panel; tested-idea DTU authorship). Walk: archived-season petition
waits + decision stays, citizen show-more past 1000 or bound
label, desktop + fresh 390, screenshots. Then defects-only
re-audit + fresh sample. Generational starts F6.
