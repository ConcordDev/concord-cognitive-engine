# Research — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** find the papers, read and annotate them, keep linked notes, check claims against evidence, and build an argument you can cite.

## 0. Intake

Lenses merged in: `research` (home), `paper`, `grounding`, `reasoning`, `debate`, `philosophy`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| research | 67 | Keep. Linked notes with backlinks and daily notes, reference library, collections, annotations, citation formats, bibliography, note graph, snapshots |
| paper | 45 | **Merge into research's library.** It is the same Zotero job built twice. Keep its extra depth: PDF attach, capture, enrich, find and merge duplicates, groups, version diff |
| grounding | 14 | Keep as **Check a claim**: fact check, claim breakdown, source credibility and bias, evidence, rebuttals |
| reasoning | 26 | Keep as **the one argument map**: premises, evidence, fallacies, schemes, scoring, export |
| debate | 21 | Fold into the argument map as a shared, two-sided map with positions and votes |
| philosophy | 32 | Its channels and blocks (an Are.na-style board) and its argument tools fold into notes and the argument map; thought experiments and frameworks become map templates |

**Main finding:** three argument-map engines (reasoning, debate, philosophy) and four arXiv feeds. One of each stays. Outside sources already wired: OpenAlex, arXiv, Crossref, Unpaywall, Semantic Scholar, PubMed, Wikipedia, Datamuse, Stack Exchange.

Overlaps to respect: chat (The Notebook) for conversation, graph (The Star Chart) for the knowledge graph, dtus (The Binder) for filing, education (The Reading Room) for learning. Research links out to them instead of copying.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Grad student | Zotero | Build a library for a thesis chapter | A topic and three seed papers | Chapter with correct citations | 40 references with PDFs; bibliography in APA pastes into Word cleanly |
| Grad student | Semantic Scholar, Connected Papers | Find what they missed | Seed papers | Two more key papers found | Citation network shows cited-by and references with source |
| Researcher | Obsidian, Roam | Keep notes that connect | Reading every day | A draft built from notes | Notes with backlinks; daily note; graph shows clusters |
| Researcher | Hypothesis, Zotero reader | Annotate a PDF | A paper open | Quotes and comments in the draft | Highlights sync to notes with page numbers |
| Journalist or analyst | Fact-check desk | Check a claim | A viral claim | A published check with sources | Claim broken into parts, each with evidence and its source |
| Student or debater | Kialo, Rationale | Map an argument | An essay prompt | A clear essay or a debate prep sheet | Map with premises, objections, evidence; exported outline |

Real devices: laptop at 1280–1920 px for reading and writing; phone at 390 px for capture and reading queue.

Won't do: write the thesis; grade an argument as true or false on its own say (scores show the rules used); host paywalled PDFs (Unpaywall finds legal open copies).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Find · search | One paper search across sources | Must | source filter, year, open access | OpenAlex, arXiv, Crossref, PubMed, Semantic Scholar | research and paper search | same paper from two sources shows once |
| Find · network | Citation network | Must | cited-by, references, depth 1–2 | Semantic Scholar, OpenAlex | `citationNetwork` | network for a known paper matches the source |
| Collect · capture | Add by DOI, URL, arXiv id or PDF | Must | auto metadata, duplicates check | Crossref | `paper-capture`, `paper-enrich`, `reference-add` | DOI fills title, authors, year |
| Collect · organize | One library with collections and tags | Must | collections, tags, reading status | none | merge `paper-*` into `reference-*` | one store, no duplicates |
| Read · annotate | PDF reader with highlights | Must | highlight, comment, page, colour | none | `paper-annotate`, `annotation-*` | highlight keeps its page after reload |
| Write · cite | Citation formats and bibliography | Must | APA, MLA, Chicago, BibTeX, RIS | CSL styles | `cite-format`, `bibliography-build` | BibTeX imports into Overleaf |
| Think · notes | Linked notes | Must | [[links]], backlinks, daily note, templates | 3 templates | `note-*`, `backlinks-for` | rename keeps links |
| Think · map | One argument map | Must | claim, premise, objection, evidence, scheme | argument schemes | reasoning `map-*`, `node-*`, `evidence-*` | export as an outline |
| Think · debate | Shared two-sided map | Expected | positions, votes, share link | none | debate actions on the same map | a shared viewer can't edit |
| Check · claim | Claim check | Must | split into parts, evidence per part, source rating with reasons | none | grounding actions | every rating shows why |
| Find · open copy | Legal open-access PDF | Expected | Unpaywall lookup | Unpaywall | research actions | no paywalled file stored |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry: not The Reading Room (library green, typed cards), not The Notebook (chat), not The Star Chart (graph), not The Binder (dtus), not Chambers' pink.

**A. The Margin (recommended).** A printed paper with wide margins full of pencilled notes: ivory paper, graphite, one indigo ink for actions.
- **Signature: the verified tick.** Every reference starts with a faint pencil "?" in the margin. When the server resolves it (DOI matched by Crossref, or a source found for a claim), the "?" is inked over as an indigo tick. Unresolved references stay pencilled and say so.
- **Palette family:** ivory, graphite grey, indigo ink as the only action colour, rule-line blue-grey.
- **Type:** Source Serif 4 for reading, Instrument Sans for controls, Commit Mono for DOIs and citation keys.

**B. The Seminar Table.** A long oak table with papers spread out and name cards. Signature: a paper slides into the middle when the group adds it. Risk: wood tones sit near The Reading Room.

**C. The Evidence Locker.** Numbered evidence bags and tags, for claim checks. Signature: a claim gets its seal when every part has a sourced piece of evidence. Strong for fact checking, cold for reading and notes.

## 4. First ten minutes and defaults

First open: "What are you researching?" One field. It runs a search, shows ten papers with sources, and offers **Add to library** on each. A starter note named after the topic opens beside them.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a paper | from DOI/URL/PDF | reference | Library, To read | the reference |
| New note | today's date or title typed | note | Notes | the note, cursor in it |
| New map | the claim typed | argument map | Maps | the root claim |

Empty states: Library empty says "Paste a DOI or drop a PDF to start your library." Claim check empty says "Paste a claim and I'll split it into parts you can check."

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Zotero RDF / BibTeX / RIS in | 500 references, no lost fields |
| BibTeX / RIS out | imports back into Zotero |
| Notes out as Markdown with links | opens in Obsidian with links working |
| Argument map out as outline and image | outline pastes into a doc |

| Job | Edge case | Test or reason |
|---|---|---|
| Capture | preprint later published | versions linked, not duplicated |
| Search | a source is down | others still return, the down one is named |
| Cite | author with non-Latin name | shown and cited correctly |
| Notes | two notes with the same title | link asks which one |

## Build plan

1. Owner picks the identity.
2. Merge paper into research's library (one store, keep paper's extra depth).
3. One argument map: reasoning's engine, with debate's sharing and philosophy's templates.
4. One arXiv feed and one search across sources.
5. Redirect the five absorbed routes; no domain deleted.
6. Builder walk, then a role walk as a grad student from topic to bibliography.

Reuse: research's notes and library, paper's PDF and duplicate tools, reasoning's map engine, grounding's claim check.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
