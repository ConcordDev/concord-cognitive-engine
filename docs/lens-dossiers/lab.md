# Lab dossier

**Readiness tier: Not ready.** The chemistry safety desk prints confident hazard classes and GHS
pictograms that are wrong for common reagents, and the signed notebook lets one person sign and
witness their own page under any name they type. Both are the parts a scientist would trust most.

**To reach Developing:** replace the keyword hazard table with PubChem GHS data that shows its
source, refuse a witness who is the author, and take the signer's name from the signed-in account.

**To reach Production after that:** a second walk passes, the merge of physics, chem, quantum,
materials, math and bio into one Lab page is done, and the duplicate notebooks, periodic tables,
unit converters and arXiv feeds are down to one each.

Walked 2026-12-17 on concord-os.org in the Conclaude account, desktop 1440 px and phone width
(500 px, the narrowest this browser goes; the checklist asks 390 px, so re-check there). Lab's plan
is `docs/lens-specs/lab-product-sheet.md` on PR 3288; the code read was the `pr3288` and `main`
branches of ConcordDev/concord-cognitive-engine. Read-only walk: nothing published, shared, sent
or bought.

**People walked**
- A chemistry student planning an experiment and checking what is safe to put next to what.
- A biology researcher keeping a lab notebook, logging a reagent and designing guides.
- A lab tech running daily QC on an instrument before releasing results.

---

## 1. Identity

**Lab** is the working bench for science: a signed lab notebook, protocols, samples and inventory,
and the calculators and simulators for chemistry, biology, physics, materials, maths and quantum,
with every result saying where it came from.

Lab is the home of the science super-app. The plan merges seven lenses into it: lab, physics, chem,
quantum, materials, math and bio (merge map batch 2, 7 → 1). Today those are still seven separate
pages, and Lab's own page shows none of their tools.

**Who it is for, and the job each one finishes**

| Role | The job, end to end | What they use today instead |
|---|---|---|
| Lab tech / grad student | Run a plate, log the result, check QC, sign the page | Benchling, LabArchives, Westgard rules |
| Molecular biologist | Design a construct, order primers, log the clone | SnapGene, Benchling |
| Chemistry student | Look up a compound, check hazards, balance a reaction, work out a yield | PubChem, ChemDraw |
| Teacher | Set a class lab, give each student the protocol, collect results | Google Classroom plus a PDF |
| Engineer | Pick a material against a spec, check corrosion | Granta, Materials Project |

Devices the plan names: a laptop at the bench, used with gloves on, and a tablet in a fume hood.
Both need big targets and no typing of long strings.

**What Lab will not do:** safety decisions. The plan's own line is "Not for safety decisions. Check
the SDS and your lab's chemical hygiene plan." Today the app does the opposite of that line.

## 2. What full product means

Stages follow LENS_ASSEMBLY_LINE.md. A stage is done when its exit test passes.

**Stage A — honest and safe (must come first)**
- Hazard data comes from PubChem's GHS record, with the source and retrieval date on every row.
  No hazard is ever guessed from a keyword in the name.
- Compound not found in PubChem says so and shows nothing else. No fallback classification.
- Incompatibility checking either uses a real sourced table or is removed, with a line saying where
  to look instead.
- Every number on the page is tagged: computed here, from PubChem, from Materials Project, or
  teaching model.
- The data-tier badge matches the panel under it.

**Stage B — one signed notebook**
- Create, edit, version. Sign as author; witness by a different account; page locks on signing.
- The seal shows the signer, the witness, both times and a hash of the content.
- A signed page refuses every edit, server-side as well as in the UI.
- Export to PDF with the signatures on it.

**Stage C — the benches, each one of them**
- Chemistry: periodic table, molar mass, molarity, stoichiometry with a real balance check, SMILES
  and PubChem lookup, structure view.
- Biology: sequence tools, ORF and translate, primers with Tm within 1 °C of a reference tool,
  plasmid map, cloning, CRISPR guides.
- Physics: kinematics and projectile in closed form, energy conserved in a free-fall run.
- Maths: CAS that refuses division by zero and handles complex roots.
- Quantum: a simulator whose Bell state reads 50/50 with real labels.
- Materials: Materials Project search that needs a key and says so, corrosion, crystal view.

