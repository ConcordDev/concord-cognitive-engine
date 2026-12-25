# Handoff — Docs · The Herbarium (`redesign/docs`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Docs
- GitHub branch: `redesign/docs` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `02ed75c71e42ec86b170ebb5430cceb95f1b5b78`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/docs/APPROVED-LOOK.md`
- Concept picture: `concept-herbarium.webp` in `~/workspace/lens-redesign/docs/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/docs-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/docs/page.tsx` (M)
- `concord-frontend/components/docs/Herbarium.tsx` (A)
- `concord-frontend/tests/docs-herbarium.test.tsx` (A)
- `docs/lens-dossiers/docs.md` (M)
- `server/domains/docs.js` (M)
- `server/tests/docs-herbarium-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/docs-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Docs — The Herbarium (Tier 1) DONE local
- Branch local/docs-held-20261224 head 02ed75c71e42 base main 3f9ca16c1c (ls-remote verified before commit, unmoved)
- Files (6): server/domains/docs.js (+herb-* macros on existing pages/blocks/databases/snapshots/comments/shares/templates/backlinks substrate; spaces/page-filing/captures/Calendar receipts in per-user herbarium record), server/tests/docs-herbarium-honesty.test.js, concord-frontend/app/lenses/docs/page.tsx (thin shell; old workspace/guide/analysis/API-hub/tooling panels unmounted do-not-rewire), components/docs/Herbarium.tsx, tests/docs-herbarium.test.tsx, docs/lens-dossiers/docs.md. No shared menu/top/Home/manifest/hooks; no new font (system serif/sans/mono, Lora/Cabin/Lekton not claimed).
- Walk 24/24 exact-final after second polish, populated TEST account: honest empty cabinet rooms once no saved-just-now → space Field Notes + form-first page Soil survey filed, no slip yet → paragraph/checklist 1-of-2/table blocks, unsaved-edits labelled not stored → explicit Save server-confirmed counts reconcile → version slip v1 pasted only on snapshot → edit/save/restore v1 with Before-restore v2 kept → comment + suggestion open wording unchanged until accept overwrites target only → Specimens database typed row blank count stays blank not zero → row update Catalogued/count 3 → captures webclip + photo record (not uploaded named) inbox 2 → webclip filed into page provenance embed block, inbox 1 → share link+edit-intent loan tag view-only + owner share URL, edit not granted → invite list 1 view/1 edit aggregates, no access granted → search loam page matched-in content, Specimens database → Calendar review confirmed+deduped → import 1 imported/1 deduped/1 rejected named → export download content-verified (provenance, 1 space/2 pages/1 database/2 captures, no /shared/docs/, no invitee name, no token), fresh-load true-390 new context all 5 rooms overflow 0, zero page errors. Evidence ~/workspace/docs-build/screenshots/ 00 side-by-side, 01–08 + concept-herbarium.webp; CONCEPT-CRITIQUE.md; walk.mjs; walk-final.log + walk-final-run.log; export-download.json.
- Tests: server 49/49 relevant (9 new herbarium honesty + docs analysis/assistant-acl/domain-parity/publish-readback/search-databases); frontend 50/50 relevant (2 new herbarium + 48 existing docs api-hub/delete-safety/guide/inline-marks/page-export/remainder/workspace-search); eslint touched 0 errors/61 any-warnings. Full typecheck not claimed.
- Honesty: version slip pastes only server-confirmed snapshot, current wording is not a version; loan tag only from real non-private share state, link read-only with no public write path, recorded edit role is intent only; explicit save only, dirty state labelled, no autosave/saved-just-now; unknown block type and unsafe embed URL refuse whole save unchanged; duplicate page/space/database titles refused; typed database cells (select options only, bounded numbers, real dates, duplicate columns refused, blank number stays blank); webclip requires source URL, photo/voice/scan file not uploaded/stored named; filing appends provenance block once, page delete returns filed captures to inbox; comments notify nobody, suggestion changes nothing until accepted; invites list-only not notified/no access, aggregates labelled list entries; delete exact-name confirm; export excludes share links/invitee names; import dedupe/rejections named, imported pages no slip; cross-user isolation pinned; legacy pages/databases/versions/comments/shares read through.
- Held: manifest label/tier/icon Home pass; concept picture binary for PR (concept-herbarium.webp); Lora/Cabin/Lekton font loading if wanted with tests/setup.ts; Writing/Whiteboard/Reading Room link-only labelled, Files via export (Calendar counted transfer).
- Unsurfaced/unbuilt named: real-time co-editing presence/cursors, readability/cross-reference/version-diff analysis panels, API hub, tooling gallery, guide panel, mentions graph view (backlinks/outgoing shown on page), old workspace editor panels; file uploads for photo/voice/scan, public editing, invite emails/notifications, per-person access grants, autosave/offline, database board/gallery/formulas/relations, page covers/specimen illustrations, signed-out herbarium browsing beyond existing read-only shared route.
- Remaining after Docs: 45 of 50 (Tier 1: 12, Tier 3: 33). Next: Whiteboard.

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

Title: `Docs: The Herbarium (held redesign, money off)`

Body outline:
- One app: Docs redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
