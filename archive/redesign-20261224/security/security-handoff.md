# Handoff — Security · The Night Watch Desk (`redesign/security`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Security
- GitHub branch: `redesign/security` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `4b718303debadd9a9468341adccb2fa1617ec7d9`
- Base main: `14f742fcc768e21c6406325d00f9f91c5c419094`
- Approved look: `~/workspace/lens-redesign/security/APPROVED-LOOK.md`
- Concept picture: `concept-nightwatch.webp` in `~/workspace/lens-redesign/security/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/security-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/security/page.tsx` (M)
- `concord-frontend/components/security/NightWatchDesk.tsx` (A)
- `concord-frontend/tests/security-lens-states.test.tsx` (M)
- `concord-frontend/tests/security-nightwatch.test.tsx` (A)
- `docs/lens-dossiers/security.md` (A)
- `server/domains/security.js` (M)
- `server/tests/security-nightwatch-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/security-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Security — The Night Watch Desk (Tier 3) DONE local
- Branch `local/security-held-20261224`, head `4b718303debadd9a9468341adccb2fa1617ec7d9`, base/main `14f742fcc768e21c6406325d00f9f91c5c419094` ls-remote verified unmoved before commit. 7 files: `server/domains/security.js` (+nightwatch board/patrol/evidence/export/import/calendar over 39-macro substrate; accessAudit open basis fixed), `server/tests/security-nightwatch-honesty.test.js` (4 pins), `components/security/NightWatchDesk.tsx`, security page thin shell (old SOC/Ops/Advisories/Scanner/Vulns panels unmounted, records preserved), `tests/security-nightwatch.test.tsx` (3), `tests/security-lens-states.test.tsx` rewritten page contract, dossier created (none existed). No shared menu/top/Home/manifest/hooks; no new font.
- Approved Night Watch Desk Ramaj 2026-12-22 17:58 ET. Rooms Dashboard · Incidents · Assets · Patrols · Surveillance · Access · Threats once; blue-charcoal desk, dark rails, parchment watch-log hero with brass spine, serif log/numerals, amber sole primary, calm severity in words, no alarm theatre/green dots. Glance phase + severity sums reconcile, Needs-a-person search +N basis, log confirmed entries only with verbatim caption, playbook Assign→Investigate→Contain→Resolve Continue confirms next step only, one state per incident.
- Depth/honesty: assets/manual affected links/CVE text-match labelled over-link disclosed/access-audit formula 100−20/8/2 remediated-accepted excluded; incidents assign/state/note/playbook steps/escalation bench notifies nobody; patrol pending plain, checkpoint clocks once server-refused repeat, coverage bench, Calendar confirmed+deduped (real dispatch function shape fixed after walk caught record-only); badge anomalies derived, SIEM ingest/correlate pivots in words, rules update/toggle/evaluate opens incident per qualifying run stated, nothing paged/emailed; cameras only user-supplied labelled source or honest empty, recorded status not probed, motion human-noted, source save/clear; vulns CVSS severity words/KEV checked-source copy/status leaves open counts, CIRCL + EPSS sourced-or-plain-unavailable sanitised, IOC local sightings, threat/config benches stated-input only; evidence sealed→logged→handed over forward-only handler named, handed-over removal only; export provenance stream-URL private warning, import natural-key dedupe.
- Proof exact-final populated TEST walk **23/23** `watch57887809` after second polish (dark rails/playbook, amber underline removed, stage-pill contrast, pivot wording, count grammar, glance numerals/serif log): empty honest no Tue 14 May/J. Ellis/18/248 inventions → asset → KEV critical + medium manual link → match/audit 78 → incident attach/investigating → Continue step → assign/note/bench → patrol clock/coverage/Calendar dedupe → badge anomaly → SIEM correlate 3 pivots → rule update/evaluate auto incident → camera honest/status/motion/source save-clear → EPSS/IOC + CIRCL sourced-or-plain → benches → remediate counts → evidence custody → dashboard reconcile/log/needs search → export 6,159 bytes verified → import deduped → fresh-load true-390 every room overflow 0 → zero page errors. Earlier walk failures fixed/disclosed: Calendar dispatch shape, correlation pivot count expectation, Event-source locator exactness, register compile retries.
- Tests: server **98/98** across 7 security suites (4 new pins); frontend **33/33** across 6 security suites (3 new + lens-states rewritten + 005/a11y/lighthouse/SecurityOpsPanel); ESLint touched 0 errors/4 warnings; full typecheck not claimed.
- Held/unbuilt: manifest/Home label, concept binary for PR, old panels unmounted records preserved, bench incidentTrend/threatAssessment/evidenceChain + security-dashboard risk score unsurfaced named (real log/custody + reconciled counts/audit formula instead), list macros board-covered, no live log tap/network scan/camera probe/paging/email/notification claim, EPSS/CIRCL success egress-dependent plain refusal walked as sourced-or-unavailable. Calendar + Files counted; Atlas/Messages link-only labelled.
- Evidence: `~/workspace/security-build/screenshots/00-concept-vs-build.png` + 01–10 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `server-tests.log`.
- Count basis 50 incl. Restaurant: done 25, remaining 25 of 50 (Tier 1: 0, Tier 3: 25), next Nonprofit. Quality checkpoint 5 after Nonprofit, before Agriculture. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

## Rebase instruction

Snapshot warning: this GitHub branch was pushed as a file snapshot
onto then-current main, carrying lens-head file contents. If main
touched any of the same files after the lens base above, the PR
diff may show reversions of main changes in those files — check
each changed file against current main and preserve main's newer
work where it does not conflict with the redesign intent.
Rebase/cherry-pick onto latest main before opening the PR (base
above may have moved). Preserve both sides on conflicts;
watch shared manifest/Home, `server/domains/index.js` registrations,
and overlapping domain files named in the build record. Re-run the
lens server/frontend tests and a live walk of affected rooms after
rebase. Held for Claude/Home pass: manifest label/tier/icon, fonts,
shared hooks, old-panel deletions named in the build record, and
the known-gaps/unbuilt list there — carry that list into the PR body.

## Draft PR

Title: `Security: The Night Watch Desk (held redesign, money off)`

Body outline:
- One app: Security redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