**Stage D — the bench as one app**
- Benches are drawers of the Lab page, not seven routes. Six routes redirect.
- One periodic table, one unit converter, one arXiv feed, one notebook.

**Stage E — in and out**
- Notebook PDF with signatures, FASTA and GenBank, SMILES and MOL, OpenQASM, QC results as CSV.
- Export includes the panel records, not only the experiment row.

**Stage F — multi-user**
- A teacher makes a class lab, shares a protocol, sees each student's own notebook, and cannot
  edit a student's signed page.

## 3. Walk findings

### Top 3 blockers

1. **The safety desk prints wrong hazards with confident pictograms.** Chem > Safety, "Safety
   Sheet". Two common reagents came back with the wrong hazard class and the wrong GHS pictograms:
   one liquid was labelled a flammable compressed gas with cylinder-handling advice and the storage
   line "away from oxidizers", when it is itself an oxidizer; another was given a skull pictogram it
   does not carry and lost the flammability it does carry. The source is nine regular expressions
   over the compound's name (`server/domains/chem.js`, `HAZARD_KEYWORDS`, around line 538), and the
   first-aid and disposal text is the same for every result. The two "sources" shown are a PubChem
   search link and a generic index page, neither of which is where the data came from.
   *Acceptance:* every hazard row comes from the PubChem GHS record for the resolved CID and shows
   that source with a date; an unresolved name shows no hazards at all; the panel carries the line
   "Check the supplier's SDS and your lab's chemical hygiene plan."

2. **Anyone can sign and witness their own notebook page, under any name they type.** Lab >
   Notebook. I created an entry, pressed Witness as the author and it was accepted; then Sign & Lock
   as the same person. The card then read "witnessed by" and "signed by" the same raw account UUID.
   In `server/domains/lab.js`, `notebook-sign` takes the name from `params.name` and never compares
   the witness with the author, so the signer's name is whatever the client sends. `notebook-update`
   refuses edits only once status is `signed`, so a witnessed page can still be edited and keeps its
   witness stamp. There is no content hash and no confirmation before an irreversible sign.
   *Acceptance:* witness is refused when it is the author's account; the name comes from the
   signed-in account, not the request; witnessing is refused before the author has signed; a signed
   page refuses `notebook-update` server-side; the seal shows signer, witness, both timestamps and a
   content hash; signing asks "Sign and lock this page? It cannot be edited after this."

3. **Materials Project search invents database records.** Materials > MP search, formula `Fe2O3`,
   with no API key configured. The panel is labelled "free api key required" and then returns about
   twenty results with IDs shaped `mp-aaabsevm`, `mp-aaaciufc`, each with a density, band gap,
   formation energy and hull distance. Real Materials Project IDs are `mp-` plus digits, so every one
   of these is fabricated, and the band gaps do not match the real phases. The plan's Must for
   materials is "no key → says how".
   *Acceptance:* with no key the panel shows how to get a free key and returns nothing; with a key it
   returns real records whose IDs link to materialsproject.org; `notComputed()` / `HONEST_BOUNDARY`
   is used for everything not computed.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Chem > Safety > Safety Sheet | Hazard class and GHS pictograms wrong for two common reagents; identical first-aid and disposal text for every compound; "sources" are a search link and a generic index | Hazards come from PubChem GHS for the resolved CID, with source and date; no record, no hazards |
