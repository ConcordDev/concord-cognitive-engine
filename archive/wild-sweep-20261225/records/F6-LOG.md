# F6 log — Real physics in Concordia web (first pass)

- 2026-12-26: F5 generational `92e001b582`. Probe first (`f6/probe.mjs`):
  frame UDL/nodal loads verified against solvers (people strong WARN
  util 0.002943, weak FAIL 4.7088; cart midspan split FAIL 5.886; wind
  q=245; no-load NOT_COMPUTED → check-before-place flow).
- Fail-before recorded (`f6/fail-before.log`). Backend `d14fdb6bec`
  (world-physics lib, migration 560, actions, ask-first, client-config
  flag, stored-owner inhabit hardening), screens `ba752637de`
  (WorldPhysicsPanel + gated BuildReportCard section).
- Tests: server F6 10/10, touched 44/44; frontend panel 5/5, workshop
  54/54; lint clean on changed files; scoped tsc no F6 errors, full owed.
- Walk exact-final TEST bridge: desktop 1440 15/15 (not-checked, people
  holds, place standing, wind, supersede, cart fails/replay/damaged
  replace, reload, overflow 0), fresh 390 overflow 0, setting-off panel
  hidden + API refused. Screenshots 01–11 PNG+WebP viewed.
  Walk-found fixes `ba7db076e6` + `4f21711a03`: action result shape,
  Check contrast, mm formatting, place damaged/standing state pin.
- Live main drifted `5e5a737579` → `efb1a5509d` during F6 (main took
  migration 562; 560 still free). Stack rebased conflict-free (65
  commits, backup `local/wild-sweep-pre-rebase-20261226`), head
  `e0bf1a714e` on rebased F5 base `93cfcda8b5`; pins rerun green
  (server 44/44, frontend 31/31).
- Patch `f6.patch` 90,502 B sha256
  `95d55be135255a98be614492556e89614433f3dbfc1ef2b2bb59e4ef76247f13`
  reverse-checked. Ready independent audit; not generational/merged/
  live. Money off, local held. Servers stopped, ports free, tree clean.

- Pass 2 2026-12-26: Audit-1 defects 1-10 closed, head `45a72d9c23`
  (backend `8924613a14` + screens `45a72d9c23`). Fail-before server
  0/8, frontend 0/7; pass-after server touched 52/52, frontend
  38/38, lint clean server / 0E1W frontend, scoped tsc 2
  pre-existing only, full tsc owed. Walk exact-final 24/24 desktop+
  fresh-390 (390 separate process), setting-off real-page 4/4,
  screenshots-pass2 01-11 PNG+WebP viewed. Patches f6.patch
  134,543 B + f6-pass2.patch 79,620 B reverse-checked. Ready
  defects-only re-audit; not generational/merged/live. Money off,
  local held, servers stopped, ports free, tree clean.
- Pass 3 2026-12-26: Audit-2 migration-560 defect closed, head
  `de3eb853bb`. Any non-table squat on table/index names renamed
  aside preserving rows/definitions (view/trigger/index recreated
  from stored SQL; every master row judged incl. trigger sharing
  a name); CHECK/UNIQUE/FK/generated/collate/STRICT/extra-NOT-NULL
  constraint table rebuilt rows preserved, has-schema truthful,
  ensure idempotent. Fail-before 0/1, pin 8 shapes, probe 7/7.
  Server touched 53/53, frontend 38/38, lint clean, full tsc owed.
  Walk squat shapes seeded TEST DB desktop 4/4 + fresh-390
  separate process 9/9, screenshots-pass3 01-03 PNG+WebP viewed.
  Patches f6.patch 141,706 B + f6-pass3.patch 11,072 B
  reverse-checked. Ready defects-only re-audit; not
  generational/merged/live. Money off, local held, Unity
  untouched, servers stopped, ports free, tree clean.
