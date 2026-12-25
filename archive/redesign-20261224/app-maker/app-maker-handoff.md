# Handoff — App Maker · Lively Studio (`redesign/app-maker`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: App Maker
- GitHub branch: `redesign/app-maker` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `9decaf4af9696d2508f7a76f280e3a0b5441088d`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/app-maker/APPROVED-LOOK.md`
- Concept picture: `concept-lively-v2.webp`, `concept-modelkit.webp` in `~/workspace/lens-redesign/app-maker/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/app-maker-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/app-maker/page.tsx` (M)
- `concord-frontend/components/app-maker/LivelyStudio.tsx` (A)
- `concord-frontend/tests/app-maker-lens-states.test.tsx` (M)
- `concord-frontend/tests/app-maker-lively.test.tsx` (A)
- `concord-frontend/tests/app-maker-n-shortcut.test.tsx` (M)
- `docs/lens-dossiers/app-maker.md` (A)
- `server/domains/appmaker.js` (M)
- `server/tests/appmaker-lively-kit-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/app-maker-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## App Maker — Lively Studio (Tier 1) DONE local
- Branch `local/app-maker-held-20261224`, head `9decaf4af`, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 8 files: `server/domains/appmaker.js` (+kit-board/starter/export/import/calendar beside existing projects/editor/data/workflows/preview/deploy/versions/library/connectors/bindings/quest/market), `server/tests/appmaker-lively-kit-honesty.test.js`, `components/app-maker/LivelyStudio.tsx`, app-maker page thin shell (old Studio/Compute/Apps/Packages panels unmounted do-not-rewire), `tests/app-maker-lively.test.tsx`, lens-states + n-shortcut contracts rewritten to Lively rooms/kit-board/bare-N focus, dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Lively v2 Ramaj 2026-12-22 17:47 ET (v1 Model Kit rejected boring). Rooms Apps · Editor · Data · Workflows · Connectors · Components · Ask · Code · Preview · Publish · History once; warm off-white/chunky cards/coral sole primary/category-coloured numbered parts (unique numbers). Starter seeds real saved page+table+workflow, draft; part snaps in only on page save, unsaved labelled, Preview renders saved state only + warns unsaved, editor/preview agree; tables schema-only (no invented row counts, preview rows session TEST); workflows plain words On/Off saved, send_email/call_api recorded rules not executed; connectors public-URL only (private refused walked), credentials never stored/exported, test reachable only from real probe; components publish/install free, installs real, nothing sold; Ask deterministic checklist labelled not chat/AI; publish = confirmed snapshot only, no hosted URL, Copy link disabled, step 5 drawn only on snapshot, diff +/− counted from stored snapshots, restore auto-saves first; export content-verified no credential material, import deduped/invalid refused; counts reconcile total=draft+snapshot, shown +N more search.
- Proof: exact-final populated TEST walk 20/20 after second polish (`kit08500132`: empty honest/rooms once → Inventory starter draft → Chart unsaved → Preview warns → save snaps → preview rendered saved/TEST labelled → table+field schema → workflow On + add → private connector refused "target blocked" → component save/publish free/marketplace → Ask next step 5 → publish draft/copy disabled → snapshot confirmed no link → Calendar confirmed+deduped → +1 part snapshot History diff +1/−0 → export verified → import deduped); fresh-load true-390 every room overflow 0; server kit pins 5/5, relevant suites 37/38 + macros 24/26 with 3 connector failures all example.com assessPublicUrl under no-egress DNS, same failure proven at HEAD base (domain file swapped to HEAD, rerun, restored) — pre-existing/environment, not hidden; frontend 8/8 (3 new + 4 states + 1 n-shortcut); ESLint touched 0 errors/49 warnings; zero page errors; full typecheck not claimed.
- Critique/polish: canvas list rows → type-true part rendering (heading/app button/input pill/table field chips/chart refuses invented plot); empty screenshot loading frame fixed by walk wait. Concept nits not reproduced: garbled palette/repeated part numbers, two coral primaries, unverified saved/live, invented counts/value/avatar, Ask AI badge, confetti over controls.
- Held/unbuilt: manifest/Home pass, concept binary for PR, hosted URL/team link/Messages share (no hosting), persistent app rows, workflow email/API execution, non-probable connector kinds named, quest-graph/NPM/scaffold/complexity panels unmounted records preserved, freeform drag positioning (order is layout). Calendar + Files counted; Database/Agents are in-studio rooms, Messages link-only held named.
- Evidence: `~/workspace/app-maker-build/screenshots/00-concept-vs-build.png` + 01–11 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`.
- Count basis 50 incl. Restaurant: done 15, remaining 35 of 50 (Tier 1: 2, Tier 3: 33), next Game Design. Quality checkpoint 3 after Game Design, before Agents. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `App Maker: Lively Studio (held redesign, money off)`

Body outline:
- One app: App Maker redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