| 2 | Chem > Safety > Interaction check | A genuinely incompatible pair came back "No known incompatibilities"; an inert pair (table salt and water) came back "1 HIGH severity — segregate immediately" with a violent-reaction line | Either a sourced incompatibility table, or the tool is removed and the panel says to use the SDS and the lab's hygiene plan |
| 3 | Chem > Safety > Interaction check | Every high result prints the same child-voiced alert, "Never mix these… tell an adult", in a tool a graduate student uses | One register, chosen for the role; the alert text comes from the matched rule, not a constant |
| 4 | Lab > Notebook | Witness accepted from the author's own account; signer and witness shown as a raw UUID | Witness refused when author = witness; names from the account record |
| 5 | Lab > Notebook | Sign & Lock irreversible, with no confirmation step | Confirm dialog naming what locking means |
| 6 | Lab > Notebook | After signing, the UI hides Edit, but `notebook-update` only refuses on `signed`, so a witnessed page is still editable and keeps the witness stamp | Server refuses updates once witnessed or signed; test covers the API, not the button |
| 7 | Lab > Notebook | No timestamps, no seal, no content hash on the card | Seal block with signer, witness, both times and a hash |
| 8 | Lab > Notebook | Delete link sits mid-card between fields | Destructive action separated, with a confirm (FIX-lab-001) |
| 9 | Materials > MP search | Fabricated `mp-` IDs and properties with no key | No key → how to get one, and no results |
| 10 | Lab page, first screen | Opens on "Experiment Sandbox", a code box that runs nothing ("Compute: none"), with an empty organ picker | First screen is the notebook and today's work; no code box unless a bench needs one |
| 11 | Lab page | "Lab Analysis" buttons (Calibration Curve, QC Analysis, Sample Tracker, Experiment Design) stay disabled: "Create a lab experiment artifact to run analysis" | The tools open on their own; or the button says plainly what to make first and makes it |
| 12 | Lab page, `handleAction` | Analysis acts only on `experimentItems[0]`, the first experiment, whatever is selected | The action runs on the selected record; selection is visible |
| 13 | Lab page | Stats read Experiments 0, Equipment Count 0, Active Today 0 after I created a notebook entry and a reagent | Counters count what the user made, or they are removed |
| 14 | Lab page | Header badge "Data tier: Simulated. Not real data." sits over a real notebook and real inventory | Badge is per panel and matches it |
| 15 | Lab page | Workspace strip lists 20 lenses including Mining, Forestry, Landscaping and Telecom, and leaves Bio out | Strip lists the six benches the merge names, Bio among them |
| 16 | Lab page | "Adjacent Reality Explorer — explore what COULD BE" sits beside the notebook | Removed from Lab, or moved to the lens that owns it |
| 17 | Lab page | Header copy: "Run experiments against the growth organs" | Bench vocabulary: experiments, samples, runs |
| 18 | Lab > QC trend | Mean 100, SD 2, eight points including 107, 105, 105: flagged one 1-3s rejection, but reported the two consecutive values above +2SD as "1-2s warning" only | 2-2s fires a rejection on two consecutive same-side values beyond 2SD; 4-1s and 10x also implemented, each named in the result |
| 19 | Lab > QC trend | Levey-Jennings chart drawn on a 0–120 axis, so the data sits in a flat band | Axis spans mean ± 4SD with the ±1, ±2, ±3 SD lines drawn and labelled |
| 20 | Lab > Inventory | Expired and low-stock flags both worked, counters correct | Keep; add a test |
| 21 | Chem page | Deprecation note says chem merges "into the sim lens"; the plan merges it into Lab | Note names Lab, and the same note appears on all six benches |
| 22 | Chem > PubChem | Searching one compound said "No PubChem records for that name" although the record exists; a later search showed the previous compound's record for about four seconds before updating | Responses are matched to their request; a stale panel never shows another compound's data |
| 23 | Chem, Materials | Panels render blank or stale for several seconds after a tab click, with no spinner | A loading state, and the panel paints within 1 s on a warm page |
| 24 | Materials page | Two tab rows: 13 view tabs above and 7 mode tabs below repeating Overview, Library, Tests, Compare, Suppliers, Composites, Standards | One row of tabs |
| 25 | Bio > Sequences > CRISPR | Guides computed, and the method note is honest: it states the scoring rule and says off-hits are counted "elsewhere in the target" | Keep this. Add the plain line above the table: "Off-targets within this sequence only, not the genome." Rename the column so "Composite" does not read as a genome-wide specificity score |
| 26 | Lab, Materials | Connection indicator sat at "CONNECTING" then "Offline" through a working session | Indicator reflects the real connection, or it goes |
| 27 | Phone, 500 px | The first screen of Lab is three full-width zero counters, then the code box; the notebook is far below | Notebook first on a phone; counters collapse to one line |
| 28 | Phone, 500 px | Floating "New experiment" button overlaps the footer, beside the help button and above the bottom tab bar | One floating action, clear of the bar (FIX-lab-008 says fixed; re-check at 390 px) |
| 29 | Phone, 500 px | Workspace strip is cut off after "Quantum" under the share and export icons | Strip scrolls with a visible cue and does not run under the icons |
| 30 | Phone, 500 px | Code box shows "⌘↵ to run" on a touch device | Keyboard hints hidden where there is no keyboard |
| 31 | Site chrome | Music player bar and footer crowd every lens — already fixed in PR 3286, not counted against Lab | Merge 3286 |