- Pass 4 2026-12-26: Audit-3 migration-560 defects closed, head
  `1965b53214`. Extra unique/trigger on canonical detached aside
  snapshot preserved, index collate BINARY + exact predicate,
  rebuild renames old table aside (FK cascade child + extra-column
  values preserved, view/trigger-body refs restored), temp-schema
  squats judged first aside preserved. Fail-before 0/1, pin 7
  shapes, probe 10/10. Server touched 54/54, frontend 38/38, lint
  clean, full tsc owed. Walk evil objects seeded TEST DB desktop
  4/4 + fresh-390 separate process 8/8, screenshots-pass4 01-03
  PNG+WebP viewed. Patches f6.patch 153,280 B + f6-pass4.patch
  17,377 B reverse-checked. Ready defects-only re-audit; not
  generational/merged/live. Money off, local held, Unity
  untouched, servers stopped, ports free, tree clean.
- Pass 5 2026-12-26: Audit-4 migration-560 defects closed, head
  `61636aa390`. Schema-qualified trigger ON (main/quoted/bracket/
  backtick) detaches aside, ensure converges has=true one stable
  snapshot; trigger-body INSERT/UPDATE/DELETE/SELECT canonical
  refs rewritten to aside (keyword-anchored + qualifiers, literals
  preserved), aside firing writes aside only. Fail-before 0/1,
  pin 4 ON forms + 5 body shapes + UPDATE body, probe 8/8.
  Server touched 55/55, frontend 38/38, lint clean, full tsc owed.
  Walk evil triggers seeded TEST DB desktop 4/4 + fresh-390
  separate process 9/9, screenshots-pass5 01-03 PNG+WebP viewed.
  Patches f6.patch 160,188 B + f6-pass5.patch 9,642 B
  reverse-checked. Ready defects-only re-audit; not
  generational/merged/live. Money off, local held, Unity
  untouched, servers stopped, ports free, tree clean.
- Pass 6 2026-12-26: Audit-5 migration-560 defects closed, head
  `f29c1a4943`. Comments are whitespace in ON/body/schema-dot gaps
  (literal/comment masking, verbatim restore, carried comments),
  comma-join + parenthesized body factors detach via table-list
  context, qualifier comment dots, CREATE-gap comments. Ensure
  converges has=true one stable snapshot, aside echo delta 0
  canonical. Fail-before 0/1, pin 4 ON forms + 10 echo shapes +
  DELETE/UPDATE/literal-comment, probe 18/18. Server touched
  56/56, frontend 38/38, lint clean, full tsc owed. Walk evil
  triggers seeded TEST DB desktop 9/9 + fresh-390 separate process
  9/9 (two 390 section-attach timeouts, goto hardened),
  screenshots-pass6 01-03 PNG+WebP viewed. Patches f6.patch
  175,731 B + f6-pass6.patch 20,956 B reverse-checked. Ready
  defects-only independent re-audit; not generational/merged/live.
  Money off, local held, Unity untouched, servers stopped, ports
  free, tree clean.
