# Writing — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** write a book, a collection of poems or a serial from first note to finished file, with the craft tools and the reading desk in the same room.

## 0. Intake

Lenses merged in: `creative-writing` (home), `poetry`, `literary`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| creative-writing | 56 | Keep all. Projects, chapters, scenes, characters and relationships, threads, notes, snapshots and diff, corkboard, targets, setting bible, stats, compile-export, scene comments |
| poetry | 35 + PoetryDB | Keep all. Poems, form rules and live form check, meter, rhyme, word suggest, recordings, chapbook export, workshop share, discovery |
| literary | 11 | Keep all. Public-domain corpus search (BM25 + embeddings), passage detail, provenance, annotate, crystallize |

**The big finding:** most of this is built but not mounted. On main, the creative-writing page shows one plain composer with only `CwBinderPanel`; `CreativeWritingSection` and every other `Cw*` panel, plus `GutendexSearch`, are unmounted. Poetry mounts only `PoetryWorkshop`; `PoetryStudio`, `PoetryDiscovery`, `ComposePanel` and nine more are unmounted. Branches named `b4/creative-writing-binder-mount`, `b4/poetry-workshop-mount`, `build2/creative-writing-*` and `build2/poetry` may already hold the mounts. **Check those before rebuilding anything.**

Surfaces:
- **Keep:** the Cw studio panels, `PoetryStudio`, `ComposePanel`, `PoetryDiscovery`, `PoetryWorkshop`, literary's `SearchPanel` and passage reader.
- **Merge:** the two "share for critique" systems (poetry `workshop-*`, creative-writing `scene-comment-*`) into one Workshop; literary's two annotation stores (generic `useLensData('literary','annotation')` and the real `annotate`) into the real one.
- **Drop:** the empty `DTUExportButton data={{}}` in the header; the generic annotation store.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Novelist | Scrivener | Draft a novel in scenes and reorder them | An idea and a few notes | A manuscript file an agent or editor can open | Compiled DOCX opens in Word in the right scene order |
| Novelist | Plottr | Keep characters and plot threads straight | 40 scenes in | Consistent book | Plot grid shows every thread per scene; character sheet links to scenes |
| Novelist | NaNoWriMo | Hit a word goal by a date | Goal set | 50,000 words by Nov 30 | Daily target and projection from server word counts |
| Poet | Poetry Foundation + notebook | Write in a fixed form | Blank page | A sonnet that scans | Form check passes 14 lines, rhyme scheme, meter shown per line |
| Poet | Chapbook tools | Put together a chapbook | 20 finished poems | A printable PDF to hand out or submit | Export opens and prints in order with a contents page |
| Serial writer | Wattpad / Substack (inference) | Publish a chapter a week to readers | Chapter drafted | Readers read it and comment | Chapter public, comments arrive from other accounts |
| Writer in a workshop | Critique circle | Get feedback on a draft | Draft ready | Revised draft | Comments from peers on the scene, resolved after revising |
| Reader or student | Gutenberg + annotation | Study a passage | A question about a text | A cited note or essay | Annotation cites the passage, source and licence |

Real devices: laptop for drafting at 1280–1920 px; phone at 390 px for reading, word-count check and quick notes.

Won't do yet: sell books or take tips (that goes through the Auction House when money work is back on); ghost-write a whole book. AI help is offered per passage and always labelled.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Draft · structure | Binder of chapters and scenes | Must | drag to reorder, split, merge, status | none | chapter/scene actions, `scene-move` | reorder survives reload |
| Draft · write | Distraction-free editor | Must | focus mode, autosave, typewriter scroll | none | `scene-update` | 10,000-word scene saves without lag |
| Draft · reorder | Corkboard | Must | cards with synopsis, drag | none | `scene-set-order` | corkboard order = binder order |
| Plan · characters | Character sheets and relationships | Must | fields, link to scenes | none | `character-*`, `character-relate` | relationship shows on both sheets |
| Plan · threads | Plot grid | Expected | thread per column, scene per row | none | `plot-grid`, threads | tagging a scene fills the cell |
| Plan · world | Setting bible | Expected | entries, search | none | `setting-bible` | search finds an entry |
| Goal · track | Targets and projection | Must | session, daily, project, deadline | none | `scene-set-target`, `target-progress`, `goal-projection` | projection updates after a save |
| Revise · history | Snapshots and compare | Must | take, name, diff, restore | none | `snapshot-*`, diff | restore brings back the exact text |
| Finish · export | Compile to DOCX, EPUB, PDF | Must | manuscript format, title page, scene breaks | standard manuscript format | `compile-export` (today: md/html/text/fountain; the "epub" is one .xhtml file) | real EPUB passes epubcheck; DOCX opens in Word |
| Poem · form | Live form check | Must | sonnet, villanelle, haiku, ghazal, free | form rules | `form-rules`, `form-check` | breaking a rule shows which line |
| Poem · sound | Meter and rhyme | Must | stresses per line, scheme letters | none | `meterAnalysis`, `rhymeScheme` | Shakespeare 18 reads as iambic pentameter |
| Poem · words | Rhymes and near words | Must | rhyme, near rhyme, means-like | Datamuse | `word-suggest`, shared `DatamusePanel` | no network → says so |
| Poem · collect | Chapbook export | Must | order, contents page, PDF | none | `chapbook-export` (today HTML + JSON) | printable PDF |
| Share · feedback | One Workshop | Must | share one piece, line comments, resolve | none | merge `workshop-*` and `scene-comment-*` | peer comment shows to the author only |
| Publish · serial | Public chapters with reader comments | Expected | schedule, private by default | none | **new** | a logged-out reader can read, not edit |
| Read · study | Corpus search and annotate | Must | grounded/keyword badge, source, licence | Gutenberg corpus | literary `search`, `detail`, `annotate` | annotation cites the passage |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry: not paper-and-ribbon (Chambers), not library green and typewriter (The Reading Room), not oxblood catalogue (The Auction House), not a binder (dtus), not a notebook (chat), not liner notes (music).