Not walked, and worth a pass before the re-walk: Lab's Protocols, Plates, Runs and Constructs tabs,
the multi-user class lab (create and join by org id), physics, maths and quantum, whose open tickets
are in section 6.

**One more thing to look at.** Ticket FIX-chem-003 records hidden text addressed to AI agents found
in the chem page's DOM during an earlier walk. I did not see it and did not act on anything; it is
worth grepping the seed data and user-generated content for, because an agent reading that page
would be reading someone else's instructions.

## 4. Visual direction

The plan's recommended identity is **The Bench**, and the walk supports it: the lens must read as
instrument-grade, because people are about to trust numbers from it.

**Layout.** One page, benches as drawers down the left at 1440 px (220 px rail, 1 rem gutters), the
work surface filling the rest. The notebook is the home surface, not a sandbox. The top strip holds
only the lens name, the account and the search; the six benches live in the rail. At 1280 px the
rail collapses to icons; at 390 px it becomes a bottom sheet and the notebook is the first screen.
Nothing floats over content: the new-entry action sits in the surface header.

**Type.** Inter Display for headings (28 / 22 / 18 px, 600), Inter for controls (14 px, 500), and
IBM Plex Mono for every number, sequence, SMILES and lot code (14 px, tabular figures). Numbers
never change width as they update.

**Colour.** Lab-coat white `#F7F7F5` and brushed stainless `#D8DBD9` for surfaces in light mode;
in dark mode a graphite `#16181A` with borosilicate-glass edges, a faint green `#9FC7B0` hairline.
One action colour, flame orange `#E2561F`, used for the single primary action on a surface and
nothing else. State colours are reserved: green `#2E7D52` for in control, amber `#B8761B` for a
warning rule, red `#B3261E` for a rejection. Hazard pictograms keep their own GHS red diamond and
are never drawn unless the data behind them is sourced.

**Motion.** Almost none. 120 ms fades between drawers, no slide. The one piece of motion worth
having is the witness seal: when a page is signed, the seal stamps into the corner over 200 ms and
stays. Charts draw their series in 200 ms, once, with no replay on re-render.

**Provenance, everywhere.** Every value carries a small mono tag: `computed here`, `PubChem`,
`Materials Project`, `teaching model`. The tag is part of the number's row, not a footnote. This is
the thing that makes a scientist trust the page, and the CRISPR panel already does a version of it.

**Phone.** 390 px: one column, 44 px minimum targets (gloves), no hover-only controls, no typing of
long strings — sequence and SMILES fields take a paste and a scan. QC charts scroll horizontally
with the axis pinned.

**Repos that help.** `MengTo/Skills` and `struqapp/struq-design` for the drawer layout, type scale
and dense-table work, which is most of this lens. `cloudai-x/threejs-skills` and
`Moh4696/open-3d-skills` only for the two surfaces that need 3D: the molecule conformer view and the
crystal structure view. The notebook, QC and inventory surfaces need no 3D at all.

## 5. Code map

Repository: `ConcordDev/concord-cognitive-engine`.

**Routes and pages**
- `concord-frontend/app/lenses/lab/page.tsx` (564 lines) — home; `handleAction` uses
  `experimentItems[0]`; `runExperiment` only writes an `experiment` record.
- `concord-frontend/app/lenses/chem/page.tsx` (144) — views Elements, Reactions, Compounds,
  Workbench, Structure, Lab bench, Safety; hard-codes the "educational and research modeling only"
  banner around line 109.
- `concord-frontend/app/lenses/bio/page.tsx` (318), `physics/page.tsx` (170),
  `quantum/page.tsx` (75), `materials/page.tsx` (133), `math/page.tsx` (119) — the six that redirect
  into Lab at stage D.

**Components**
- `components/lab/ELNWorkbench.tsx` — notebook; `components/lab/LabOrgPanel.tsx` — class lab;
  `components/lab/ArxivLabFeed.tsx` — one of four arXiv feeds.