- 2026-12-26 Pass 7: Audit-6 migration-560 defects closed, head
  `6a90865ab8`. Comma inside nested factor parens walks out to the
  opening FROM/JOIN/comma (SELECT at any intervening level vetoes;
  select-list column named like the table pinned executable);
  `INDEXED BY` canonical-index hint after a canonical ref dropped
  in detached rewrite (alias/quoted/comment gaps, comments
  carried; NOT INDEXED and other tables' hints preserved).
  Ensure converges has=true one stable snapshot, aside echo
  delta 0 canonical. Fail-before 0/1, pin 7 echo shapes +
  subquery guard + other-table hint, probe 45/0. Server touched
  57/57, frontend 38/38, lint clean, full tsc owed. Walk evil
  triggers seeded TEST DB desktop 9/9 + fresh-390 separate process
  9/9, screenshots-pass7 01-03 PNG+WebP viewed. Patches f6.patch
  184,035 B + f6-pass7.patch 11,041 B reverse-checked. Ready
  defects-only independent re-audit; not generational/merged/live.
  Money off, local held, Unity untouched, servers stopped, ports
  free, tree clean.
- 2026-12-26 Pass 8: Audit-7 migration-560 defects closed, head
  `52a1d7303f`. IDENT quoted alternatives allow doubled-quote
  escapes (both forms), covering alias/index-name/object-rename:
  escaped-quote alias + INDEXED BY hint drops, escaped-quote
  index hint drops whole (backtick ensure-throw gone), extra
  index aside unmangled, trigger name renames whole. Ensure
  converges has=true snapshots stable, aside echo delta 0
  canonical. Fail-before 0/1, pin 5 echo shapes, probe 59/0.
  Server touched 58/58, frontend 38/38, lint clean, full tsc
  owed. Walk evil triggers/indexes seeded TEST DB desktop 10/10
  + fresh-390 separate process 10/10 (first desktop run failed
  walk-script assertion filter only, fixed + rerun),
  screenshots-pass8 01-03 PNG+WebP viewed. Patches f6.patch
  189,187 B + f6-pass8.patch 6,409 B reverse-checked. Ready
  defects-only independent re-audit; not generational/merged/
  live. Money off, local held, Unity untouched, servers stopped,
  ports free, tree clean.
- 2026-12-26 Pass 9: Audit-8 migration-560 defects closed, head
  `180681df29`. IDENT/tokeniser admit non-ASCII bare identifiers
  and single-quoted spelling; masked single-quoted tokens in
  identifier positions rewrite only when saved text resolves
  main/temp/table (literals/comments/other tables verbatim);
  mask placeholders are control chars; reserved sq view
  preserved aside. Ensure converges has=true snapshots stable,
  aside echo delta 0 canonical. Fail-before 0/1, pin 17 echo
  shapes + sq view, probe 153/0. Server touched 59/59,
  frontend 38/38, lint clean, full tsc owed. Walk evil
  unicode/sq objects seeded TEST DB desktop 10/10 + fresh-390
  separate process 10/10, screenshots-pass9 01-03 PNG+WebP
  viewed. Patches f6.patch 201,141 B + f6-pass9.patch 19,605 B
  reverse-checked. Ready defects-only independent re-audit;
  not generational/merged/live. Money off, local held, Unity
  untouched, servers stopped, ports free, tree clean.

- Pass 10 done 2026-12-26: Audit-9 migration-560 defect closed
  (zero-gap quoted identifiers detach aside; keyword gaps empty
  only before quoted/masked-sq tokens, never bare words;
  quoted-start vs bare-start standalone guards, comment-aware
  other-schema dot; literals/comments verbatim), head
  `4a59418d5c`, pin 18 echo + 5 ON-abort shapes fail-before 0/1,
  probe 173/0, server 60/60 frontend 38/38, walk desktop 10/10
  + fresh-390 10/10, screenshots-pass10 01-03 PNG+WebP viewed.
  Patches f6.patch 212,175 B + f6-pass10.patch 16,490 B
  reverse-checked. Ready defects-only independent re-audit;
  not generational/merged/live. Money off, local held, Unity
  untouched, servers stopped, ports free, tree clean.
- Pass 11 (Audit-10, migration 560 only): escaped-quote
  other-table whole-identifier ref guard (dq/bt/schema, every
  position; legit glued alias intact) + UPSERT arbiters mirrored
  onto aside snapshots (actual unique constraints captured once
  per ensure + canonical arbiters attempted, best-effort on
  corrupt data), head `6636d3f0bc`, pin 15 shapes fail-before
  0/1, probe 18/0, server 61/61 frontend 38/38, walk desktop
  11/11 + fresh-390 11/11, screenshots-pass11 01-03 PNG+WebP
  viewed. Patches f6.patch 225,465 B + f6-pass11.patch
  19,941 B reverse-checked. Ready defects-only independent
  re-audit; not generational/merged/live. Money off, local
  held, Unity untouched, servers stopped, ports free, tree
  clean.
- Pass 12 (Audit-11, migration 560 only): attempted canonical
  arbiters only on snapshots whose detached trigger has a
  matching ON CONFLICT target on the canonical table (actual
  constraints still mirror everywhere; echo/REPLACE/OR IGNORE/
  other-table/extra-index snapshots untightened; key predicate
  canonical-equivalent only), head `12df1b2060`, pin 14 shapes
  + extra-index + multi-extra fail-before 0/1, probe 103/0,
  server 62/62 frontend 38/38, walk desktop 13/13 + fresh-390
  13/13, screenshots-pass12 01-03 PNG+WebP viewed. Patches
  f6.patch 242,521 B + f6-pass12.patch 22,421 B
  reverse-checked. Ready defects-only independent re-audit;
  not generational/merged/live. Money off, local held, Unity
  untouched, servers stopped, ports free, tree clean.
