# Writing dossier

**Readiness tier: Not ready.** Rated after the first walk on Dec 17, 2026: a writer can't reliably save: Save is covered by site chrome and switching scenes loses unsaved text.

**To reach Developing:** Save reachable at every width (PR 3286 fixes the covering chrome once merged), autosave with no lost text, and the writing studio mounted on the page (blockers 1 to 3). Production then needs a second walk passed.

Lens: **Writing** = Creative Writing (home, `/lenses/creative-writing`) + Poetry (`/lenses/poetry`) + Literary (`/lenses/literary`). Batch 1 of the merge map.
Walked: Dec 17, 2026, 12:50–13:10 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows). Read and test only: nothing published, shared or sent.
Product plan: PR 3288, `docs/lens-specs/creative-writing-product-sheet.md`. Frame: `LENS_ASSEMBLY_LINE.md`.

## 1. Identity

**Who it's for.** People who write long work and want to finish it: a novelist drafting and revising chapters, a poet working in forms, a student writing an essay from sources, a blogger editing a post.
**What it replaces.** Scrivener (binder, corkboard, snapshots, compile), Plottr (plot grid), NaNoWriMo-style targets, a poetry notebook with form and meter checks, and a reader's commonplace book of annotated passages.
**One-line pitch (plan's pick, "The Galley").** A manuscript desk that keeps your book in order, counts with you, and proves each save with a printed proof strip.
**Three roles walked.** Novelist (Creative Writing), poet (Poetry), student (Literary). A blogger's job (edit a post, export it) runs through the same Creative Writing page and hits the same issues.

## 2. What full product means

Stages from the assembly line, with where Writing stands today.

| Stage | Done means | Writing today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on PR 3288 sheet: 56 creative-writing actions, 35 poetry, 11 literary |
| 1 Users and jobs | 2–4 roles, 3–6 jobs each, owner approved | Drafted on the sheet; not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Server has most Musts; UI mounts almost none |
| 3 Identity | Owner picks one pitch | Three pitches; "The Galley" recommended |
| 4 First ten minutes | Starter or guided empty state | Empty composer with "// write here." |
| 5 Data in and out | Every import and export round-trips | JSON and CSV only; no manuscript export reachable |
| 6 Build | Mount, merge, restyle | Not started |
| 7–9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | — |

**Full product, concretely:**
1. One Writing app with a "What are you writing?" start: Novel or story / Poems / Reading and notes.
2. Novel: binder with drag reorder, distraction-free editor with autosave, corkboard, characters, plot grid, setting bible, targets and projection, snapshots with compare, compile to DOCX, EPUB and PDF.
3. Poems: live form check (sonnet, villanelle, haiku and others), syllables and meter per line, rhyme scheme, word suggestions, chapbook PDF.
4. One Workshop for critique, shared by scenes and poems.
5. Reading: a filled public-domain corpus to search, read and annotate, with annotations you can cite into your own writing.

## 3. Walk findings

### Top 3 blockers

1. **You can't save on a laptop with the mouse.** The floating "Save page" and "Save poem" buttons sit under the music bar and the install banner at 1440 px. Clicking fails every time. Creative Writing saves only with Ctrl+Enter, which nothing on screen mentions. Poetry has no keyboard save at all; the only way was Tab until the hidden button had focus, then Enter.
   - Check: at 1280, 1440 and 1920 px, with the music bar and install banner showing, a mouse click on Save works in both lenses, and the save control is visible without scrolling.
2. **Switching scenes throws away unsaved writing, with no warning.** I typed into "Scene 2", clicked "Scene 1", came back, and the text and the new title were gone. There is no autosave; after 4 seconds the button still read "Save scene".
   - Check: type in a scene, switch scenes within 1 second, come back: the text is there. Closing the tab with unsaved text warns first. A test covers both.
3. **The writing studio is built but not on the page.** `CreativeWritingSection` (binder, corkboard, characters, plot, research, bible, progress, targets, stats, revisions, compile) is not mounted. The binder appears only after you save a page and press Edit, under a code-style "Body" box, so there are two places to write a book. Poetry's craft tools (form, meter, rhyme, PoetryDB) are not mounted. Literary's corpus is empty (0 works, 0 passages), so a student can't search or annotate anything.
   - Check: a new user can reach corkboard, characters, targets and compile from the Writing home in two clicks; Poetry shows a form check on a 14-line poem; Literary search for "conscience" returns passages.

### Every issue

**Blockers**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | Creative Writing and Poetry, desktop | Save / New buttons covered by music bar and install banner; click fails (see top 1) | Click works at 1280/1440/1920 with chrome showing |
| B2 | Poetry | No keyboard save (Ctrl+Enter does nothing) | Ctrl/Cmd+Enter and Ctrl/Cmd+S save a poem |
| B3 | Binder scene editor | Unsaved text lost on scene switch; no autosave (see top 2) | Autosave within 2 s of typing; switch keeps text; test |
| B4 | Creative Writing | Studio panels unmounted; binder only behind Edit | All panels reachable from Writing home |
| B5 | Literary | Corpus empty: "0 works, 0 passages, 0 embedded"; Annotations says "Search a passage" but nothing can be found | Admin Gutenberg ingest run on production; search returns results |
| B6 | Creative Writing | Character POV list offers only "POV: none" because there is no way to make characters | Characters panel mounted; new character appears in POV list |
| B7 | All three | No manuscript export. Header Export offers "JSON (Full DTU bundle)" and "CSV". Manifest lists `pdf`; compile panel (md, html, xhtml "epub", text, fountain) is unmounted | Export a chapter to DOCX and PDF and a real EPUB that opens in a reader |

**Slows a pro**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | Creative Writing | "Data tier: Simulated … Not real data." banner over the user's own manuscript | No tier banner on user-authored work |
| S2 | Literary, Poetry | Badge says "Real" while the corpus is empty and the poem is the user's own | Badge only where it describes outside data, and true |
| S3 | Creative Writing | Saving closes the editor and drops you back to the list | Save keeps the editor open with a "Saved" note |
| S4 | Focus mode | Keeps site sidebar, Simulated banner, music bar and Save button; scrolled the top of the scene out of view | Focus is full-screen prose, Escape leaves, scroll position kept |
| S5 | Composer | Body is a monospace textarea with "// write here." and a line-number gutter that ignores wrapping and starts beside the Title | Prose in a serif at reading measure; no line numbers outside Poetry |
| S6 | Page list | Every row prints the whole body in monospace; no word count, no last-edited date | Row shows title, words, last edited, first line |
| S7 | Binder | Scene word count updates only after save | Live count |
| S8 | Snapshots | Name is raw UTC ("Snapshot 2026-12-17T12:53"); no compare button although `snapshot-diff` exists | Local time; Compare opens a diff |
| S9 | Snapshots | Switching scenes briefly shows the previous scene's snapshot list, so Restore could hit the wrong scene | List clears on switch |
| S10 | Comments | Comment is on the whole scene, not a passage; no time or author | Select text to comment; shows time |
| S11 | Poetry | No line or syllable count while writing, no form, meter or rhyme check, no word suggestions | Live per-line syllables; form check for at least sonnet, haiku, villanelle |
| S12 | Poetry | Workshop says "Write a poem in the workspace first" even after a poem is saved | Copy reflects state; one Workshop for poems and scenes |
| S13 | Header Export | Escape doesn't close the menu (tickets CW-003/CW-004 still show the issue) | Escape closes every menu |
| S14 | Lens tools | Only generic site tools (Kay, Quick capture, Agent mode); none for writing | Writing tools (Characters, Targets, Compile) in the menu or a toolbar |

**Polish**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| P1 | Binder | Move up/down arrows are labelled "Collapse"/"Expand" for screen readers and show only on hover | Labelled "Move up"/"Move down", visible on focus; drag reorder |
| P2 | Scene editor | Status, POV and scene-title fields have no accessible names | Each field labelled |
| P3 | Phone, list | Row squeezes into three columns (title, numbers, body at 4 words a line); Export/Edit/Delete run off the right edge | At 390 px one column, actions in a menu |
| P4 | Phone | "+ New page" sits on the help button and the footer | Nothing overlaps at 390 px |
| P5 | Creative Writing | Trail note "pages written here do not appear there" is in monospace at the top, before any writing | Move to the Narrative trail link's tooltip or drop |
| P6 | Binder | Accessibility tree sometimes drops the binder to a bare image during re-render | Stable tree |

**What worked:** smart quotes and em dashes saved intact; chapters and scenes add; reorder held after reload; snapshot take works; Reference pane shows another scene side by side; scene editor uses a readable serif; poems save with "4 lines · 33 words" and "Private — only you"; poem search exists; title limit 200 with counter; on phone the Save button is clickable (CW-006 fixed).

## 4. Visual direction

Go with the plan's **"The Galley"**: the page is the product, the app is the desk around it.

- **Layout (desktop ≥1280):** three columns. Binder 260 px left; manuscript centre at a 68–72 character measure (about 640 px) on a paper sheet; inspector 320 px right (synopsis, status, POV, snapshots, comments), collapsible. Save state lives in a top bar ("Saved 12:58" / "Saving…"), never a floating button.
- **Type:** Newsreader (serif) for all prose, 19 px / 1.65 on desktop, 18 px on phone. Figtree for controls at 13–14 px. Fragment Mono only for counts and the proof strip. No monospace prose, no "//" placeholders, no line numbers except in Poetry.
- **Colour:** paper `#F4F1EA` (light) / `#1B1A17` (dark), ink `#1A1A1A` / `#ECE8DF`, lead grey `#6B6B6B` for UI, one action colour proofing green `#2F7D5B`. Amber `#B7791F` only for unsaved. Drop the teal pill and the tier banner on user work.
- **Motion:** quiet. A thin proof strip slides in from the right edge (180 ms) when the server confirms a snapshot. Scene switch fades 120 ms. Respect reduced motion.
- **Phone (390 px):** one column; binder is a bottom sheet; inspector is a second sheet; top bar shows title, word count and save state; keyboard-aware so the caret never sits under the nav bar.
- **Poetry:** same paper, but lines numbered in the gutter with a syllable count per line on the right, and stress marks under each line on demand.
- **Literary:** reading view in the same serif, passages with a margin for annotations; "Cite into my draft" on each passage.

**Visual-help repos:** MengTo/Skills helps most: `design-first-ui-prompting` (two-pass typography), `no-ai-design-slop` and `audit-ai-design-slop`, and the editorial layouts (`book-serif-index`, `editorial-portfolio-chapters`) for the reading and binder views. struqapp/struq-design helps a little: its single design-token block pattern fits the paper/ink/green tokens; its blocks are for landing pages, not editors. sickn33/agentic-awesome-skills: not checked closely; use only for a general front-end or accessibility skill. Moh4696/open-3d-skills and cloudai-x/threejs-skills don't fit Writing.

## 5. Code map

Repo ConcordDev/concord-cognitive-engine, read at main on Dec 17.

**Routes and pages**
- `concord-frontend/app/lenses/creative-writing/page.tsx` (519 lines): page list + composer. `LineNumbers` at :137; Save/New floating button fixed `bottom-8 right-8 z-30`; save closes the composer at :235 and :276; trail note at :343; `CwBinderPanel` mounted only when `composing && editingId`.
- `concord-frontend/app/lenses/poetry/page.tsx` (664 lines): poem list + composer; mounts only `PoetryWorkshop` (:646); floating Save at :657; `savePoem` at :273; no key handler for save.
- `concord-frontend/app/lenses/literary/page.tsx` (136 lines): Corpus, Crystals, Annotations, Lattice tabs.

**Components**
- `components/creative-writing/CreativeWritingSection.tsx`: the full studio, already tabbed (binder, corkboard, characters, plot, research, bible, progress, targets, stats, revisions, compile). Not mounted anywhere.
- `components/creative-writing/CwBinderPanel.tsx`: draft reset effect at :89–93 (`setDraft(sc ? {...sc} : null); setDirty(false)`) is the scene-loss bug; no autosave.
- `components/creative-writing/CwCompilePanel.tsx`: formats markdown, html, "EPUB-XHTML", text, fountain.
- Also `CwCorkboardPanel`, `CwCharactersPanel`, `CwThreadsPanel`, `CwResearchPanel`, `CwBiblePanel`, `CwProgressPanel`, `CwTargetsPanel`, `CwStatsPanel`, `CwSnapshotDiffPanel`, `GutendexSearch` (unmounted).
- `components/poetry/`: `PoetryStudio`, `PoemWorkspace`, `FormsPanel`, `ComposePanel`, `DiscoverPanel`, `PoetryDbPanel`, `PoetryDbSearch`, `CollectionPanel`, `StudioPanel`, `WorkshopPanel`, `PoetryActionPanel`, `poetry-craft.tsx` (unmounted except `PoetryWorkshop`).
- `components/literary/`: `SearchPanel`, `CrystalsPanel`, `AnnotationsPanel`, `LatticePanel`, `literary-shared.ts`.
- Site chrome: `components/music/NowPlayingBar.tsx` (fixed `bottom-0 z-50`), `components/pwa/InstallPrompt.tsx`, tier banner from `components/lens/DepthBadge.tsx` reading `dataTier` in `lib/lenses/manifest.ts` (creative-writing `SIM_GRADE_A` at ~:2860; poetry `REAL_FREE` ~:4066; literary `REAL_FREE` ~:407; CW and poetry list `exports: ['json','csv','pdf']`).
- `lib/lenses/lens-status.ts:902` says creative-writing merges into `paper`; :906 poetry into creative-writing. The merge map says Writing; fix :902.

**Server**
- `server/domains/creativewriting.js` (1314 lines): project, chapter, scene, character, thread, note, snapshot (per scene, ~:669–702), plot-grid, compile (`CW_COMPILE_FORMATS` at :930), goal-projection, scene-comment, setting-bible, snapshot-diff, manuscript-stats.
- `server/domains/poetry.js` (1123), `server/domains/literary.js` (472), `server/domains/creative.js`.
- Literary ingest: `server/lib/literary-gutenberg.js` (admin-triggered, idempotent Gutenberg job, mounted in `server/server.js` ~:438), `server/lib/literary-ingest.js`.

**Tests today**
- Frontend: `tests/creative-writing-csv-body.test.tsx`, `creative-writing-lens-states`, `literary-full-build`, `literary-lens-states`, `poetry-lens-states`, `poetry-page-search`, `poetry-title-cap`, `poetry-title-counter-007`.
- Server: `creative-writing-domain-parity`, `creative-writing-page-restart`, `creativewriting-domain-parity`, `depth/poetry-behavior`, `poetry-domain-parity`, `poetry-new-poem-escape`, `poetry-poem-restart`, `poetry-audience-label-002`, and eleven `literary-*` tests (ingest, gutenberg-ingest, graph, vec, salience and others).
- Missing: binder autosave/switch, save control reachable with chrome, compile round-trip, form check.

**Branches checked:** `b4/creative-writing-binder-mount`, `b4/poetry-workshop-mount`, `build2/creative-writing-*`, `build2/poetry`, `feat/literary-ingest-admin-route` are all older than main and already folded in. Nothing to rescue.

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl` (latest status per ticket).

| Ticket | Status | What | This plan |
|---|---|---|---|
| CW-001 | fixed, pending verify | edit/rename/delete pages | Verified live: Edit and Delete work |
| CW-002 | open | page search | Title filter exists; close when full-text search lands (step 6) |
| CW-003 | fixed, pending verify | header Export says nothing | Still only JSON/CSV; step 9 |
| CW-004 | fixed, pending verify | Escape | Escape doesn't close Export menu; reopen; step 2 |
| CW-005 | fixed, pending verify | tablist arrows | Recheck after step 4 |
| CW-006 | fixed, pending verify | mobile Save hidden under nav | Verified fixed on phone; desktop now covered instead (step 1) |
| CW-007 | open | CSV omits body | Code now includes body; verify and close |
| CW-008–011 | fixed, pending verify | narrative trail | Not walked |
| literary-001–005 | fixed, pending verify | — | Can't verify with empty corpus; step 3 |
| poetry-001 | open | no search | Verified fixed live; close |
| poetry-002 | open | no visibility label | Verified fixed ("Private — only you"); close |
| poetry-003 | open | Ctrl+K steals focus in title | Not retested |
| poetry-004/005 | fixed, pending verify | Escape, contrast | — |
| poetry-006 | fixed, pending verify | FAB overlap | Not fixed on desktop; step 1 |
| poetry-007 | open | title maxlength | Verified fixed (200 with counter); close |
| poetry-008 | open | CSV has no poem lines | Not retested |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each ships with the tests named.

1. **Save control out of the chrome's way.** Replace the floating Save/New buttons in Creative Writing and Poetry with an in-flow top bar (title, word count, save state, Save). Add Ctrl/Cmd+S and Ctrl/Cmd+Enter to Poetry. Test: Playwright at 1280/1440/1920 and 390 with music bar and install banner visible, click Save, poem/page persists.
2. **Binder autosave and no lost text.** In `CwBinderPanel`, save the dirty draft (debounced 1.5 s, and on scene switch) before the reset effect runs; warn on tab close with unsaved text; show "Saving… / Saved hh:mm". Fix Escape on header menus. Test: type, switch within 1 s, return, text present; unit test the effect order.
3. **Fill the Literary corpus.** Owner or ops step: run the admin Gutenberg ingest (`server/lib/literary-gutenberg.js`) on production; then show a real empty state if ingest has not run ("Library is being filled"). Test: search "conscience" returns passages; annotation saves with citation.
4. **Mount the studio.** Make `CreativeWritingSection` the Writing home for a project; open the binder on a project directly, no "Edit" step; retire the page-body textarea for books (keep "quick page" for short pieces). Fix accessible labels (P1, P2). Test: each tab renders with data; characters show in POV list.
5. **Honest labels.** Remove the tier banner from user-authored lenses (creative-writing, poetry) and set Literary's badge from real corpus counts; fix `lens-status.ts:902`; call heuristics "Craft checks"; label any AI fallback. Test: no banner on own work.
6. **The Galley restyle.** Tokens, Newsreader/Figtree/Fragment Mono, three-column desk, focus mode that hides all site chrome, phone sheets. Page list rows with word count and last edited; full-text search. Test: visual snapshots at 390/1280/1440/1920; nothing overlaps.
7. **Poetry craft.** Mount `PoetryStudio`/`FormsPanel`: live syllables per line, form check, rhyme scheme, word suggestions (Datamuse), PoetryDB discovery. Test: a sonnet passes, a 13-line poem fails with the reason.
8. **One Workshop.** Merge poetry `workshop-*` and `scene-comment-*` into one critique store; passage-anchored comments with time. Test: comment on a selected passage survives reload.
9. **Snapshots and compile.** Local-time names, Compare (uses `snapshot-diff`), clear list on switch; compile to DOCX, real EPUB (zip with OPF) and PDF; chapbook PDF for poems. Test: exported EPUB passes epubcheck; DOCX opens with headings per chapter.
10. **First ten minutes.** "What are you writing?" start with three cards and a starter project per card; empty states that say what to do next. Test: new account reaches a writing surface in one click.

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Ticked only where true today.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: novelist partly, poet blocked at save, student blocked at empty corpus)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open (Literary shelf empty)
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works
- [ ] Every way out round-trips (no DOCX/EPUB/PDF)
- [x] Saved work from the old version still loads (my pages and poem reloaded)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (not tested; one account)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus
- [x] What the user just made stays on screen after create (new chapter, scene, snapshot, comment all stayed)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in Conclaude

All private; nothing shared, published or sent to the Workshop.
- Creative Writing page **"TEST novel — The Lighthouse Keeper (walk Dec 17)"** with Chapter 1, scenes "The keeper's log" (16 words) and "Scene 1" (49 words, synopsis, 1 snapshot, 1 comment "TEST note: who lit the lamp? Seed this earlier.").
- Poetry poem **"TEST poem — Harbour Light (walk Dec 17)"**, 4 lines, private, not shared to Workshop.
- Literary: nothing.