- `components/chem/ChemSafetyPanel.tsx` (285) — the safety desk. Its header comment claims
  `generate-safety` "returns a real GHS hazard-class + pictogram + first-aid profile from a
  keyword-matched hazard table"; the comment is accurate about the method and wrong about the word
  "real".
- `components/chem/` also holds SafetyDeskPanel, ElementsPanel, ReactionsPanel, CompoundsPanel,
  ChemWorkbenchPanel, StructureLabPanel, LabBenchPanel, PubChemPanel, ArxivPanel.

**Server domains** (`server/domains/`, macros registered with `registerLensAction`)
- `lab.js` (1639) — notebook actions at roughly lines 762–915: `notebook-create`, `notebook-list`,
  `notebook-update`, `notebook-delete`, `notebook-sign`. QC and inventory live in the same file.
- `chem.js` (1978) — `generate-safety` and `check-interactions` at roughly 538–660;
  `explore-element` carries eleven bundled elements.
- `bio.js` (1781), `physics.js` (1423), `quantum.js` (905), `materials.js` (1515), `math.js` (2044).

**Tests**
- `server/tests/lab-domain-parity.test.js` — the existing lab suite (26 cases); the notebook
  signing rules belong here.
- `tests/lab-003-explorer-title.test.ts` — the pattern for a frontend regression test.

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl`. Lab has 10 rows; the benches it absorbs carry the rest.

**Lab**

| Ticket | Severity | State | This dossier |
|---|---|---|---|
| FIX-lab-001 notebook entries have no delete control | medium | open | Closed by step 2 (issue 8) |
| FIX-lab-002 export omits notebook entries | medium | fixed, unverified | Verify in step 7 |
| FIX-lab-003 explorer min/max and title length | low | fixed, unverified | Explorer is removed in step 6 (issue 16) |
| FIX-lab-004 Run Experiment discloses no compute class | low | open | Closed by step 6: the sandbox goes |
| FIX-lab-005 Escape does not close Share | low | fixed, unverified | Verify |
| FIX-lab-006 feed post delete has no confirm | low | fixed, unverified | Verify |
| FIX-lab-007 Ask about Lab answers nothing | medium | fixed, unverified | Verify |
| FIX-lab-008 phone: bottom nav overlaps the floating button | low | fixed, unverified | Re-check at 390 px (issue 28) |

**Benches** — not closed here, but they are Lab's problems after the merge:
chem-001 stoichiometry accepts unbalanced equations and returns wrong yields (high);
chem-002 the balancer returns "balance failed" for every equation, its own placeholder included
(high); chem-003 hidden agent-directed text on the page (medium); chem-004 molar mass shows the
previous compound; bio-001 invalid bases accepted as DNA; bio-002 ORF count 0 on a sequence that has
one; bio-004 protein mass estimated at 110 Da per residue, unlabelled; quantum-001 the simulator
prints `|undefined>` and NaN% for every circuit (high); physics-004 thousands of joules of energy
drift in a free-fall run (high); materials-006 MP search and crystal view unusable without a key —
which is the honest half of blocker 3; materials-008 recommends a material that meets none of the
requirements; math-001 CAS returns 7/0 unchanged.

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

One PR each, smallest first, each with the test named.

1. **Honest hazards.** Replace `generate-safety` with a PubChem GHS lookup: resolve the name to a
   CID, read the GHS classification, show each hazard row with its source and retrieval date, and
   return nothing when the compound does not resolve. Add the SDS line to the panel. Fix the
   component's header comment. *Tests:* two known compounds return their real GHS classes;
   an unresolvable name returns no hazards; no code path produces a hazard from a name match.
2. **Interactions: source it or drop it.** If no sourced table is available, remove
   `check-interactions` and its panel and leave a line saying to use the SDS and the lab's chemical
   hygiene plan. *Test:* the action is gone, or every result carries a citation.
3. **Notebook signing.** Witness refused when author and witness are the same account; name taken
   from the account record; witness refused before the author has signed; `notebook-update` refused
   once witnessed or signed; store a content hash; add the confirm dialog and the seal.
   *Tests:* in `server/tests/lab-domain-parity.test.js`, self-witness refused, edit-after-witness
   refused, edit-after-sign refused at the API, hash stable across a reload.
4. **Materials honesty.** With no key, show how to get a free key and return nothing; with a key,
   return real records; reuse `notComputed()` / `HONEST_BOUNDARY`. *Test:* no-key search returns
   zero rows and the how-to message; no fabricated IDs anywhere in the response.
5. **QC rules.** Implement 2-2s, 4-1s and 10x beside 1-3s and 1-2s, each named in the result;
   redraw Levey-Jennings on mean ± 4SD with labelled SD lines. *Test:* the series from this walk
   (100, 101, 99, 107, 100, 105, 105, 99 with mean 100, SD 2) returns a 1-3s rejection and a 2-2s
   rejection.
6. **Lab's first screen.** Notebook and today's work first; remove the Experiment Sandbox and the
   Adjacent Reality Explorer; analysis tools open on their own and act on the selected record; fix
   the header copy; make the data-tier badge per panel; put Bio in the workspace strip and take the
   unrelated lenses out. *Test:* a new account opens on the notebook; analysis runs against a
   selected record, not the first one.
7. **Request hygiene.** Match responses to requests in the PubChem and search panels, add loading
   states, kill the stale-render window. Verify FIX-lab-002, -005, -006, -007 while in here.
   *Test:* two searches in quick succession never show the first one's result.
8. **One of each.** Fold four notebooks into the Lab notebook, three unit converters and two
   periodic tables into one each, four arXiv feeds into one. *Test:* one route per tool; old routes
   redirect.
9. **Benches as drawers.** Lab holds the six benches; `physics`, `chem`, `quantum`, `materials`,
   `math`, `bio` redirect into it. *Test:* each old route lands on its drawer with its state intact.
10. **Phone pass at 390 px.** Notebook first, 44 px targets, one floating action clear of the bar,
    scrollable strips with a cue, no keyboard hints. *Test:* a 390 px snapshot per drawer with no
    overlap.
11. **Provenance tags.** Every number carries `computed here`, `PubChem`, `Materials Project` or
    `teaching model`. *Test:* a render test asserts a tag on every value row.

## 8. Finished-product checklist

From LENS_ASSEMBLY_LINE.md. State after this walk.

**Users** — roles and jobs are written in the plan and owner-approved: yes. Every job done end to
end by an outside tester: no, this is the first outside walk and three jobs failed inside it. Real
device checks (a bench laptop with gloves, a tablet in a fume hood): not named or scheduled.

**Depth** — Musts built to depth with a test: no. Features graded only as "exists": several, the
safety desk above all. What the app won't do said in the app: the plan has the line, the app does
not show it.

**First run** — a new account opens on an empty code sandbox, not a starter: no. Stock content for
every shelf: no, the benches open empty. Every "new" action has a sensible name and place: no.
Empty states say what to do next: partly; "Create a lab experiment artifact to run analysis" says it
in the app's own words, not the user's.

**In and out** — notebook PDF with signatures: not built. Export round-trips: no (FIX-lab-002
unverified). Old saved work still loads: untested.

**Holds up** — autosave under load: untested. Edge list per job with tests: no. Two accounts can't
see or change each other's work: untested, and the signing defect means one account can stamp any
name, so test this first.

**Feels right** — useful at 1280 px: yes, with the chrome from PR 3286 merged. Nothing overlaps at
1440 and 1920: yes at 1440. Fits 390 px: not verified; at 500 px the first screen is three zero
counters. Shortcuts whatever has focus: the single-key view shortcuts on chem need the fix that
materials already got (FIX-materials-003). What the user just made stays on screen: no, the counters
stayed at zero.

**Record** — parity claim cites a role walk: this one. Leftover polish in one follow-up issue: to be
opened after step 11.

## 9. Test data left in Conclaude

- Notebook entry **"TEST walk - PCR of GFP insert"**, project "TEST Lab walk", in Lab > Notebook.
  Signed and witnessed during the walk, which is exactly why it cannot be deleted from the UI. It
  will need removing in the database, or it stays as the record of this defect.
- Inventory item **"TEST Taq polymerase"**, lot TEST-LOT-1, 2 units, expiry 2026-11-01, in
  Lab > Inventory. Deletable from the row.
- QC trend points were plotted, not saved. Chem safety and PubChem lookups and the CRISPR run saved
  nothing. Nothing was published, shared, sent or bought, and no organisation was created.
