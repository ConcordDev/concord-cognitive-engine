# F4 Lab notebook — independent audit 1

**Verdict: trust it — small Pass 2, then F5. Not quite generational yet;
nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `305f7d3572`, probes scratch only
(`f4-audit-tmp/probe.mjs`), no push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **58/58** (notebook 14/14 within).
- Frontend Notebook **4/4**. ESLint changed server clean; frontend
  0 errors, 1 pre-existing ResearchDesk set-state warning. Scoped tsc
  builder-claimed; full tsc owed CI.
- Diff 10 files +1,364/−5 exact; `f4.patch` 85,315 B sha256
  `222023c0…e998` reverse-apply OK. Safe/certified/selling greps clean.
- Walk reconciles 12/12 (`f4/walk-final.out`): counts 5=1+1+3,
  private plant absent, model stripped, filters, suggest
  pending/duplicate/declined, check couldnt-test-now pandapower
  unavailable, fresh 390 overflow 390/390, 5 screenshots present,
  pdfjs sibling-copy disclosure + removal named.

## Core verified

RESEARCHER-only boundary (private plant absent list/get/check
not_found), five statuses distinct couldnt labels never refuted,
counts reconcile incl. unknown status, filters/pagination cap 50
NaN-safe proto/constructor filter refused, suggest duplicate
normalized/concurrent (builder pin) cross-person separate declined
suggester-only rate counts declined duplicate-at-cap, no run/claim
written, check same inputs+comparedTo order exact fresh, verdict
compared claim untouched no claim/DTU, unavailable/throw/FAIL/
unhealthy couldnt never refuted gates before run, concurrent check
busy, stale running expires, ask-first suggest/check HIGH reading
null, seams pickNextIdea/avoidRepeat behaviour pins, panel
error+retry/stale/honest-empty, intensity honest.

Adversarial probe 13 pass / 9 fail; fails resolve to Pass-2 defects
below (planted-DTU item judged not a defect: detail is server-written
by the cycle, a valid dtu id there is the record; verifying store
existence is a Claude seam).

## Pass-2 defects (small, executed)

1. **Sanitizer token laundering on corrupt rows.** Unknown status
   string leaks verbatim in `counts.byStatus` keys and entry
   `status`; `detail.engine.version` accepts any token
   (`SECRETmodel-v9` surfaced as solver version — provider-name rule);
   subject fallback `cleanSubject` leaves single-segment paths
   (`/SECRETpath`), Windows paths, bare domains and model words.
   Fix: status allowlist in entry + byStatus (known keys + unknown
   count), version numeric/version-shaped pattern only, subject
   fallback generic or stronger clean. Pin deep-scan shapes.
2. **Suggest normalization/length/link edges.** Bare domain
   (`example.com …`) pending despite links-declined; `ß` vs `ss`
   not duplicate; distinct >5000-char declined questions collide
   (slice before hash) and second is told already-suggested, stored
   text truncated 1000 silently; emoji counted UTF-16 units
   (200 🔥 + text declined as >280). Fix: hash full normalized text
   under a sane input cap, code-point/grapheme length, bare-domain
   link detection, ß→ss folding. Pins each.
3. **Migration 558 index squat.** Pre-existing non-unique index named
   `idx_notebook_questions_hash` is never repaired:
   `hasNotebookTables` false forever, ensure re-runs migration every
   call. Fix drop/recreate wrong-shape named index (558 unlanded).
   Partial checks table repairs fine.
4. **Panel questions false-empty + silent truncation.** While
   `mine` loads, questions=[] renders "None yet"; panel fetches
   limit 20 and ignores total/hasMore, >20 own questions silently
   cut. Fix loading state + Showing X of Y / Show more.

## Seams/trivial not looped

Kay suggest/check unwalked brains offline ask-first pinned; live
cycle/real DTU link unclicked seeded TEST; real-engine check
unproven pandapower unavailable mocked pins cover; full tsc CI;
signed-in reading named choice; planted DTU id in server-written
detail links (store-existence check Claude seam).

Pass 2 = defects 1–4 only, pins fail-before/pass-after, walk
suggest edges + questions loading/pagination desktop + fresh 390,
defects-only re-audit. Generational verdict starts F5.
