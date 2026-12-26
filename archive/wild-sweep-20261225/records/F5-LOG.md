# F5 Town Square — build log

- 2026-12-26 ~00:25 ET builder spawned after Ramaj capped F4 loop.
  Head `e7fcb4fb58`, live main `5e5a737579` unchanged, no rebase.
- Backend tests first: 13 tests, fail-before captured `f5/fail-before.log`.
  Backend commit `5f8dd514f5` (8 files): migration 559, town-square lib +
  domain, council-engine vote checks, realm-council projection/operator
  gate, ask-first, domains/index registration. Server 13/13, ESLint clean.
- Panel written, mounted Society first/default tab (key `w`, other tab
  queries lazy), panel test 4/4, frontend lint clean, scoped tsc one
  pre-existing MapView topojson error. Screens commit `f420da6b89`.
- Touched server 87/88 → councils-sit-when-asked expected raw
  petitioner_id; pin updated to privacy projection, 88/88.
  Commit `263240be4b`. Touched frontend 11/11.
- Walk: isolated TEST DB + seeded TEST town. Picture initially broken —
  seed media row lacked `engagement` (real keepPiece rows carry it); seed
  fixed, backend restarted, picture loads. Petition picker: 153 realms,
  alphabetical cap hid TEST Realm — sitting-first ordering + count note
  (`c5372a7b49`), re-walked exact-final 18/18 desktop, fresh 390
  overflow 0, screenshots 01–06 viewed.
- Quiet week walked on separate fresh TEST DB, desktop + 390,
  screenshots 07–08. Servers stopped, next-env.d.ts restored, worktree
  clean, ports free.
- Patch `f5.patch` 118,700 B reverse-checked. Ready independent audit;
  not generational/merged/live. Money off, local held.
- Pass 2 2026-12-26: audit-1 defects 1-4 closed. Pins first
  (server 13/6 fail-before, frontend 4/3), backend `bb44fa8cd8`,
  screens `6da940b60d`, head `6da940b60d`, pass-2 diff 8
  +558/-112 cumulative 13 +2,474/-56. Attribution authorship +
  byStatus allowlist; quiet unavailable/cap truthful; citizen
  truncation/madeCount/panel show-more+stale/evidence link;
  legacy submit parity, rate-in-transaction cross-process,
  kind-scoped key, petition-after-close, close/open guards.
  Touched server 94/94 frontend 15/15 lint clean full tsc owed.
  Walk pass2 TEST 10/10 desktop+fresh390 screenshots-pass2.
  Patches f5 153,737 B + f5-pass2 70,220 B reverse-checked.
  Ready defects-only re-audit, not generational. Money off.
- Pass 3 2026-12-26: audit-2 defects 1-4 closed. Pins first
  (server 19/4 fail-before, frontend 8/1), backend `226f0e5df4`,
  screens `bc653c9ffa`, head `bc653c9ffa`, pass-3 diff 5
  +191/-25 cumulative 13 +2,640/-56. Archived=history guards
  open/petition/cycle; citizen past-1000 page-aware + stable
  exact petition/vote totals; week unavailable lower-bound
  server+panel; tested-note RESEARCHER authorship + owner null.
  Touched server 98/98 frontend 16/16 lint clean full tsc owed.
  Walk pass3 TEST 8/8 desktop+fresh390 archived waits/decision
  stays/citizen 1020 of 1502 screenshots-pass3.
  Patches f5 165,229 B + f5-pass3 24,924 B reverse-checked.
  Ready defects-only re-audit, not generational. Money off.
- Pass 4 2026-12-26: audit-3 defects 1-2 closed. Pins first
  (server 23 pass / 3 fail), backend `a55104f280`, screens
  `4ff170d768` + `92e001b582`, head `92e001b582`, pass-4 diff 4
  +157/-23 cumulative 13 +2,774/-56. Citizen/resident page scans
  runs in batches to verified page + 1 or exhaust (unavailable
  head 600 + 30 verified reachable, total/hasMore truthful,
  panel latest-page total exact); orphan vote count joins
  petitions. Touched server 101/101 frontend 17/17 lint clean
  full tsc owed. Walk unavailable-head citizen 7/7
  desktop+fresh390 screenshots-pass4. Patches f5 173,323 B,
  f5-pass4 16,352 B reverse-checked. Ready defects-only
  re-audit, not generational. Money off.
