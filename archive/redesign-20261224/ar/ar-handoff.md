# Handoff — AR · Magic Window (`redesign/ar`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: AR
- GitHub branch: `redesign/ar` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `13152f08631e6ecfbf53b2f99d710e14f5eedef6`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/ar/APPROVED-LOOK.md`
- Concept picture: `concept-magicwindow.webp` in `~/workspace/lens-redesign/ar/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/ar-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/ar/page-client.tsx` (M)
- `concord-frontend/components/ar/MagicWindowBoard.tsx` (A)
- `concord-frontend/tests/ar-magicwindow.test.tsx` (A)
- `docs/lens-dossiers/ar.md` (A)
- `server/domains/ar.js` (M)
- `server/tests/ar-magicwindow-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/ar-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## AR — Magic Window (Tier 3) DONE local
- Branch `local/ar-held-20261224`, head `13152f08631e6ecfbf53b2f99d710e14f5eedef6`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR/merge/deploy.
- 6 files: `server/domains/ar.js` (+window-board aggregate one count basis, scene status draft/archived with published derived from latest publish record stale/expired, publish gates archived/empty refused no link minted, invalid status/non-finite transform/zero scale refused, image-target assumedInputs+basis, basis on behaviorValidate/animationTimeline/render plan, scene-to-docs dispatch dedupe, window-export/import), `server/tests/ar-magicwindow-honesty.test.js` (11 pins), `components/ar/MagicWindowBoard.tsx`, ar page-client thin shell (SceneStudio/AssetLibrary+Sketchfab/SpatialDiagnostics stay mounted in Models/Anchors rooms — no editor capability dropped; old header stat tiles/floating preview/DTU button replaced by board aggregate/next-step/export), `tests/ar-magicwindow.test.tsx` (3), dossier created. No shared menu/top/Home/manifest/hooks; no new font; money off.
- Approved Magic Window Ramaj 2026-12-22 18:17 ET. Rooms Scenes · Models · Anchors · Behaviours · Animation · Publish once; dark glass, azure sole Publish scene (walk-verified rgb(47,123,255)), viewfinder corner brackets/floor grid/anchor rings/object markers at recorded transforms with coordinates, signature "An object anchors only when placement and tracking are confirmed — a draft floats until then". Concept inventions not reproduced: masthead/Saved-just-now/avatar, Live camera/Tracking good/1080p·60fps/drift 2mm (hero labelled schematic placement not a camera feed), Scene 04 dual status and +18-more count contradiction (groups/search denominators from records), QR+magicwindow.app while draft (no QR/link until confirmed publish on real origin), double-Z gizmo, green dots, meta honesty labelling, photoreal occlusion as fact.
- Depth/honesty: status derived never stored-as-published; anchor state stays placement-recorded/tracking-unconfirmed even published (no session confirmation stored back); inspector record-placement, layers opacity/visibility saved to record; behaviours trigger→action toggles + static validation basis does-not-run; spatial audio stated radius/volume/clip reference; animation keyframe tracks compile duration/frames/overlaps from stated keyframes; image-target heuristic with assumed inputs named per target; spatial geometry from recorded positions + stated extent, not a room scan; publish arm/confirm anyone-with-link expiry, QR payload exact URL, stale/expired in words, publishBySlug verify; WebXR plan features from anchor/objects, plan-not-session basis, screen fallback named; captures real canvas blobs via existing macro, board metadata only; counts reconcile scenes=published+drafts+archived rail=footer; isolation pinned. Walk-caught fix: duplicate accessible name "Run spatial mapping" vs embedded diagnostics — board action renamed "Check scene geometry"; publish expiry server-derived; viewfinder second polish (rings/tiles/coords/grid) then exact-final rewalk.
- Ecosystem: Docs counted transfer — populated spec sheet (objects/transforms, behaviours, anchor, publish state, tracking caveat, provenance+scene id) via existing dispatch, verified in receiving page blocks (10 blocks), deduped by title second send; Studio/Darkroom/Files link-only labelled; Sketchfab external catalogue named; export/import JSON verified (captures/publish links excluded by provenance, imported scenes draft).
- Proof exact-final populated TEST walk **21/21** `window89839631`, errors=[] — empty honest rooms once/no invented scenes/tracking/links → draft aggregate publish gated empty → two objects placed recorded transforms, studio editor + asset library mounted → viewfinder markers/inspector 0.42/layers, sole azure → behaviours tap/proximity toggled off, validate graph valid static basis, audio source → animation 4s/120 frames/2 tracks/no overlaps, model clip named → image targets stated vs assumed named, spatial geometry 2 anchors → real capture upload listed metadata, draft no link → publish arm/confirm real local link+QR payload+expiry, verify resolves 2 objects, session plan required local-floor+plane-detection fallback screen-ar → Docs send + dedupe + receiving verified → archive aggregate 2=1+0+1 → export verified (2 scenes/2 targets/provenance) → import deduped → dashboard aggregate/viewfinder/published → fresh-load true-390 new context every room overflow 0, desktop+mobile screenshots inspected → zero page errors.
- Tests: server **51/51**, 11 suites (magic-window honesty 11 pins, domain parity, scene persistence, publish-by-slug DB, image-target delete); frontend **3/3** new board suite; ESLint touched 0 errors/2 warnings (board load + inspector draft sync patterns); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; hero schematic not camera/3D (real viewport SceneStudio in Models); tracking confirmation not stored back from sessions; QR as payload URL not rendered QR image on board; animation tracks compile not persisted to scene, scalar values linear easing; image-target stated dimensions/counts no pixel upload on board; captures taken on studio canvas, board metadata/delete; catalogue assets referenced not vendored; Studio/Darkroom/Files link-only. Evidence `~/workspace/ar-build/` screenshots 00 side-by-side + 01–09 + concept + export-download.json, CONCEPT-CRITIQUE.md, walk.mjs, walk.log, pins-first/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **35 of 50 done, 15 remaining**. Next: **Observe**. Quality checkpoint 7 due after Observe, before Telecom.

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

Title: `AR: Magic Window (held redesign, money off)`

Body outline:
- One app: AR redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