**A. The Galley (recommended).** A print shop's proof room: long galley strips of set type, lead-grey trays, newsprint, one proofing green. 
- **Signature: pulling a proof.** When the server saves a snapshot, a narrow proof strip slides out under the page with the time and word count printed on it. The strips stack into the draft's history; tapping one opens the diff. No strip appears until the server confirms the save.
- **Palette family:** newsprint off-white, lead grey, ink black, proofing green as the only action colour.
- **Type:** Newsreader for the manuscript, Figtree for controls, Fragment Mono for counts and dates.
- **Why it fits:** writers revise, and a proof is the honest record of a version.

**B. The Writing Shed.** A garden hut at the end of the lawn: ochre walls, a green baize board pinned with index cards, a yellow pencil. Signature: the pencil on the desk gets shorter as the day's server-counted words add up, and a fresh one appears when the daily target is met. Risk: the board overlaps The Cork Wall's idea.

**C. The Serial.** A weekly magazine: issue numbers, column rules, a masthead per project. Signature: a chapter gets its issue number and goes into the table of contents only when the server publishes it. Best if serial publishing becomes the main job; weaker for poets.

Fun tied to server events: proof strips (snapshots), the projection line (target-progress), form-check passing.

## 4. First ten minutes and defaults

First open: "What are you writing?" with three cards: **A novel or story**, **Poems**, **Reading and notes**. Each creates a real project with sensible parts; nothing is filled with fake text.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| A novel or story | "Untitled novel" | Part 1 › Chapter 1 › Scene 1 | Binder, editor open | Scene 1, cursor in the text |
| Poems | "Untitled collection" | one empty poem, form = free | Poem editor with form panel | the poem |
| New scene | "Untitled scene" | after the selected scene | Binder | the new scene |

Empty states: Corkboard with one scene says "Add scenes and they show up here as cards you can move." Targets with none say "Set a word goal and I'll project your finish date."

Selection rules: the open scene stays open when switching between Binder, Corkboard and Characters; export never changes the manuscript.

## 5. Data, in and out, edges

Save: a novel is 80,000–120,000 words in 60–120 scenes; autosave every few seconds while typing, debounced, with a visible "Saved" state that only shows after the server says so.

| In / out path | Round-trip test |
|---|---|
| DOCX in (an existing manuscript) | headings become chapters, text intact |
| DOCX / EPUB / PDF out | opens in Word, Apple Books, a PDF reader |
| Scrivener-style plain text folder in | one file per scene |
| Chapbook PDF out | prints on letter and A5 |

| Job | Edge case | Test or reason |
|---|---|---|
| Write | two tabs editing one scene | the later save warns, nothing lost |
| Export | smart quotes and em dashes | survive in every format |
| Form check | a poem with a hyphenated word at line end | counted correctly |
| Corpus | search with no embedding server | falls back to keyword with the badge saying so |

Honesty fixes: manuscriptAnalysis, characterProfile, plotStructure and dialogueCheck are word-count heuristics, so call them **Craft checks**, not "AI". When `creative.generate` falls back to a form skeleton because no model is available, the panel says so.

## Build plan

1. Check the mount branches; mount the existing studio panels in one shell.
2. Merge the workshop systems and the two annotation stores.
3. Real EPUB, DOCX and PDF export.
4. Owner picks the identity; build it with the lens kit.
5. Serial publishing (Expected) after the core ships.
6. Fix `lens-status.ts:902`, which still says creative-writing merges into paper.

Reuse: all `Cw*` panels, `PoetryStudio`, `ComposePanel`, `DatamusePanel`, literary search, The Binder's "Works" shelf for finished pieces.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
