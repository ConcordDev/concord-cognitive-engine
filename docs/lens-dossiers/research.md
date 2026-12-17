# Research dossier

**Readiness: Not ready.** Three core jobs fail on the live site: the PDF reader is blank for arXiv papers, BibTeX export doesn't import cleanly into Zotero or Overleaf, and a journalist's claim check can't find any coverage. To reach Developing: the reader shows open-access PDFs with selectable text, a .bib and .ris file round-trips through Zotero, and claim check either finds sources or says plainly why not, using the user's own library as evidence.

Lens: **Research** = Research (home, `/lenses/research`) + Paper (`/lenses/paper`) + Grounding (`/lenses/grounding`) + Reasoning (`/lenses/reasoning`) + Debate (`/lenses/debate`) + Philosophy (`/lenses/philosophy`). Batch 1 of the merge map.
Walked: Dec 17, 2026, 13:05–13:15 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows, so the 390 px check is not done). Read and test only: nothing published, shared, minted or sent.
Product plan: PR 3288, `docs/lens-specs/research-product-sheet.md`. Frame: `LENS_ASSEMBLY_LINE.md`.

## 1. Identity

**Who it's for.** People who gather sources, read them, take notes and argue from them: a graduate student building a literature review, a journalist checking a claim before it runs, a hobbyist researcher keeping linked notes on a subject they love.
**What it replaces.** Zotero (library, add by DOI or arXiv id, citation styles, BibTeX and RIS out), a PDF reader with highlights, Obsidian (linked notes, graph, canvas), Elicit or Semantic Scholar (search across sources with citation counts), a fact-checking desk, and an argument-mapping tool such as Kialo or Rationale.
**One-line pitch (plan's pick, "The Margin").** A reading desk where every source, note and claim sits in the margin of what you're reading, and a claim turns from a pencil "?" into an inked indigo tick only when a real source backs it.
**Three roles walked.** Grad student (library, citations, reader, bibliography), journalist (search, claim check in Grounding, argument map in Reasoning), hobbyist (linked notes, graph, canvas, Discover). Debate and Philosophy were not walked separately; their tickets are listed in section 6.

## 2. What full product means

| Stage | Done means | Research today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on PR 3288 sheet: research 67, paper 45, grounding 14, reasoning 26, debate 21, philosophy 32 actions |
| 1 Users and jobs | 2–4 roles, 3–6 jobs each, owner approved | Drafted on the sheet; not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Library, add-by-id, dedupe, notes and wikilinks work; reader, export and one search don't |
| 3 Identity | Owner picks one pitch | Three pitches; "The Margin" recommended |
| 4 First ten minutes | Starter or guided empty state | Opens on a "Platform Feed" search desk; no "What are you researching?" start |
| 5 Data in and out | Every import and export round-trips | BibTeX broken, no RIS, no .bib/.ris file, no Zotero import |
| 6 Build | Mount, merge, restyle | Not started; six routes still separate, Grounding marked to merge into Graph |
| 7–9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | — |

**Full product, concretely:**
1. One Research app that opens on "What are you researching?": one field, ten papers with Add to library, a starter note.
2. One search across sources (OpenAlex, Crossref, arXiv, PubMed, Semantic Scholar) with filters (year, type, open access), sort (relevance, citations, date), paging and dedupe against the library.
3. One library: add by DOI, URL, arXiv id or PDF; collections and tags; Zotero RDF, BibTeX and RIS in; BibTeX and RIS out that round-trip back into Zotero.
4. A PDF reader that renders open-access PDFs in the page, with text selection, highlights and margin notes that cite back to the page.
5. Citations in APA, MLA, Chicago, Vancouver and BibTeX that are correct for journal articles and preprints, and a bibliography sorted by family name.
6. Linked notes with wikilinks, a labelled graph that includes references, and a canvas.
7. Claim check: break a claim into parts, find coverage, use the library's references as evidence, and show the verdict with its sources.
8. One argument map (Reasoning's engine, Debate's sharing, Philosophy's templates) whose premises can cite library references, exported as an outline.

## 3. Walk findings

### Top 3 blockers

1. **The PDF reader is blank.** Opening "Attention Is All You Need" in the library's reader shows an empty frame; the browser console reports `ERR_BLOCKED_BY_CSP`. The site's Content-Security-Policy (`concord-frontend/middleware.ts:202`) only allows YouTube in frames, and the reader loads `https://arxiv.org/pdf/<id>.pdf` straight into an iframe (`ResearchPdfReader.tsx:124`, `:192`). "Open in new tab" works, so the user reads elsewhere and pastes quotes back by hand. Same root cause as FIX-paper-005.
   - Check: open an arXiv paper and an open-access DOI paper in the reader at 1440 and 390 px; page 1 renders inside Concord, text can be selected, and a highlight saves with its page number and reloads.
2. **Citations don't round-trip.** BibTeX joins authors with commas (`author={Ashish Vaswani, Noam Shazeer, …}`) instead of " and ", so Zotero, Overleaf and biber read one giant author. A preprint comes out as `@article{… journal={arXiv}}` with no `eprint`, `archivePrefix` or `url` (`server/domains/research.js` ~:920–960). APA for an arXiv paper has no DOI or URL. There's no RIS format and no .bib or .ris file to download. The bibliography is sorted by first given name ("Ashish Vaswani" before "David Silver"), not family name (`research.js:1311`).
   - Check: add one journal article (10.1038/nature16961) and one arXiv preprint (1706.03762); download .bib and .ris; both import into Zotero with every author as a separate creator, the preprint keeps its arXiv id and URL, and the bibliography lists Silver before Vaswani. A server test covers each.
3. **No one search, no one app.** The best search in the lens, Discover (OpenAlex, with citation counts, open-access links and Add to library), is two levels deep inside Workbench. The top-level CrossRef tab ranks book chapters above the seminal Lewis et al. RAG paper (not in its top 15) and has no filters, sort or paging. The arXiv tab takes about 10 s, shows raw LaTeX, and has no Add to library at all; each card is an outbound `http://` link. The journalist's tools live in Grounding, which says it is deprecated and "scheduled to merge into the graph lens" (`lens-status.ts:318`), contradicting the plan. Its Find coverage fails with a raw "GDELT unreachable: upstream_error: fetch failed", and neither claim check nor Reasoning's argument map can use a library reference as evidence.
   - Check: from the Research home, one search for "retrieval augmented generation" returns Lewis et al. 2020 in the top 3 with filters for year, type and open access; Add to library works from every result; a claim check on "Retrieval augmentation reduces hallucination" lists that reference as evidence; `lens-status.ts` sends grounding to research.

The site chrome (floating buttons and banners crowding the bottom of the page) is fixed in unmerged PR 3286. It shows up here too but is not counted as this lens's blocker.

### Every issue

**Blockers**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | Library reader | arXiv PDF blocked by CSP; reader blank (top 1) | PDF renders in page with selectable text; highlight saves |
| B2 | Citations | BibTeX authors comma-joined; preprints lack eprint/url; no RIS; no .bib/.ris download (top 2) | .bib and .ris import cleanly into Zotero; server tests |
| B3 | Bibliography | Sorted by first given name (`research.js:1311`) | Sorted by family name, then year, then title |
| B4 | arXiv tab | No Add to library; whole card is an outbound http link | Every search result has Add to library; links use https |
| B5 | Grounding | Find coverage: "GDELT unreachable: upstream_error: fetch failed" shown raw | Falls back to another source or says "News search is down, try again" with a retry |
| B6 | Grounding | Fact check with no evidence: "No evidence provided. Add at least one evidence item" although the field says optional (same family as FIX-grounding-008) | Fact check with no evidence searches for some, or the field is marked required |
| B7 | Grounding / lens-status | Banner says Grounding merges into Graph; plan says Research | `lens-status.ts:318` mergeTarget 'research'; banner text matches |
| B8 | Claim check and argument map | No way to pick a library reference as evidence; evidence is typed by hand | "Cite from library" picker on evidence and premises |

**Slows a pro**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | Workbench | Discover (best search) buried two levels deep; CrossRef and arXiv are top-level but weaker | One search at the top of Research; Discover's engine behind it |
| S2 | CrossRef tab | Weak relevance; no filters, sort or paging beyond 15 results | Filters, sort, "Load more"; Lewis RAG in top 3 for "retrieval augmented generation" |
| S3 | Library | Add form opens below the large Analyze panel, off screen | Add opens at the top, focused, in view |
| S4 | Library | New reference takes about 4 s to show in the list | Appears at once (optimistic), confirmed when saved |
| S5 | Library | Preprint stored as journal "arXiv" with no id or URL | Item type preprint; arXiv id and URL kept |
| S6 | Reader | Quote must be pasted by hand for an annotation | Select text in the PDF to highlight and note |
| S7 | Reading & Cite | Bibliography scope is only "Entire library" | Scope by collection, tag or selection |
| S8 | Tabs | Switching tabs takes 2 s (CrossRef) to about 10 s (arXiv) | Tab switch under 300 ms; data loads behind a skeleton |
| S9 | Workbench | Blank until "New note" is pressed | Opens on the last note or a "Start a note" empty state |
| S10 | Graph | Nodes unlabelled; references not in the graph | Labels on nodes; references as a second node type linked from notes |
| S11 | Header | Lens status pill reads "CONNECTING" then "Offline" while the site says Online (also on Reasoning) | Pill matches the realtime connection or is hidden |
| S12 | Reasoning | Traces tab shows developer text: "HLR", "lattice orchestrator", "Set CONCORD_AWARENESS_LOOP=1 + deploy an agent" | Hidden from users, or plain words with a real empty state |
| S13 | Reasoning maps | Tree is an indented list, not a map; card still says "1 nodes" after a second node is added | Visual map; live count with correct grammar |
| S14 | Grounding | Decompose returns "1 atomic claims", repeating the input, numbered from "0." (FIX-grounding-009) | Splits a compound claim into parts, numbered from 1 |
| S15 | Grounding | Two claim checkers on one page (Quick claim verification and the Fact-grounding workbench) | One claim check |
| S16 | Grounding, Reasoning | DM recipient and collaborator fields ask for a raw user id | Search people by name |
| S17 | Header | Top strip lists 11 links, including the five lenses this one absorbs | After merge, absorbed lenses redirect into Research tabs |
| S18 | Export | Header export dumps the system feed, not the library (FIX-research-001) | Export is the user's library |

**Polish**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| P1 | Citations | "VANCOUVER" label overlaps its citation text | Labels sit above the text at every width |
| P2 | CrossRef, arXiv, Discover | Raw entities and LaTeX: "&amp;", "\\&amp;", "\textit", "Q\&A" | Decoded entities; LaTeX rendered or stripped |
| P3 | arXiv tab | Only two authors shown; no categories | "Vaswani, Shazeer et al." plus category chips |
| P4 | Workbench | Note editor body in monospace | Prose in the reading serif |
| P5 | Workbench | Save disabled until a title is typed, with no message (FIX-research-004) | "Untitled" default or a visible hint |
| P6 | All pages | "New note" floating button covers the last CrossRef result's Add button, the help "?" button and the footer; Grounding's "Check a claim" and Reasoning's "Open a trace" buttons overlap content and tabs | No floating action buttons; actions in a top bar |
| P7 | Phone 500 px | Tabs scroll sideways, hiding arXiv and Workbench | Tabs fit or move to a menu at 390 px |
| P8 | Phone 500 px | Library list sits below the Analyze panel | Library first; Analyze collapsible |
| P9 | Reasoning | Evidence fields abbreviated "Cred/Rel/Wt" | Full words: credibility, relevance, weight |
| P10 | Home | Search desk tab is labelled "Platform Feed" | Named for what it does, or replaced by the one search |

**What worked:** add by DOI (10.1038/nature16961) and by arXiv id (1706.03762); duplicate import caught ("Already in your library"); citations in five styles on the reference; annotation saved on page 1 ("Annotation saved on page 1"); CrossRef search with Add to library; Discover (OpenAlex) ranked Lewis et al. 2020 first with 31,475 citations and an open-access link, and its Add to library turned into "Imported"; wikilink autocomplete ("[[TES" suggested and inserted [[TEST Transformers]]); notes saved; graph showed "2 notes · 1 links · 0 orphans"; Canvas empty state is clear; Reasoning's argument map saved a claim and a supporting premise ("Supporting argument added") and exports Markdown, outline or JSON; Grounding's deprecation banner now shows (FIX-grounding-007 is fixed); everything reloaded intact on phone (4 references, 1 annotation).

## 4. Visual direction

Go with the plan's **"The Margin"**: the source is the page, and your thinking lives in its margin.

- **Layout (desktop ≥1280):** three columns. Library and collections 280 px left; the reader centre (PDF or abstract) on an ivory sheet; the margin 340 px right, holding notes, highlights, citations and claim ticks for what's open. Search is one bar at the top of the app, results replacing the centre column. No floating buttons: "New note", "Add source" and "Cite" live in the top bar.
- **Type:** Source Serif 4 for reading, abstracts and notes (18 px / 1.6). Instrument Sans for controls at 13–14 px. Commit Mono only for DOIs, arXiv ids, BibTeX and counts.
- **Colour:** ivory `#F7F3EA` (light) / `#191815` (dark), graphite text `#2B2A27` / `#E9E4DA`, rule grey `#8A857C`, one action colour indigo `#3B4BA8`. Highlights in a soft yellow `#F3E3A1` at 60%. Red `#B3412F` only for a contradicted claim. Drop the teal pill, the "Platform Feed" label and the developer text.
- **Signature:** a claim starts as a pencil "?" in the margin and inks into an indigo tick (240 ms stroke) only when the server returns a source that supports it; a contradicted claim gets a red strike. Nothing is ticked on the client's say-so.
- **Graph and map:** the same ivory sheet; notes as serif labels, references as small indigo book marks; the argument map as a left-to-right tree with pro in indigo and con in red, each premise showing its cited source.
- **Phone (390 px):** one column. The reader fills the screen; the library and the margin are bottom sheets; the search bar stays at the top; tabs become a short menu.
- **Motion:** quiet. Tab switch fades 120 ms; respect reduced motion.

**Visual-help repos:** MengTo/Skills helps most: `design-first-ui-prompting`, `no-ai-design-slop` and `audit-ai-design-slop`, and its editorial layouts (`book-serif-index`) for the reader and margin. struqapp/struq-design helps a little: its single token block fits the ivory, graphite and indigo tokens; its blocks are for landing pages. sickn33/agentic-awesome-skills: use only for a general front-end or accessibility skill. Moh4696/open-3d-skills and cloudai-x/threejs-skills don't fit Research; the graph should stay 2D.

## 5. Code map

Repo ConcordDev/concord-cognitive-engine, read at main `689ae1108` on Dec 17.

**Routes and pages**
- `concord-frontend/app/lenses/research/page.tsx` (204 lines): tabs search (`SearchDeskPanel`, labelled "Platform Feed"), Library (`ResearchLibrarySection`), CrossRef (`CrossRefPanel`), arXiv (`ResearchArxiv`), Workbench (`ResearchWorkbench`). Tablist :155 (`overflow-x-auto`); floating "New note" :195 (`fixed bottom-8 right-8 z-30`). No greeting.
- `app/lenses/paper/page.tsx` (175), `grounding/page.tsx` (111), `reasoning/page.tsx` (156), `debate/page.tsx` (148), `philosophy/page.tsx` (180).

**Components** (`concord-frontend/components/research/`)
- `ResearchLibraryPanel.tsx` (1142, test 98): library list, add form, reference detail, citations; mounts `ResearchPdfReader`.
- `ResearchPdfReader.tsx` (245): `frameSrc` :124, iframe :192, "Open in new tab" :186.
- `ResearchLibrarySection.tsx` (91): mounts `ResearchBibliographyPanel` (161) and `ResearchCollectionsPanel` (142).
- `ResearchWorkbench.tsx` (658): notes, Daily, Templates, Review, `NoteGraphView` (242, SVG labels ~:220), `NoteCanvasBoard` (699), `AcademicSearchPanel` (201, the Discover tab, :110), `LiteratureReviewPanel` (346).
- `SearchDeskPanel.tsx` (925), `CrossRefPanel.tsx` (379, also used by `components/paper/DiscoverPanel.tsx`), `ResearchArxiv.tsx` (56).
- Not used by Research: `ArxivPanel.tsx` (185; bio, chem, neuro, ml, robotics, quantum, math, physics), `PubMedPanel.tsx` (187; bio, neuro). The plan's "four arXiv feeds" are these plus `ResearchArxiv` and paper's.
- `components/lens/LiveIndicator.tsx:90`: 'Connected' / 'CONNECTING' / 'Offline'.
- `concord-frontend/middleware.ts:202`: `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com`; asserted in `tests/middleware.test.ts:335`.
- `lib/lenses/lens-status.ts` ~:318: grounding `deprecated`, `mergeTarget: 'graph'`; many lenses (hypothesis, reflection, metacognition) merge into 'paper'; inference into 'reasoning'.

**Server**
- `server/domains/research.js` (2807 lines, 67 actions): citation formatter ~:920–960 (BibTeX authors, `@book`/`@article` only); `CITATION_STYLE_NAMES` apa, mla, chicago, vancouver, bibtex (no RIS); bibliography sort :1311; arXiv PDF URL :1675–1700; arXiv search over `http://export.arxiv.org` :1821; OpenAlex mapping :1933.
- `server/domains/paper.js` (1148), `grounding.js` (1474), `reasoning.js` (1031), `debate.js` (579), `philosophy.js` (891). Three argument-map engines: reasoning, debate, philosophy.

**Tests today**
- Frontend: `components/research/ResearchLibraryPanel.test.tsx`; grounding (390-tab-fit, factcheck-noevidence-008, quick-workbench, slice-b7, use-lens-grounding); debate (argument-strength, lens-states); paper (a11y-bundle, depth-badge, item-keep, shortcut-guard); philosophy (a11y-bundle, full-build, lens-states, bottom13-005); reasoning (chain-analysis, traces-build/coverage/states).
- Server: 22 `research-*` tests (academic-resolve, citation-strictness, crossref-locator-007, import-dedupe, live-arxiv, reference-pdf, zotero-domain-parity and others), paper-* (4), grounding-* (~12), reasoning-* (~9), debate-* (~6), philosophy-* (~5).
- Missing: BibTeX " and " authors and preprint fields, RIS export, bibliography sort by family name, reader rendering under the CSP, one search across sources, library reference as evidence.

**Plan docs on pr3288:** `docs/lens-specs/research-product-sheet.md`, `research-wave3-audit.md`, `research-capability-map.md` (claims a `research-greeting` test id; none in the code), `research.md` (claims about 95% Obsidian + Elicit parity; this walk doesn't support that).

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl`.

| Ticket | Status | What | This plan |
|---|---|---|---|
| research-001 | open | Export dumps system feed | Still true per code; step 5 |
| research-002 | open | Question returns papers, no synthesized answer | Not retested; step 9 |
| research-003 | open | Daily tab auto-creates a note | Not opened; step 2 |
| research-004 | open | Empty title disables Save; no tablist arrows | Save still silent; arrow fix in code, verify; step 2 |
| research-005 | open | Lighthouse a11y 85 | Not rerun; step 10 |
| research-006 | open | arXiv unreachable | Verified fixed live (results load, slowly); close |
| research-007 | open | APA/MLA omit volume, issue, pages | Code has a fix; verify in step 1 |
| research-008 | open | Author names inconsistent | Not retested; step 1 |
| paper-005 | open | PDF preview blocked by CSP | Same as B1; step 3 |
| paper-001, 004, 007, 009–014 | open | filters, tab lag, a11y, abstract, share, marketplace, .dtu feedback, delete, mobile New Paper | Fold into the paper merge (step 8) |
| paper-002, 003, 006, 008 | fixed, pending verify | PDF export, year, collections delete, mobile overlap | Verify in step 8 |
| grounding-007 | open | No deprecation notice | Verified fixed (banner shows); close, then fix its text (step 6) |
| grounding-008 (high), 009 | open | Unverifiable for a true claim; Decompose repeats input | Seen again; step 6 |
| grounding-010 (high) | open | Minted item not found after reload | Not tested (nothing minted); step 6 |
| grounding-001–006, 011, 012 | open | reload errors, 390 clipping, validation, export, Ask banner, light theme, trending, audit trail | Fold into step 6 |
| reasoning-001–005, 008 | open | 422s, Cross-check empty, Lighthouse crash, weak heuristics, no edit/delete, library filter | Step 7 |
| reasoning-006, 007 | fixed, pending verify | Escape, mobile tabs | Mobile overlap still seen at 500 px; step 7 |
| debate-001, 002, 007–014, 018 | open | validation, dead controls, duplicates, resets, no edit/delete, scoring | Step 7 |
| debate-003–006, 015–017 | fixed, pending verify | export, Escape, arrows, mobile, voting, contrast | Not walked; verify in step 7 |
| philosophy-002, 005 | open | a11y 92, Add button | Step 7 |
| philosophy-001, 003, 004, 006 | fixed, pending verify | Escape, 390 overlap, silent validation, delete confirm | Not walked; verify in step 7 |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each ships with the tests named.

1. **Citations that round-trip.** BibTeX: authors joined with " and "; `@misc` (or `@article` with `eprint`, `archivePrefix={arXiv}`, `primaryClass`, `url`) for preprints; DOI or URL in APA and MLA for preprints; volume, issue, pages (research-007); consistent author names (research-008). Bibliography sorted by family name, then year (`research.js:1311`). Store preprints as type preprint with arXiv id and URL. Test: server tests for each style on one article and one preprint; sort test with Silver and Vaswani.
2. **No floating buttons, no blank Workbench.** Move "New note" into the tab bar; Workbench opens on the last note or an empty state; Save with no title uses "Untitled" or shows a hint; Daily doesn't create a note until you type. Test: Playwright at 1280/1440/390, the last CrossRef result's Add is clickable; Workbench shows a surface on first open.
3. **A reader that renders.** Serve open-access PDFs through a same-origin proxy route (allow-list arxiv.org, OpenAlex/Unpaywall open-access hosts; size and type checks) and render with pdf.js, with text selection creating highlights tied to the page. Leave the CSP strict. Test: arXiv and DOI PDFs render; selection creates a highlight that reloads; `middleware.test.ts` still passes.
4. **Files in and out.** RIS format; .bib and .ris download for the library, a collection or a selection; import BibTeX, RIS and Zotero RDF with dedupe; header export is the user's library (research-001). Test: export, re-import, nothing duplicated; a fixture from Zotero imports with every creator.
5. **One search.** Promote Discover's OpenAlex engine to a search bar at the top of Research, with Crossref and arXiv as sources behind it; filters (year, type, open access), sort (relevance, citations, date), "Load more"; Add to library on every result; decode entities and LaTeX; https arXiv. Retire the separate CrossRef and arXiv tabs. Test: "retrieval augmented generation" returns Lewis et al. 2020 in the top 3; no "&amp;" in any result.
6. **Claim check folded in.** One claim check (drop the second checker); "Cite from library" as evidence; Decompose that splits compound claims; GDELT failure falls back or says so in plain words; evidence field honest about being required; `lens-status.ts` grounding → research and banner text to match; mint findable after reload (grounding-010). Test: the RAG claim checks against a library reference; GDELT mocked down shows the plain message.
7. **One argument map.** Keep Reasoning's engine, add Debate's sharing and Philosophy's templates; premises cite library references; a visual left-to-right map; live node count; hide Traces developer text; people picker by name instead of raw ids. Test: map with two premises, each citing a reference, exports as an outline with citations.
8. **Paper merges into the library.** One library for papers and references; manuscript writing stays as a Research tab or moves to Writing per the merge map; fold paper tickets. Test: a paper added in the old Paper route appears in Research's library after migration.
9. **Redirect the five routes.** `/lenses/paper`, `grounding`, `reasoning`, `debate`, `philosophy` redirect to Research tabs; header strip stops listing them; honest status pill (hide or match the realtime state). Test: each old route lands on the right tab; pill never says Offline while connected.
10. **The Margin restyle and first ten minutes.** Tokens, Source Serif 4 / Instrument Sans / Commit Mono, three-column desk, margin with the verified tick, labelled graph with references, phone sheets; "What are you researching?" start with ten results and a starter note. Test: visual snapshots at 390/1280/1440/1920, nothing overlaps; a new account reaches a result and a note in one step; Lighthouse a11y ≥ 95 (research-005).

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Ticked only where true today.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: grad student blocked at reader and export, journalist blocked at coverage, hobbyist mostly worked)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next (Workbench is blank)

**In and out**
- [ ] Every import the jobs need works (no BibTeX, RIS or Zotero import seen)
- [ ] Every way out round-trips (BibTeX broken, no RIS)
- [x] Saved work from the old version still loads (references, annotation and notes reloaded on phone)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (not tested; one account)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus
- [x] What the user just made stays on screen after create (reference, note, annotation, map premise all stayed)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in Conclaude

All private; nothing minted, published, shared or sent.
- Research library, 4 references: "Mastering the game of Go with deep neural networks and tree search" (DOI 10.1038/nature16961), "Attention Is All You Need" (arXiv 1706.03762), "Active Retrieval Augmented Generation" (added from the CrossRef tab), and Lewis et al. 2020 "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks" (added from Discover).
- Annotation on page 1 of "Attention Is All You Need" ("TEST walk note").
- Workbench notes **"TEST Transformers"** and **"TEST RAG reading"** (linked by a wikilink).
- Reasoning argument map **"TEST Does RAG reduce hallucination?"** with root claim "TEST Retrieval augmentation reduces hallucination in LLM answers." and one supporting premise "TEST Lewis et al. 2020 report more factual generations with RAG."
- Grounding: fact checks and a Decompose run on the RAG claim; nothing minted, sent by DM or published.
