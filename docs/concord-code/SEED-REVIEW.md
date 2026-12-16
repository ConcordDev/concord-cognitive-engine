# Seed scrub review (CC-MEM-04 gate)

**Status: waiting on Dutch.** The seed writer (CC-MEM-04) stays **off and unbuilt** until Dutch signs off. Nothing here loads the seed or exposes it to anyone. Neither the scrubbed seed nor the sample is committed; both stay outside the repo, because the scrub CLI refuses output paths inside the repo.

**What Dutch needs to do:**
1. Read the two **suspect** records at the top.
2. Read the "Judged clean, but your call" notes.
3. Skim a few clean records.
4. Reply OK, or name what to change.

Date: 2026-12-03. Reviewer: Claude (session-assisted).

## What ran

| Step | Result |
|---|---|
| Seed candidates | 2,321 records, produced by `scripts/concord-code/seed-extract.mjs` (CC-MEM-01, #2706) from `audit/fix-list` on main. Skipped by the extractor: 215 with no fix note and 104 still open. |
| Scrub, rules as first shipped in #2729 (`seed-scrub/1`) | **Gate FAILED.** Pass 2 found 320 survivors. **All 320 were slug identifiers, and none was a secret:** ticket ids such as `FIX-world-creator-012`, group names such as `gb1538-lens-run-genus`, and one file name `script_1.js/untitled.js`. Pass 2 flagged any 20+ character token containing a digit. |
| Pass-2 fix | Pass 2 no longer counts a token made only of slug pieces: lowercase words, numbers of up to 6 digits, and short codes like `gb1538` or `a11y`. Mixed-case or interleaved letter/digit runs are still caught, even with dashes. Pinned both ways in `seed-scrub.test.js`. |
| Corpus-wide leak scan (independent of the scrub's rules) | Found **two leak classes the rules did not cover**: build-lane worker names `muse-b4` … `muse-b11` (7 records) and the owner's name (1 record, HV-04). |
| Rule fix | Added a `worker` rule for `muse-bN` names, added the owner's name to the default deny list, and added both as hard pass-2 canaries. If pass 1 misses either, the gate fails. Pinned in `seed-scrub.test.js` (9/9 pass). |
| Scrub after the fixes | **Gate PASSED:** 2,321 records, 0 pass-2 survivors, 539 records changed by the scrub. |
| Raw-seed strict scan | The raw seed (before scrubbing) has **0** PEM blocks, JWTs, provider keys (sk-, csk_, ghp_, AKIA, AIza, xox, hf_, gsk_), bearer tokens or email addresses. It has 3 home/workspace paths and 4 generic IPs (loopback, link-local, 10/8, 0.0.0.0). All 7 come out redacted. |

## Round 1 (before the rule fix): stopped, leak found

Round 1 drew 50 records from the first passing output, which still had the pass-2 fix only. The corpus-wide scan ran before I read them one by one. It found the worker-name and owner-name gaps, and round 1 contained one of them: **FIX-council-008 named two build-lane workers**. Verdict for that record: **leak**. The reason: internal process identities, the same class the scrub already removes for `zuko`, `hermes` and `haiku-lane`. The owner's name was not in round 1; it was found by the scan in HV-04. **The round-1 records were not reviewed one by one.** The rule was fixed and a fresh round was drawn instead, as asked.

## Round 2: 50 fresh records, after the rule fix

- **How picked.** 25 are the records the scrub changed most, ranked by placeholder count and then by size change. 25 are seeded-random from the rest. The seed string is in the review script. None overlaps round 1.
- **Result.** **0 leak · 2 suspect · 48 clean.**
- **How each record was checked.** I read each record in full. I also checked every placeholder in the sample against the raw text: every `[secret]` replaced a code identifier, a test path, a branch name or a long commit hash. **None replaced a credential.**

### Judged clean, but your call
- **Bare build-lane codes survive:** `B3`, `B4`, `B6`, `B9`, `B11`, as in "B11's import-names suite" and "Slice B9 batch push". These are short lane labels. They name no person or host, and the same letters also mean batch slices. I did not scrub them, to avoid eating "B9 batch" everywhere. Say so if you want them gone.
- **Tracker refs stay:** `CB-0614`, `GB-1538`, "founder ruling", "office", "desk", "seat", and commit hashes. The repository is **public**, so these and the public-repo file paths are already published. They are not private-repo content.
- **Product names stay:** Claude, ChatGPT, Codex and gpt-oss appear as product names in a few records, not as accounts.
- **Over-redaction (usefulness, not safety).** The scrub is heavy-handed on code: dotted names like `council.list` become `[host]`, and long identifiers become `[secret]`. About 23% of records carry a placeholder. That costs the memory some precision but leaks nothing. Tuning it is a later, separate change, and it would get its own review.

### What this review is not
- **It is not proof the seed is safe.** It covers 50 of 2,321 records read by one reviewer, plus pattern scans. A clean sample shows the rules held on what was read. Other records could still hold something no rule or scan looks for: a person's name that is not on the deny list, for example.
- **Only Dutch can sign off.** Until Dutch does, the header the scrub writes keeps `signedOff: false`, and CC-MEM-04 stays held.

## SEC-export check: how seed DTUs stay off the public lens-mirror path

**The path.** `syncDTUToLensArtifacts` (`server/server.js`) copies a DTU into `STATE.lensArtifacts` as a `dtu-auto-sync` artifact that other members can browse. That was the 2026-11-09 export leak (HV-03).

**Result: today the seed cannot reach it.** Three walls keep it out, each pinned in `server/tests/concord-code/seed-export-path.test.js` (3/3 pass). I removed wall 1 and wall 2 in a scratch copy, and their pins failed.

1. **The seed is not a DTU.**
   - `createPatternMemory().loadSeed` puts records in the pattern memory, as owner `__CONCORD__`, read-only. It writes nothing to `STATE.dtus` or `STATE.lensArtifacts`.
   - `memory.js` has no reference to the DTU store or the mirror (pinned).
   - An unsigned seed (`signedOff !== true`) does not load at all.
2. **The mirror only takes public DTUs that have an owner.**
   - It returns early for `private`, `internal`, `followers-only` and `scope: user`.
   - It also returns early for anything that is not `public` / `published` / `marketplace`, and for anything with no owner (pinned on the source).
3. **Exports are owner-scoped.** `dtuBelongsInLensExport` refuses a `__CONCORD__`-owned DTU for every member, including `admin` and `system` (pinned).

**The rule for CC-MEM-04, when Dutch signs off:**
- The seed writer loads through `loadSeed` (or `cc_patterns` rows with owner `__CONCORD__`) only.
- **It must never create a DTU from a seed record.**
- If a later design truly needs one, it gets visibility `internal`, and it needs its own review before merge.

**Not covered.**
- **Indirect copying.** These pins cannot see code that copies pattern text into a DTU indirectly, for example a model answer that quotes a seed snippet and is then saved as a public DTU. Retrieval hands seed text to the model as evidence. Whether a member's saved output may quote it is part of Dutch's sign-off, not something this check proves.
- **No re-review.** No scrub rule changed in this check, so the round-2 sample was not re-drawn.

## Records (suspect first, then clean)

### FIX-urban-planning-010 — **suspect**
Keeps a site longitude (-122.03) from a QA walk. That is city-level, but it may be a tester's real location. Dutch's call.

<sub>sample #2 · picked as: most-changed · placeholders in record: 4</sub>

```text
title: Sun / Shadow table shows times only in UTC
lens: urban-planning · severity: low · status: FIXED_PENDING_VERIFY · group: utc-only-sun-study-times
fix_note: Built by [name] from [name]'s design (premise of record, CB-0615). The Sun/Shadow study (ZoningSiteAnalysis SunStudyTool) rendered only UTC: a 'UTC hour' column and a 'Peak sun (UTC)' summary, so a walked site at -122.03 read its noon peak as 20:00 with no local frame. Added a Local solar column + a local-solar reading in the peak-sun summary: local mean solar time derived from the studied site's longitude (UTC + lng/15, server-echoed [host]), labelled honestly as solar time with a footnote stating it is mean solar time, NOT civil time (no timezone database in-tree). UTC column and summary kept entire. For the walked longitude solar noon lands ~12:08 local solar, matching the ticket's expectation. Pins: [secret].test.mjs (fails 0/4 on pristine head as a set with 009).
fixed_commit: 0bfe66bfd
```

### FIX-creative-writing-007 — **suspect**
Keeps the QA walker label 'qa5'. The account-id rule needs a separator (qa-5, qa_5), so it misses this. It is the only occurrence in all 2,321 records.

<sub>sample #21 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Per-row CSV export omits body column (JSON has title+body)
lens: creative-writing · severity: low · status: FIXED_PENDING_VERIFY · group: csv-serializer-field-omission
fix_note: The Creative Writing per-page CSV export dropped the writing itself: the JSON export is project-get's result verbatim ([host] is the manuscript prose, scenes carry their own body), but the hand-rolled CSV serializer emitted neither — the scene shape listed id/title/chapterId/order/wordCount/status and the project shape id/title/genre/targetWords/wordCount/timestamps. The serializer is now an exported buildPageCsv that appends a body column in both shapes ([host] for the single-row shape, [host] per scene), with the page's existing csvCell quoting multiline prose safely. Suite concord-frontend/tests/creative-writing-csv-body.test.tsx 3/3, including the ticket's qa5 shape (project with body, no scenes); the pristine page fails all three pins; eslint clean.
pins: concord-frontend/tests/creative-writing-csv-body.test.tsx
fixed_commit: 0ef38814b
```

### FIX-import-005 — **clean**
Worker names now read [name]. The bare lane code 'B11' survives (see notes). Founder ruling and CB ids are public-repo tracker refs.

<sub>sample #1 · picked as: most-changed · placeholders in record: 4</sub>

```text
title: Text fields accept blank, 600 characters and huge negative numbers with no limits
lens: import · severity: low · status: FIXED_PENDING_VERIFY · group: blank_action_input_runs_silently
fix_note: The Row Analysis inputs took anything silently. The priced, reproducible leg: Map Fields with a blank 'Map to fields' input ran the action and rendered a silent '0 mapped' board \u2014 the form now refuses before the call with the requirement stated in the result area ('Enter at least one target field to map to (comma-separated).'), and the mapFields result renderer surfaces that error instead of a zero board. Dedup keys are deliberately NOT blank-guarded: blank there means 'all columns', as its own placeholder documents. Two legs are named, not fixed: (1) a character limit for field-name lists \u2014 no governing limit for import field names exists anywhere in code (the import domain cleans none, and the names land as row keys), so a number would be invented policy; it is a product call for the desk; (2) 'huge negative numbers' \u2014 this surface has no numeric input (the only number, previewCount, is fixed in code), so there is no numeric field to bound. Pin: tests/import-names.test.ts (guard + error surfacing); import suites green (10/10). FIELD-NAME LIMIT LEG (founder ruling 7 — 120 characters, standing rule; built by [name] under the CB-0614 reassignment, base fix above by [name] @ 31e5d8279): the cap now exists and is enforced — server importdomain.js refuses any field name over 120 characters in mapFields (source and target lists) and detectDuplicates (key fields), the refusal naming the limit and the offending length; ImportDeskPanel refuses first for both typed lists with the limit named in the result area. Exactly 120 is accepted. Pins: [secret].test.js 5/5 in a mirror (pristine 2 pass/3 fail — passes are the acceptance cases by design) + FE source pin [secret].test.ts; B11's import-names suite still green; import-domain-parity 14/16 with the same 2 failures on pristine bytes (pre-existing).
pins: tests/import-names.test.ts
fixed_commit: d4e98ce06
```

### FIX-society-004 — **clean**
Engineering text only. Over-redacted ([host], [id], [secret] stand for code identifiers).

<sub>sample #3 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Agent event checkboxes don't match what's saved; Test Agent returns a canned line
lens: society · severity: low · status: FIXED_PENDING_VERIFY · group: the form collected a set and the save path kept one element of it (plus a silent default), so the stored record systematically disagreed with the selection it claimed to save
fix_note: AgentBuilder's monitor form collected a SET of event checkboxes, but handleCreate persisted only monitorEvents[0] as the schedule's single spec — and silently substituted 'sensor:anomaly-detected' when the set was empty — so the saved agent never matched the form (checked anomaly, saved health-degraded by click order; checked nothing, saved anomaly). A schedule holds one event trigger ([host]), so the fix saves the selection truthfully in that shape: one event schedule per checked event, same agentId/name/goal — the saved set now equals the checked set. An empty selection refuses in words in the form's message area ('Select at least one event to watch — nothing was created.') instead of inventing a default. Test Agent's monitor line was a canned string naming the anomaly event whatever the config; it is now built from the actual selection ('Log system:health-degraded and notify #ops channel'), and says so when nothing is selected. Pins: concord-frontend/tests/society-[id] — two checked events produce exactly two createSchedule calls with those specs; empty selection produces none and shows the refusal; the test line names the configured event and never the canned one (3/3; the neighbouring [secret] suite that also renders AgentBuilder stays 10/10).
fixed_commit: cfa59255766
```

### FIX-ux-suite-005 — **clean**
Engineering text only; [host] marks over-redacted macro names.

<sub>sample #4 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Assistant is not grounded in this lens
lens: ux-suite · severity: low · status: FIXED_PENDING_VERIFY · group: missing-surface
fix_note: The Chat analyst arriving with the UX Suite context got a label and no data: buildLensFactsBlock's provider map covered analytics and conkay only, so this domain returned an empty block and the analyst answered ungrounded (or invented figures, the failure the grounding rule exists to prevent). fetchUxSuiteFacts now mirrors the Component Workbench's own two reads verbatim — [host] (catalogued component count, per-group counts, catalog source) and [host]-list (the caller's starred components) — with the module's grounded-or-decline contract: present zeros stated as facts, a failed read named as unreadable, total failure yields a decline block, and the lens carries its own decline rule. Same shared-layer pattern as the existing analytics/conkay providers (GB-1081). Pinned by concord-frontend/tests/ux-suite-[id] (7 tests, in commit c9b69459b); the analytics and conkay provider suites stay green.
fixed_commit: 3babc9f6df47700f7a21a725af3316137705413e
```

### FIX-attention-005 — **clean**
Engineering text, commit hash and PR number from the public repo.

<sub>sample #5 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Ask from Attention does not answer about this lens and can surface an unrelated Materials conversation [RCA-ask-silent]
lens: attention · severity: medium · status: FIXED_PENDING_VERIFY · group: RCA-ask-silent
fix_note: Grounding leg FIXED (RCA-ask-silent genus, claim CB-0587): the Ask from Attention punted ('Which lens are you looking at?') because the analyst got a context label and none of the lens's live state. fetchAttentionFacts now grounds the Chat analyst in the Attention surface's own reads at send time — [host] (active threads, queue, current focus, completed) + the Threads desk's top thread — under the module's grounded-or-decline contract with an Attention decline rule, the GB-1081 shared-layer pattern beside the analytics/conkay/ux-suite providers. The ticket's thread-surfacing leg (an unrelated Materials conversation surfaced at launch) is NOT this fix: the thread-filing machinery stands rebuilt at head (545ed1873, pre-walk; [id] recovery #1926) and that leg returns to the desk's post-deploy re-walk bucket, named in CB-0587's SECTION DONE. Pins: concord-frontend/tests/ask-genus-[id] (attention cases incl. the numeric status shape + the decline).
fixed_commit: 88b5562955f6fc431adceff3ba4a1f6b04137c86
```

### HV-02 — **clean**
Public-repo file paths and commit hashes; [secret] marks over-redacted hashes.

<sub>sample #6 · picked as: most-changed · placeholders in record: 3</sub>

```text
lens: null · severity: null · status: FIXED_PENDING_VERIFY · group: harvest-main-sync
fix_note: Main-to-branch cockpit sync (Mega Plan v2 HV-02, claim CB-0639): cherry-picked main's cockpit fix [secret] onto the fix branch at head 4cc25eafa (local pick [secret], clean, zero conflicts; the branch's cockpit files differed from main's by exactly this fix, so no drift needed resolving). 5 files: server/lib/cockpit/engine.js, executor.js, result-summary.js + server/tests/cockpit/desk-script.test.js, result-summary.test.js. Acceptance: the new result-summary case (plain objects without preferred keys still produce text) FAILS on the pristine head (5 pass / 1 fail, de62be652's test file run against pristine code) and PASSES after the pick; affected cockpit set 38/38 (result-summary, desk-script, engine, executor, scenario-32); full cockpit suite 263/264, the sole failure ([id] 'Agent returned empty' panel pin) verified identical at the pristine head, pre-existing and not introduced. git diff <head> origin/main -- server/lib/cockpit server/tests/cockpit is EMPTY after the pick; cockpit flag defaults unchanged (flags.js untouched by the pick; new-behaviour flags stay off by default).
pins: server/tests/cockpit/desk-script.test.js, result-summary.test.js
fixed_commit: fe07f40eef51b35d42934470685d9a8e0539897b
```

### FIX-crafting-004 — **clean**
Engineering text only.

<sub>sample #7 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Pieces are name-only: no materials, steps, photos, status or calculators
lens: crafting · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-unwired-surfaces
fix_note: Pieces were name-only and clicking a piece opened nothing. PATCH /api/crafting/recipes/:id is widened with an optional validated project record (materials <=50, steps <=100, status enum, photoUrl http(s) or empty, notes <=2000; every refusal names its field; title required only when no project is sent; owner-scope unchanged) stored in [host]. The bench reads projects from the recipes list, clicking a title opens the piece, the editor carries status/photo/materials/steps/notes with live estimators, and the row prices the record. Save button relabelled 'Save piece' (declared updates to crafting-bench-lifecycle + [secret], including the PATCH wire assertion). Reference: Ravelry project records (GB-1496). Pins: [secret].test.tsx 3/3, NC 3/3 fail on pristine; three neighbour failures (f7 empty-name, bench-dtu publish x2) reproduce identically on pristine base bytes. Server route suite desk-CI-run (needs the DB), not run locally.
fixed_commit: b424f7a17
```

### FIX-crypto-013 — **clean**
Short engineering note. [secret] replaced the words 'token approvals' (the key=value rule fires on 'token'); no credential.

<sub>sample #8 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Approvals refresh leaves five Loading placeholder rows with 0 approvals
lens: crypto · severity: low · status: FIXED_PENDING_VERIFY · group: [secret]
fix_note: Approvals with no wallet no longer shows loading rows forever (loading starts only when there is a wallet); it says 'Select a wallet to see its [secret]'; pin [secret].test.tsx
fixed_commit: 19f626f6e
```

### HV-04 — **clean**
The owner's name and the home-directory paths now read [name] and [path]. 'Mac' and 'office' name no person or host.

<sub>sample #9 · picked as: most-changed · placeholders in record: 3</sub>

```text
lens: null · severity: null · status: FIXED_PENDING_VERIFY · group: seat-silence-invisible-no-heartbeat
fix_note: Builder and walker heartbeat — die loudly (Mega Plan v2 Track A / HV-G0, claim CB-0629). Built scripts/fleet/heartbeat.mjs: `beat <seat> --claim <id>` touches [path] (JSON {seat, claim, updatedAt}); `watch` appends exactly one 'NOTE: <seat> SILENT 30m on <claim>' line per silence via bridge-append only (never edits the bridge directly) and re-arms on a fresh beat; `release` removes the .hb ([name]/office only, procedural); `status` lists ages. Injected clock via HEARTBEAT_NOW/--now; HEARTBEAT_DIR and HEARTBEAT_BRIDGE_APPEND overrides for tests. Pin scripts/fleet/__tests__/heartbeat.test.mjs passes 1/1 (29m → no flag; 31m → exactly one flag; same silence never twice; a new silence re-flags; released claims never flag) and fails pristine — scripts/fleet/ is absent at FETCH_HEAD f4f9ee8a1. End-to-end smoke against the real bridge-append (temp BRIDGE_FILE): one flag entry appended at 31m, none added by a second pass at 60m. Mac deliverable: identical file written to [path] (6,037 B, sha256 byte-identical to the repo copy); the executable bit and watcher scheduling (launchd/cron) on the Mac ride the desk/Mac route, named in the SECTION DONE. Nothing VERIFIED; #2356 stays draft; batch-and-hold — push lands on the office's window.
pins: scripts/fleet/__tests__/heartbeat.test.mjs
fixed_commit: 282632559
```

### FIX-agriculture-009 — **clean**
Engineering text; CSS colour token only.

<sub>sample #10 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: A11y: typed text in dialog inputs nearly invisible (dark on dark); faint small labels; unnamed controls; deletes have no confirmation in Records
lens: agriculture · severity: low · status: FIXED_PENDING_VERIFY · group: single-issue-a11y-remainder
fix_note: Agriculture record EditorModal: the Field wrapper rendered a <label> with no htmlFor around controls with no id, so every dialog field was programmatically unnamed. Field now generates an id (useId), links the label via htmlFor, and composes placeholder:text-gray-400 onto each control ([host] placeholder is gray-500); the lens’s 3 remaining dim text instances raised one step. A11y legs only, per CB-0517: the delete-confirmation leg belongs to the StickyDeleteConfirm genus and stays open there. Typed-text leg NOT reproducible from code — [host] is text-white on lattice-surface #12121a — left to the desk’s live re-walk. Pattern: linked label/control (WAI form-label pattern). Pinned by [secret].test.tsx + shipped agriculture suites 20/20.
fixed_commit: 575db3e8d
```

### HV60-2144 — **clean**
Public-repo paths, migration numbers and commit hash.

<sub>sample #11 · picked as: most-changed · placeholders in record: 3</sub>

```text
lens: null · severity: null · status: FIXED_PENDING_VERIFY · group: harvest-residual-superseded-on-branch
fix_note: HV-60 DIFFERS residual harvest, server cluster (founder ruling A; census [secret].md; claim CB-0645). VERIFICATION CLOSURE — NO CODE PORTED, stated plainly: the full head-to-PR delta read hunk by hunk shows the branch AHEAD of the PR on substance. server/domains/photos.js: the branch's detail macro carries the F4 fillPhotoMetaFromBlob behaviour (the PR returns the raw row) and its update macro carries altText/tags (the PR's update drops them); the share macro's async form matches the branch lib. server/routes/photos.js: the same two legs (async share; altText/tags on update). server/tests/photo-gallery.test.js: the branch's suite awaits the async sharePhoto and passes 8/8; the PR's suite run against branch code fails EXACTLY the four share cases (4/8) — its synchronous read of an async contract — and passes every other leg. Branch battery at head 8e990eee9: photo-gallery 8/8, photos-domain-macros 11/11, photos-routes 4/4. NAMED for the desk: one of the colliding duplicate-504 migrations is this feature's own [secret].js (against [secret].js) — the renumber is a desk call (506/507 already taken by SB-20/SB-21); the photos suites here run on table-local DBs and are unaffected, but any full-migration boot is blocked until it resolves.
pins: server/tests/photo-gallery.test.js
```

### FIX-social-020 — **clean**
Engineering text only.

<sub>sample #12 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Notifications: ~50 blank '1w ago' megaphone items; bell 99+
lens: social · severity: low · status: FIXED_PENDING_VERIFY · group: silent-actions
fix_note: The blank megaphone items and the 99+ bell were the autogen pipeline's operator proposals, misread as user notifications. [host] is a shared array: enqueueNotification feeds it genuine user notifications AND the cognitive worker's dtu_proposal candidates (a DTU payload, no title, addressed to no user, queued for operator review). The [id] /api/notifications routes listed and counted the whole array, so the panel mapped each proposal to a 'system' item with an empty message (the mapper finds no message/description in a DTU payload) and the badge summed every accumulated, never-read proposal as unread. The routes (list, count, read-all, read-one, delete) now apply one discriminator — isUserNotification (new server/lib/notification-queue.js) — alongside their existing targetUserId scoping: proposals never reach a user's list, count or badge, and the user surface cannot mark or delete them. The proposals stay in the queue untouched for their real readers (the state snapshot's operator view). Pins: new unit suite 2/2 (discriminator + a [secret] queue selecting exactly the caller's 2, unread 1, proposals intact); control with the discriminator disabled fails 0/2; server.js imports cleanly (boot smoke) and its diff is exactly the import + the five route applications (6 hunks, +9/-5).
fixed_commit: 64c0e9d65
```

### FIX-society-012 — **clean**
Engineering text only.

<sub>sample #13 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Export says 'Nothing to export' and excludes agents/charts (RCA export)
lens: society · severity: low · status: FIXED_PENDING_VERIFY · group: export-wrong-store
fix_note: Society lens export said 'Nothing to export' over the lens's own records: saved charts live in [host] (a share-id registry, not a [host] bag) and the agent schedules the autonomy tab's AgentBuilder manages live in [host] — neither is a store the shared export's legs read, and no export provider was registered for the domain. society.js now registers a lens export provider emitting the caller's own charts (ownership checked per record, exactly as wb-list-charts checks it) and the caller's agent schedules. Caller-scoped throughout; anonymous callers export nothing. Behaviour suite server/tests/society-export-provider.test.js 4/4 (pristine file fails the two positive pins). The fix was three-way merged over a concurrent wb-delete-chart addition on the shared branch; that work is preserved beside the provider.
pins: server/tests/society-export-provider.test.js
fixed_commit: b8879beda
```

### FIX-retail-013 — **clean**
Names the env var STRIPE_SECRET_KEY, not a value; the QA harness store slug in the title reads [secret].

<sub>sample #14 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Published storefront URL /shop/<slug> returns 404 'Page not found' although Settings shows Published (slug [secret])
lens: retail · severity: medium · status: FIXED_PENDING_VERIFY · group: missing-surface
fix_note: No /shop route existed, so a published storefront URL resolved nowhere. A [host]-public action and the app/shop/[slug] page now resolve a published storefront by slug. Sighting routed to the desk's batch-check list: the retail-domain-parity Stripe pin expects the old STRIPE_SECRET_KEY wording against the shipped [id] copy. Pins: retail storefront suite green; control fails on pristine.
fixed_commit: f4a1590190588c1bc91a5ae4c33896e94fb11278
```

### FIX-ghost-tracker-001 — **clean**
Worker name now reads [name]; the bare lane code 'B6' survives (see notes).

<sub>sample #15 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Lens data calls fail: 6x 400 from /api/lens/run; map shows 0 residues, Active hunts and Confront history stuck on 'Loading...', 'Scan for residues' does nothing
lens: ghost-tracker · severity: high · status: FIXED_PENDING_VERIFY · group: drift-alerts-producer-unwired
fix_note: CORRECTION ROW (desk build, founder-authorized 'Yes wire a producer', claim CB-0622) superseding the interim state in [name]'s row (a3af488a5): the drift_alerts producer B6 named back as a desk build is now WIRED. Premise ([path]): migration 316 created drift_alerts as the lattice drift store and named the lattice orchestrator its persistence target, but nothing ever inserted — drift-monitor's runDriftScan minted real alerts over real emergent state into the in-memory store only. The build: persistDriftAlerts in server/emergent/drift-monitor.js (id=alertId · type=drift_type=[host], all six monitor types · severity mapped info->low/warning->medium/alert->high/critical->critical with the original in context · detected_at epoch seconds · context {source: drift-monitor, data} with NO worldId — platform drift is world-agnostic) called from the orchestrator's runPeriodicDriftScan with its {db}; signature = stable drift identity (type + data with numeric readings blanked) so a re-firing drift keeps one map position, with a 24h unresolved-signature dedupe window against the ~15-min cadence. Read-side leg, named in the claim: ghost-hunt's residues worldId filter now treats rows without a context worldId as platform-global (world-stamped rows still match only their world) — the FE always passes a worldId, so without the leg the produced rows could never be served; detail renders the null world honestly. 'spectral' remains source-less by honesty: no detector emits it and none was invented; echo_chamber/self_reference/memetic_drift gain the real source. Pins: server/tests/drift-alerts-producer.test.js 5/5 hermetic (real scan over crafted emergent state -> persist -> served through the lens's own residues/detail macros; dedupe; no-drift; missing substrate named substrate_unavailable, never thrown) — fails on pristine head. The ghost-tracker-domain-parity suite is CI-only in this VM (its better-sqlite3 native binding SIGBUSes identically on pristine head); its world-filter expectations were read and are preserved by construction (all its fixtures are world-stamped). The lens's honest state changes from 'substrate never populated' to 'real residues when real drift fires'; live verification still belongs to the post-deploy re-walk — nothing here is VERIFIED.
pins: server/tests/drift-alerts-producer.test.js
fixed_commit: e356717bd
```

### HV60-2182 — **clean**
Engineering text, public-repo commit hash.

<sub>sample #16 · picked as: most-changed · placeholders in record: 3</sub>

```text
lens: null · severity: null · status: FIXED_PENDING_VERIFY · group: residual-superseded-by-branch-evolution
fix_note: DIFFERS residual harvest, FE cluster 1 (claim CB-0641; census: ABSENT class, coverage 0.732). ZERO-PORT disposition, premise-resolved at head 7df85affc (branch blob byte-identical to census head): the full diff (11 hunks, +30/-84) read hunk by hunk — every delta is branch-side evolution: a complete input-validation layer the PR lacks (scoreField/countField validators with named per-field errors, parse functions returning {items|suppliers, error}, actInv/actSup surfacing validation errors, forecast alpha range-checked 0.05-0.95, server message legs surfaced, [host]) plus the zinc-400 contrast floor and h2 heading order. The PR version silently coerces inputs with fabricated defaults (num() fallbacks quality 70 / on-time 80) — porting toward it would have deleted the branch's validation layer. Pins re-run on the branch state: supplychain-build-slices + supplychain-lens-states PASS; [secret] ([secret]) 3/3 after two env-path artifacts were cured in the harness (cwd-relative source reads), zero zinc-500/600 confirmed in the branch file. Nothing copied; nothing VERIFIED.
fixed_commit: 7df85affc
```

### FIX-foundry-007 — **clean**
Engineering text only.

<sub>sample #17 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Published world cannot be unpublished or deleted (no Unpublish control; Delete disabled while published)
lens: foundry · severity: high · status: FIXED_PENDING_VERIFY · group: one-way-lifecycle
fix_note: Founder ruling A (2026-11-13, design-call walk item 3 of 5): Unpublish first, then Delete. Premise refined by the premise check: the server lifecycle was already complete — [host] exists in server/domains/foundry.js (creator-scoped; deletes the overlay worlds row when unvisited, archives it when visited; returns the world as draft), [host] already refuses a published world with world_published + 'unpublish before deleting', and the studio surface (FoundryCanvas) already wires unpublishWorld. The one-way trap lived only in the page-level surface the lens mounts as its front door: FoundryWorldsPanel offered no Unpublish control at all, and its Delete (already the platform-standard StickyDeleteConfirm two-step) is disabled while a world is published — so from that surface a published world could never come back. Fix (FE only): the panel now renders an Unpublish button on published rows, calling [host] and swapping the returned draft row in place; a published row also carries the words 'Unpublish to delete' beside the disabled Delete; once unpublished, Delete enables and completes behind the existing two-step confirm. No server change; no delete-while-published path anywhere. Evidence: two new pins in FoundryWorldsPanel.test.tsx (published offers Unpublish + Delete disabled + the hint; unpublish flips the row to draft and Delete completes behind the confirm; an unpublish failure alerts and the world stays published) — suite 6 passed / 1 failed, the one failure being the shipped 'populated' delete-flow test, which fails identically at pristine in this environment (pre-existing; the desk's CI is the arbiter).
pins: FoundryWorldsPanel.test.tsx
fixed_commit: bfa79ae33
```

### FIX-insurance-002 — **clean**
Mentions a client birth-date FIELD and the test value 'whenever'; no real person's data.

<sub>sample #18 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Overview counts disagree with Agency Workbench (0 policies/0 claims vs 2 FNOL claims, 4 certificates, renewal row); renewal says 'renews in 1d' with past schedule dates; client birth value 'whenever'
lens: insurance · severity: medium · status: FIXED_PENDING_VERIFY · group: split-stores-stale-derived
fix_note: Three legs, all in server/domains/insurance.js. (1) FNOL intake wrote only to the AMS store ([host]) — the book never saw the claim, so claim-list/overview counted 0 while the workbench showed the FNOLs; intake now also files the linked claim in the book ([host], fnolId/source stamped, claimId back-linked; fnol-list still reads the AMS store so nothing double-counts). (2) renewal-pipeline-list returned daysUntil/stage frozen at build time — a past-due row still read 'renews in 1d'; the list now recomputes both with the build's own formula and a past-due unbound row reads lapsed. (3) client-add sliced a supplied dob to 10 chars unvalidated, storing 'whenever' as a birth date; it now enforces the same real-date rule policy-create applies. The policies-count leg did not reproduce separately: coverage-summary and policy-list read the same [host] bucket under the same actor id. Suite server/tests/insurance-book-consistency.test.js 3/3 with fix, fails pristine. Landed in the Slice B9 batch push (code commits first, this records commit last).
pins: server/tests/insurance-book-consistency.test.js
fixed_commit: ae7baf9cf
```

### SB-30 — **clean**
Currency design notes; no amounts or balances of any person.

<sub>sample #19 · picked as: most-changed · placeholders in record: 3</sub>

```text
lens: null · severity: null · status: FIXED_PENDING_VERIFY · group: currency-conflation-legacy-column
fix_note: The legacy concordia_credits column was described in code comments as real-money Concord Coin while gameplay systems spend it as the gameplay currency — one column carrying two currencies with no map of which writer means which. SB-30 lands the map of record: server/lib/currency-map.js classifies all 16 in-scope server carriers (the 14 non-test writers + the map itself + world-economy.js) as GAMEPLAY -> Sparks, [id] -> Concord Coin, SPLIT by provenance (auctions, player-mail), or SHARED (currency.js), each with provenance and its executing SB row, per the founder-confirmed map (answer 2A: concordia_credits retires; gameplay earnings and costs are Sparks; [id] DTU sale proceeds are Concord Coin; FF_SPARKS_ECONOMY untouched and OFF; no balances moved). docs/economy/CURRENCY_MAP.md carries the human map. Six conflation corrections, comments only except player-corpse's internal SQL alias: currency.js header, achievement-engine.js, world-health.js, player-corpse.js (comment + the AS concord_coins alias renamed to the plain column), world-economy.js JSDoc, death-loot test header. Pin currency-map-complete passes 3/3 on the fixed tree and fails pristine. At landing (office call 2026-11-17) the fire-time base-blob guard re-verified all six edited files byte-identical to their build bases at live main f4f1f77ff, the three new files absent on main, and the carrier census re-run: 49 server carriers vs 48 at premise (+1 test file, excluded by the pin's own scope; the 16 in-scope carriers unchanged). Landed on branch [secret] as its own PR listing SB-30 only.
fixed_commit: c46292a3a0903c52db6eb93f17b7fac43cadc110
```

### FIX-photos-006 — **clean**
Engineering text only.

<sub>sample #20 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Edit offers only a single caption/title field; no tags, alt text or separate caption
lens: photos · severity: low · status: FIXED_PENDING_VERIFY · group: missing-alt-tags
fix_note: Photos had nowhere to store alt text or tags. Migration [secret].js adds alt_text + tags to [id] (guarded ALTERs, 468 pattern); updatePhoto accepts altText (<=300 chars) and tags (cleaned: lowercase, unique, <=40 chars, max 12, JSON-stored, parsed back to arrays; pre-504 databases degrade silently); listMyPhotos returns both; the REST route and [host] macro pass them through. The editor gains Alt text + Tags fields, grid img alt prefers alt_text, and tags render as chips.
fixed_commit: 1f186579414758029d7911b9053b475a9182f1de
```

### FIX-agriculture-012 — **clean**
Engineering text only.

<sub>sample #22 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Soil grid acres/sample strips minus sign (-1 becomes 1) without error
lens: agriculture · severity: low · status: FIXED_PENDING_VERIFY · group: silent_clamp_rewrites_input
fix_note: Soil-grid acresPerSample was silently clamped into 0.5\u201340 ([host]/[host]), so a typed -1 generated a grid at a rewritten value with no word, and the stored grid then displayed the clamped number as if entered. A provided value is now refused by name outside the range the clamp itself defined ('acresPerSample must be between 0.5 and 40'); absent still defaults to 2.5; the form states the same range before sending and the input carries min/max. Sibling row [secret] (longitude sign) was investigated in the same pass: every branch layer preserves the sign (form Number() parse with min=-180, create stores verbatim with range check, field-list returns it, both renders use toFixed directly) \u2014 a regression pin proving the signed round-trip rides this commit, and that row stays OPEN for the desk's live re-walk (the walker's prod record may carry its sign from its original creation path; a fresh field decides). Pins: server/tests/agriculture-domain-parity.test.js; agriculture suites green (74/74).
pins: server/tests/agriculture-domain-parity.test.js
fixed_commit: 5dfe239451c3175e2a0dc8fc2020b5f6f5ac482e
```

### FIX-urban-planning-006 — **clean**
Worker names now read [name]; bare lane code 'B4' survives (see notes).

<sub>sample #23 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Esc x1 and x2 leave the Export menu open (RCA-escape-focus-trap)
lens: urban-planning · severity: low · status: FIXED_PENDING_VERIFY · group: escape-focus-trap
fix_note: Founder reassignment (CB-0614/CB-0615): B4's six taken entire; B4's designs + verdicts are the premise of record. 006 was DESIGNED AND BUILT by [name] under batch-and-hold (staged in its [secret] tree) and landed by [name]. The shared ExportMenu had click-outside close, Cmd/Ctrl+E and arrow travel but NO Escape handling — Esc left it open with focus stranded. Escape in the menu key handler now closes + returns focus to the toggle (new buttonRef); the toggle closes on Escape when open and carries aria-haspopup=dialog + aria-expanded — the menu-button contract LensToolbar's own menu already honours. Shared file: base-blob guard verified (head blob e8b9dfb2a0 = B4's construction base). Pin server/tests/export-menu-escape.test.mjs (B4's): 3/3 on the build, 0/3 on pristine head — re-run both ways at this seat.
pins: server/tests/export-menu-escape.test.mjs
fixed_commit: 0bfe66bfd
```

### SB-15 — **clean**
Describes DM delivery design with placeholder senders A/B/C; no message content or users.

<sub>sample #24 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: DM realtime delivery only to the two participants
lens: null · severity: high · status: FIXED_PENDING_VERIFY · group: verification-closure-no-defect
fix_note: VERIFICATION CLOSURE — no production code changed; the surface already proves participant-only (premise enumerated first-hand at FETCH_HEAD, premise-sb15.md; confirms B3's SB-10 finding). The DM send (social-layer sendMessage) creates a notification for the RECIPIENT ONLY whose content is 'New message from <senderId>' — the message body is never placed in it; the socket leg (server.js's social emitter via emitToUser) delivers it to the recipient's own user: room only; the push leg (sendPush) selects the recipient's own push tokens with the same body-free text. The other send doors (POST /api/social/dm, the social sendMessage macro) converge on the same substrate. The message lens is a per-user workspace whose emits fire only to the actor's own room (its message:new carries ids, no body; no cross-user delivery exists there). Concord-link's message emit goes to the receiver only. realtimeEmit is never called by any DM path and no broadcast emit in the tree carries a DM event (completed grep over [host] / [host]). SB-04 supplies the join side. DELIVERABLE: the guard pin server/tests/dm-realtime-participants.test.js @ f6863732f (godot full-boot harness, real registrations, [host]-client): A sends B a DM through the real route with a distinctive body; B receives EXACTLY ONE social:notification (type dm) whose serialized payload does NOT contain the body; C (own user room only) receives ZERO events of any name (onAny collector); A receives ZERO socket notifications. It fails the day any DM event is broadcast or bodied. DESK-CI-RUN, declared NOT RUN in the builder VM (server boot needs better-sqlite3); node --check clean.
pins: server/tests/dm-realtime-participants.test.js
fixed_commit: f6863732f
```

### FIX-entity-013 — **clean**
Engineering text only.

<sub>sample #25 · picked as: most-changed · placeholders in record: 3</sub>

```text
title: Export: own spawned Registry entities not obviously included; export capped at 1000 rows
lens: entity · severity: low · status: FIXED_PENDING_VERIFY · group: export-wrong-store
fix_note: Entity lens export filled its rows with the shared Registry's artifacts while the caller's own spawned entities never appeared: own entities are entity DTUs whose only tag is [host] 'entity-node'/'entity-schema' — no domain, no [host] (lib/entity-substrate.js nodeToDtu) — so the export's DTU leg drops them twice (the list macro's domain filter and the export's membership check both require domain or kind === the domain name). entity.js now registers a lens export provider emitting the caller's own nodes and schemas through the substrate's owner-scoped reads (listNodes/listSchemas over [host]), with entity type, attributes and Wikidata id. Cap leg, per the CB-0442 rider, discharged as far as code evidence carries it: collectLensExport applies its limit per leg and merges uncapped, so provider rows are never crowded out by the artifact leg's 1,000 rows — the provider emits the caller's full set up to the workbench's own caps (5,000 nodes / 200 schemas), which is the full export for own records. Edges are typed relations on the node DTUs, not standalone records, so they are not separate rows. Caller-scoped; anonymous callers export nothing. Behaviour suite server/tests/entity-export-provider.test.js 4/4 (pristine file fails the two positive pins).
pins: server/tests/entity-export-provider.test.js
fixed_commit: 226da9f0a
```

### FIX-healthcare-009 — **clean**
UI contrast note; no patient data.

<sub>sample #26 · picked as: random · placeholders in record: 0</sub>

```text
title: Low contrast on patient names, numbers and input text in patient list/form
lens: healthcare · severity: medium · status: FIXED_PENDING_VERIFY · group: RCA-contrast-theme-tokens
fix_note: Lattice surfaces follow theme RGB channels, so light mode no longer paints dark text on a dark lattice background. Text inside a bg-black island stays light.
fixed_commit: 35df41d9e
```

### FIX-analytics-006 — **clean**
Generic a11y note.

<sub>sample #27 · picked as: random · placeholders in record: 0</sub>

```text
title: Share dialog: Esc doesn't close; focus containment unclear [RCA-escape-focus-trap]
lens: analytics · severity: medium · status: FIXED_PENDING_VERIFY · group: RCA-escape-focus-trap
fix_note: Escape closes the top dialog via its Close control and Tab stays inside an aria-modal dialog.
fixed_commit: a6242b1a4
```

### HV60-2139 — **clean**
Public-repo paths and hashes.

<sub>sample #28 · picked as: random · placeholders in record: 0</sub>

```text
lens: null · severity: null · status: FIXED_PENDING_VERIFY · group: hv60-residual-landed-evolved
fix_note: HV-60 DIFFERS residual harvest, FE cluster 2 (claim CB-0643). NO PORT REQUIRED — residual verified LANDED-EVOLVED. Three-way merge (base 7378e8676 / PR head 31d4eee3b) of components/defense/MissionPlanner.tsx resolves byte-identical to the branch on branch-side overlaps: the branch carries the PR's ConfirmDeleteButton adoption PLUS an inline task-edit feature around it. The single absent PR line is its import line without the Pencil icon the branch's edit feature needs. #2151's residual names the same path under its own row (HV-13/HV-60 split) — untouched by this row, as seated. Pins: defense-delete-confirm + defense-event-feed + defense-lens-states + defense-map-legibility green in the 57/57 cluster run. No code landed; verification head 73fc95e9e. Nothing VERIFIED.
fixed_commit: 73fc95e9e
```

### FIX-achievements-001 — **clean**
Mentions 'account has 300 DTUs' as the ticket's count; no account named.

<sub>sample #29 · picked as: random · placeholders in record: 0</sub>

```text
title: Achievements never unlock: Sync unlocks leaves 0 earned though account has 300 DTUs (First DTU/Creator locked)
lens: achievements · severity: high · status: FIXED_PENDING_VERIFY · group: achievement-dtu-sync
fix_note: Sync unlocks counts the DTUs you already created. First DTU unlocks at one, and Creator unlocks at 25, with their Sparks.
fixed_commit: cdb569e6e
```

### FIX-chat-012 — **clean**
Generic UI note.

<sub>sample #30 · picked as: random · placeholders in record: 0</sub>

```text
title: Copy gives no feedback
lens: chat · severity: low · status: FIXED_PENDING_VERIFY · group: silent-ui
fix_note: A rejected clipboard write on message copy was total silence (the success leg already swapped the icon). A failed copy now toasts the refusal and the manual-copy fallback.
fixed_commit: 48db3b07c
```

### FIX-home-improvement-002 — **clean**
Price-range display bug; example prices only.

<sub>sample #31 · picked as: random · placeholders in record: 0</sub>

```text
title: Permit Check shows "$$100-$500"
lens: home-improvement · severity: low · status: FIXED_PENDING_VERIFY · group: display-formatting
fix_note: Permit Check showed '$$100-$500': the domain's permitCheck returns estimatedCost as a range string with the symbol baked in ('$100-$500'), while the panel prepended another '$' (and the shared PermitResult type wrongly declared the field a number). The panel now renders a string cost verbatim (numeric costs still format as before) and the type matches the real payload. Suite concord-frontend/tests/home-improvement-permit-cost.test.tsx passes with the fix and fails against the pristine panel. Landed in the Slice B9 batch push (code commits first, this records commit last).
pins: concord-frontend/tests/home-improvement-permit-cost.test.tsx
fixed_commit: bc30aaa71
```

### FIX-voice-005 — **clean**
Generic export note.

<sub>sample #32 · picked as: random · placeholders in record: 1</sub>

```text
title: Export WAV toast mentions WebM but no file downloads; no Process/Transcribe control
lens: voice · severity: medium · status: FIXED_PENDING_VERIFY · group: RCA-export-nothing
fix_note: Shared export now includes the caller's own STATE.<lens>Lens panel records ([id] maps and owned rows only).
fixed_commit: bf88fd41f
```

### FIX-eco-009 — **clean**
Generic layout note.

<sub>sample #33 · picked as: random · placeholders in record: 0</sub>

```text
title: Narrow view: Log a sighting FAB is partly hidden by the fixed bottom nav/help
lens: eco · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-mobile-clip-fab
fix_note: On phones, fixed corner actions sit above the bottom nav (safe-area offset) and tablists scroll instead of clipping.
fixed_commit: bdd52fb6e
```

### FIX-veterinary-003 — **clean**
Generic a11y note.

<sub>sample #34 · picked as: random · placeholders in record: 0</sub>

```text
title: Inline chart form, Share & Publish and Export ignore Escape; chart form doesn't contain focus
lens: veterinary · severity: medium · status: FIXED_PENDING_VERIFY · group: RCA-escape-focus-trap
fix_note: Escape closes the top dialog via its Close control and Tab stays inside an aria-modal dialog.
fixed_commit: a6242b1a4
```

### FIX-move-builder-015 — **clean**
Generic layout note (viewport size only).

<sub>sample #35 · picked as: random · placeholders in record: 0</sub>

```text
title: Mobile 390x844: 'Compose a new move' floating button overlaps list
lens: move-builder · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-mobile-clip-fab
fix_note: On phones, fixed corner actions sit above the bottom nav (safe-area offset) and tablists scroll instead of clipping.
fixed_commit: bdd52fb6e
```

### FIX-lattice-006 — **clean**
Role names only.

<sub>sample #36 · picked as: random · placeholders in record: 0</sub>

```text
title: Per-brain Refresh button enabled for non-admin while page says 'Manual refresh is admin-gated'
lens: lattice · severity: medium · status: FIXED_PENDING_VERIFY · group: refresh-admin-gate
fix_note: The Refresh buttons stay off unless you are signed in as an owner, admin, or sovereign. The page says why they are off.
fixed_commit: 8a0a46311
```

### FIX-civic-bonds-005 — **clean**
Engineering text; no amounts tied to a person.

<sub>sample #37 · picked as: random · placeholders in record: 0</sub>

```text
title: No balance shown on lens; pledge -1 leaves Pledge button enabled
lens: civic-bonds · severity: low · status: FIXED_PENDING_VERIFY · group: negative_amount_accepted
fix_note: PLEDGE LEG (the leg this seat claimed): the ticket's '-1 leaves Pledge enabled' does not reproduce on the branch \u2014 the cure predates the sweep (main 02492eeba): the page mirrors the server's fail-closed guard in badAmount() (non-finite, \u2264 0, > 1e9, or off-denomination all bad), the Pledge button is disabled while the amount is bad, the click handler re-checks and words the refusal ('Pledge must be a positive multiple of N'), and server pledgeToBond refuses non-finite/non-positive amounts with bad_amount. This seat's contribution is the regression pin so the guard cannot silently regress: tests/civic-bonds-pledge-guard.test.ts (4/4). BALANCE LEG NAMED, NOT FIXED: the ticket's second leg (no balance shown anywhere on the lens) is a display/product decision entangled with the money-OFF posture and the wallet surface (desk-only) \u2014 no governing balance-display rule exists in code for this lens, so it is routed to the desk rather than invented here.
pins: tests/civic-bonds-pledge-guard.test.ts
fixed_commit: 85696eeb0ced61914fd62c98052d06c3114abb60
```

### FIX-courtship-001 — **clean**
Engineering text only.

<sub>sample #38 · picked as: random · placeholders in record: 0</sub>

```text
title: No way to start a courtship from the lens
lens: courtship · severity: medium · status: FIXED_PENDING_VERIFY · group: silent-actions
fix_note: There was no way to start a courtship from the lens — the panel only listed existing courtships and its empty state sent users out to an NPC's context menu in the world. The Courtships panel now carries a 'Start a courtship' form: pick a player through the standing recipient search (resolved to a real account) or name an NPC met in the world, and Begin performs the first interaction — which is what creates the courtship server-side — after which it appears in the list with its affinity and Propose path. A blank partner is refused in the open with what to do; the empty state now points at the form.
fixed_commit: 3bffe5def
```

### FIX-event-timeline-002 — **clean**
Generic note.

<sub>sample #39 · picked as: random · placeholders in record: 0</sub>

```text
title: Ask first attempt shows 'Working on it...' then disappears; answer lands in unrelated existing chat thread
lens: event-timeline · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-ask-silent
fix_note: Ask about a lens reuses that lens's thread or starts a new one, and permission or handler failures are explained without a raw tool name.
fixed_commit: 545ed1873
```

### FIX-philosophy-001 — **clean**
Generic a11y note.

<sub>sample #40 · picked as: random · placeholders in record: 0</sub>

```text
title: Esc doesn't close Share or Export, Share focus escapes at Tab 9, and the palette needs two Esc presses
lens: philosophy · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-escape-focus-trap
fix_note: Escape closes the top dialog via its Close control and Tab stays inside an aria-modal dialog.
fixed_commit: a6242b1a4
```

### FIX-world-creator-010 — **clean**
Engineering text, public-repo hashes.

<sub>sample #41 · picked as: random · placeholders in record: 1</sub>

```text
title: Console: /api/lens/run 404, three 400s, repeated [host] WebSocket failures
lens: world-creator · severity: low · status: FIXED_PENDING_VERIFY · group: gb1538-lens-run-genus
fix_note: Supersedes the genus row to close the named sub-leg by premise verdict (GB-1538 schema-adaptive follow-on, office seating 2026-11-14). The ticket's main legs stand as landed: the load-fired list_mine/recent_mine 400s cured at the shared layer by the schema-adaptive DTU recent-mine factory (pin dtu-recent-mine-schema 6/6; probe at head 25af8192f: 400 -> 200 ok). SUB-LEG (draft-update's one "no such column: type" answer in the genus probes): DOES NOT REPRODUCE, origin unestablished — the draft-update handler is byte-identical at the probe head (32ff0c7c0) and at current head and touches no SQL at either (drafts live in the in-memory STATE map; its save() is a best-effort debounced global whose throws are swallowed), and no commit touched server/domains/world-creator.js in between, so the error cannot have originated in the handler; it likely rode the run pipeline's shared dtu-store shape drift since cured by the factory. The sub-leg closes on this evidence; if a post-deploy re-walk reproduces it with a capture, it reopens against the pipeline, not this domain.
fixed_commit: aca3d3431
```

### FIX-housing-006 — **clean**
Engineering text; [secret] marks an over-redacted ticket id.

<sub>sample #42 · picked as: random · placeholders in record: 1</sub>

```text
title: Listing form resets all fields after a failed add
lens: housing · severity: low · status: FIXED_PENDING_VERIFY · group: form-says-why
fix_note: Duplicate sighting of the real-estate listing form (the ticket's own suspected area is 'real-estate form'; the housing lens has no listing form of its own). The defect — a failed add clearing every field — was fixed in 53a2a6f74 for [secret]: validation failures and server refusals now return early with an inline error, the entered values stay in the open form, and the form resets only on a successful add (pinned by realestate-listing-form-validation.test.tsx). No separate housing-side change exists to make.
pins: realestate-listing-form-validation.test.tsx
fixed_commit: 53a2a6f74
```

### FIX-observe-001 — **clean**
Generic note.

<sub>sample #43 · picked as: random · placeholders in record: 0</sub>

```text
title: Monitor threshold accepts nonnumeric 'abc' and saves it as 0
lens: observe · severity: medium · status: FIXED_PENDING_VERIFY · group: medium-silent-validation
fix_note: A monitor threshold that is not a number is refused instead of being saved as 0.
fixed_commit: 76cac608a
```

### FIX-crypto-002 — **clean**
Engineering text; bare lane code 'B9' survives (see notes).

<sub>sample #44 · picked as: random · placeholders in record: 0</sub>

```text
title: View hotkey 's' swaps content to Swap while Chart tab stays selected
lens: crypto · severity: medium · status: FIXED_PENDING_VERIFY · group: gb1538-cured-at-head
fix_note: GB-1538 UI-behaviour cluster (claim CB-0652). CURED AT HEAD — evidence mark, no re-fix. CryptoWalletWorkspace holds ONE tab state (activeTab); CRYPTO_TABS binds keys to tabs ('s' = Swap) and every useLensCommand action is setActiveTab on that same state, so content and highlight cannot diverge — the ticket's two-state shape is gone. Verified at head 114459eb4b. Nothing built by B9 in this row.
fixed_commit: 114459eb4b
```

### FIX-world-creator-012 — **clean**
Contrast ratios only.

<sub>sample #45 · picked as: random · placeholders in record: 0</sub>

```text
title: Dark theme: template meta lines, draft stats, canvas captions/hints and 'No factions yet.' are low contrast (visual judgement)
lens: world-creator · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-contrast-theme-tokens
fix_note: World Creator: template meta lines, draft stats, canvas captions/hints and the 'No factions yet.' empty state raised from the gray 500 step (~4.0:1) to the 400 step (~7.5:1) — WCAG AA in the dark theme.
fixed_commit: 1818e3c0b
```

### FIX-philosophy-002 — **clean**
Engineering text; [secret] marks over-redacted identifiers.

<sub>sample #46 · picked as: random · placeholders in record: 2</sub>

```text
title: Lighthouse A11y 92: contrast and touch targets; Tab x15 never reaches main
lens: philosophy · severity: low · status: FIXED_PENDING_VERIFY · group: lighthouse-a11y-bundle
fix_note: Ticket named contrast + targets; all 8 selects in the curation/channel forms were also unlabeled — named from form semantics (incl. the three curation channel pickers differentiated by purpose) and floored. View titles to h2, detail titles to h3; curation's named-but-tiny buttons floored (one misleading 'Open' aria-label corrected to 'Close'); zinc-500/600 raised. Pin: [secret].test.tsx 3/3; pristine control fails 3/3. Pushed content merges [secret]'s create-class hints in the same files.
fixed_commit: 03bb88e82
```

### FIX-photos-003 — **clean**
Generic a11y note.

<sub>sample #47 · picked as: random · placeholders in record: 0</sub>

```text
title: Photo viewer modal does not trap focus; Tab reaches Creator link behind modal
lens: photos · severity: medium · status: FIXED_PENDING_VERIFY · group: viewer-nav-and-load-error
fix_note: Tab stays inside the open photo viewer instead of reaching the page behind it.
fixed_commit: 88e56a83c
```

### FIX-grounding-010 — **clean**
Engineering text only.

<sub>sample #48 · picked as: random · placeholders in record: 1</sub>

```text
title: Mint reports Saved but the private DTU can't be found after reload; no name, visibility, edit or delete
lens: grounding · severity: high · status: FIXED_PENDING_VERIFY · group: RCA-missing-delete-control
fix_note: Delete leg only: the minted verification DTU gains a two-step delete beside its Copy control ([host], owner-gated), clearing the minted state. The name leg landed with Slice B7; the findability leg is the platform Library-search family, not this verb.
fixed_commit: a0da7d5b8
```

### FIX-food-001 — **clean**
Generic note.

<sub>sample #49 · picked as: random · placeholders in record: 0</sub>

```text
title: New Recipe dialog closes during typing because global shortcuts capture field input
lens: food · severity: high · status: FIXED_PENDING_VERIFY · group: RCA-form-hotkey-steal
fix_note: Lens hotkeys yield while a field is focused or focus is on dialog chrome that contains a field; Space/Enter on clickable wrappers no longer clicks when the key comes from a nested input.
fixed_commit: ffdc6205c
```

### FIX-cognition-006 — **clean**
Generic note.

<sub>sample #50 · picked as: random · placeholders in record: 0</sub>

```text
title: Log form Title/Question fields nearly invisible (white card on dark page, no visible text until focus); Save-as-DTU toast overlapped by Log a question button
lens: cognition · severity: low · status: FIXED_PENDING_VERIFY · group: RCA-contrast-theme-tokens
fix_note: Lattice surfaces follow theme RGB channels, so light mode no longer paints dark text on a dark lattice background. Text inside a bg-black island stays light.
fixed_commit: 35df41d9e
```
