# Handoff — Voice · The Sound Spectrograph (`redesign/voice`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Voice
- GitHub branch: `redesign/voice` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `dd621c52eea7298063a8abeba8a11182a9864264`
- Base main: `6c4e591a51b4cc936d2112f4cfe30d9d58d323a2`
- Approved look: `~/workspace/lens-redesign/voice/APPROVED-LOOK.md`
- Concept picture: `concept-spectrograph.webp` in `~/workspace/lens-redesign/voice/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/voice-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/voice/page.tsx` (M)
- `concord-frontend/components/voice/Spectrograph.tsx` (A)
- `concord-frontend/tests/voice-lens-states.test.tsx` (M)
- `concord-frontend/tests/voice-spectrograph.test.tsx` (A)
- `docs/lens-dossiers/voice.md` (A)
- `server/domains/voice.js` (M)
- `server/tests/voice-spectrograph-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/voice-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Voice — The Sound Spectrograph (Tier 1) DONE local
- Branch `local/voice-held-20261224`, head `dd621c52eea7298063a8abeba8a11182a9864264`, base/main `6c4e591a51b4cc936d2112f4cfe30d9d58d323a2` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 7 files: `server/domains/voice.js` (+strip-board/create/attach-audio/consent/voiceprint-enroll/shared-detail/export/import/calendar beside existing recordings/live/meetings/voiceprints/shares/comments/translate; live+meeting finalize stamp timing "live"), `server/tests/voice-spectrograph-honesty.test.js`, voice page thin shell (old booth/transcripts/meetings/repos/analyze/chat/mesh panels unmounted do-not-rewire), `components/voice/Spectrograph.tsx`, `tests/voice-spectrograph.test.tsx`, `tests/voice-lens-states.test.tsx` (four-state contract rewritten to strip-board channel, Retry preserved), dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Spectrograph Ramaj 2026-12-22 17:35 ET. Rooms Strips · Record · Shared with me · Speakers once; putty/black/chartreuse sole action, strip hero full width, paper strip + ruler + speaker bands, list/search/filters exact counts, transcript soft-highlight/edit/highlight/copy/comment, right rail summary/action quotes/talk time/speaker consent/shared. Strip only from stored audio peaks (decoded actual file, upload-raw transport) or stated timecodes (bands); untimed/legacy no strip, legacy pseudo-timecodes suppressed (startSec null); consent tick recorded before mic/upload/live/save; Chrome/Google + Concord-server storage disclosed; deterministic summary labelled, AI opt-in labelled, action owners not assigned; talk time segment spans sum 100, untimed word share labelled; voiceprint agreement required, nearest-within-0.35 not identity proof, vectors never in board/export; sharing notifies nobody, collaborator-only detail; meeting bot does not join external meeting (live session here); translation MyMemory disclosed ≤60 lines partial labelled.
- Proof: exact-final populated TEST walk 18/18 after second polish (`strip03452783` + collaborator `stripb03452783`: consent gate → timed strip 58/42 → highlight/summary/action → comment/share → untimed no-strip word-share → stored-audio WAV upload peaks + stream + click-seek → live typed lines finalize 84/16 → meeting + Calendar confirmed/deduped → export verified/no vectors → import dedupe + probe 1/1/1 → speakers gate → collaborator opens/comments → fresh-390); fresh-load true-390 every room overflow 0; server 70/70 across 6 voice suites (8 new pins); frontend 15/15 (4 new + 4 lens-states + 7 full-build unmounted); ESLint touched 0 errors/57 warnings; zero page errors; full typecheck not claimed.
- Walk-caught fix: JSON base64 media upload refused 413 upload_truncated (sanitizer 10k cut) — rewired to `/api/media/upload-raw` with CSRF header; decode failure draws nothing. Second polish: full-width hero, labelled band blocks + ruler hairlines, duration field for talk-time basis, plural fix.
- Held/unbuilt: manifest/Home pass, concept binary for PR, booth takes/effects/chat/mesh/repos/analyze panels unmounted records preserved, frequency spectrogram burn/zoom/speed/pause-marking (no stored spectrum), external bot joining, sending notes/invites, diarization from audio alone. Mic record + voiceprint sample/identify + SpeechRecognition captions not walked headless (no mic; typed lines + upload path walked, gates/labels pinned); translation wired+disclosed not walked upstream. Docs/Messages link-only; Calendar + Files counted.
- Evidence: `~/workspace/voice-build/screenshots/00-concept-vs-build.png` + 01–09 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`, `test-tone.wav` (TEST tone).
- Count basis 50 incl. Restaurant: done 10, remaining 40 of 50 (Tier 1: 7, Tier 3: 33), next Fashion. Quality checkpoint 2 after Fashion (Forecast/DIY/Creator/Voice/Fashion), before Automotive. Not ready: later push choice, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Voice: The Sound Spectrograph (held redesign, money off)`

Body outline:
- One app: Voice redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
