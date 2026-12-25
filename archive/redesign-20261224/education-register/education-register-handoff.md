# Handoff — Education Register · The Register (`redesign/education-register`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Education Register
- GitHub branch: `redesign/education-register` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `373948578a8b0e5994665e4bd47d958a5576060a`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/education/APPROVED-LOOK.md`
- Concept picture: `concept-register-v2.webp`, `concept-register.webp` in `~/workspace/lens-redesign/education/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/education-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/components/education/reading/ReadingRoom.tsx` (M)
- `concord-frontend/components/education/reading/Register.tsx` (A)
- `concord-frontend/tests/education-reading-room.test.tsx` (M)
- `concord-frontend/tests/education-register.test.tsx` (A)
- `docs/lens-dossiers/education.md` (A)
- `server/domains/education.js` (M)
- `server/tests/education-register-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/education-register-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Education Register — The Register (Tier 1) DONE local
- Branch `local/education-held-20261224`, head `373948578a8b0e5994665e4bd47d958a5576060a`, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 7 files: `server/domains/education.js` (+register-board/return/attendance/calendar over shared courses/enrolments/assignments/submissions/cohorts; isEnrolledIn unions bucket + durable edu_enrollments so course-page enrolment can hand in), `server/tests/education-register-honesty.test.js`, `components/education/reading/Register.tsx` (new teacher room), `ReadingRoom.tsx` (Register nav room + ?room=register, Reading Room identity/tokens kept), `tests/education-register.test.tsx`, `tests/education-reading-room.test.tsx` (round-trip extended register+genome), dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font (Reading Room fonts already listed).
- Approved: Register v2 Ramaj 2026-12-22 08:27 ET (v1 rejected as Bench-like 3-column). Tabs Class · Assignments · Gradebook · Roster once inside Register; ivory paper/ink-green sole primary/brass/ruled rows/serif/mono. Full-width register table hero, derived day strip (no invented timetable), Set→Handed in→Marking→Returned flow reconciles to roster, filter chips same counts, NO Drafting state (no draft record, stated), attendance teacher-recorded present/late/absent/unmarked reconciles (not live presence), return stamp only on author-confirmed save (score/rubric bounds, margin feedback required, re-return named), learner sees grade+rubric+feedback, classmate work/grade never visible, raw learner ids never leave server, gradebook heatmap one cell per learner×assignment, distribution/median returned-only with n, needs-attention plain reasons + no nudge sent, assignment builder templates fill-only, cohort sessions record-only nobody notified, no fee/price copy.
- Proof: exact-final populated TEST walk 16/16 three accounts after second polish (`regteach06640409`/`regana06640409`/`regben06640409`: empty register honest → course via Teaching summary+lesson publish gate → assignment set roster 0 → Ana enrols via course page + hands in awaiting marking → Ben enrols not-started classmate work invisible → flow 2/1/1/0/1 reconciles no drafting chip → attendance 1 present/1 late teacher-recorded → return rubric 7/6/4 score 17/20 stamp + flow returned 1 → Calendar due reminder deduped/record-only named → heatmap B 85% distribution/median/needs-attention → CSV content-verified → roster + cohort live record-only → Ana sees stamp/feedback/rubric → Ben sees none of it); fresh-load true-390 every register tab overflow 0; server 115/115 across 8 education suites (4 new pins); frontend 20/20 (3 new + 13 reading-room + 4 genome); ESLint touched 0 errors/35 warnings; zero page errors; full typecheck not claimed.
- Walk/critique fixes: no teacher return macro existed (grade always null) — register-return built; rr-enroll durable-table learners could not hand in — enrolment union fixed + roster unions both sources; ivory panel fills viewport, attendance select widened. Concept nits not reproduced: invented names/May dates/avatars, overlapping filter counts, drafting/live-presence, pre-filled grades, invented median trend, garbled heatmap cells, timetable/NOW line, duplicate wordmark.
- Held/unbuilt: manifest/Home pass, concept binary for PR, drafting/autosave, live presence, timetable/periods, learner nudges/messages, peer-review queue (classmate submissions unlisted by INC-65 privacy), median trend, attendance history view, fee/price copy (ruling open). Wider substrate (flashcards/skills/exercises/discussions/tutor/gamification/calculators/generation) keeps existing surfaces. Calendar + Files counted; teacher→learner return verified cross-account.
- Evidence: `~/workspace/education-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `gradebook-download.csv`.
- Count basis 50 incl. Restaurant: done 13, remaining 37 of 50 (Tier 1: 4, Tier 3: 33), next Affect. Quality checkpoint 3 after Automotive/Education/Affect/App Maker/Game Design, before Agents. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Education Register: The Register (held redesign, money off)`

Body outline:
- One app: Education Register redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
