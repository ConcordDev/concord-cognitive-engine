# Lab — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** a working bench for science: a signed lab notebook, protocols and samples, and the calculators and simulators for chemistry, biology, physics, materials, maths and quantum, each result showing where it came from.

## 0. Intake

Lenses merged in: `lab` (home), `physics`, `chem`, `quantum`, `materials`, `math`, `bio`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| lab | 35 | Keep. Signed electronic notebook (immutable after signing, witness), protocols, inventory, plates, runs, constructs, labels, calibration curves, Westgard QC, lab roles (PI, tech, guest) |
| physics | 24 | Keep the solvers, scene simulator and CODATA constants as the Physics bench. Curriculum modules go to education (The Reading Room) |
| chem | 19 | Keep SMILES drawing, PubChem lookup and 3D conformers, solution chemistry, spectroscopy tables as the Chemistry bench. **Redo safety** (below) |
| quantum | 18 | Keep the statevector simulator, gates, noise, QASM in/out and the surface-code decoder as the Quantum bench |
| materials | 25 | Keep Materials Project search (needs `MATERIALS_PROJECT_API_KEY`), shortlist, Ashby plot, ranking, degradation as the Materials bench |
| math | 12 | Keep the CAS, step-by-step solve, plotting, stats, matrices as the Maths bench |
| bio | 30 | Keep the sequence tools (align, FASTA, restriction map, ORF, plasmid map, primers, cloning, CRISPR) as the Biology bench. `bio.analyze` returns nothing useful: fix or drop |

Duplicates to settle: four notebooks (lab, chem, bio, physics) into lab's signed notebook; two periodic tables; three unit converters (math, physics, engineering); four arXiv feeds into one; stats overlaps analytics (Lab calls analytics instead of copying).

**Honesty and safety fixes (Must before ship):**
- `chem.generate-safety` is nine regex rules and prints confident GHS pictograms when it matches. Replace with PubChem's GHS data shown with its source, plus "Check the supplier's SDS and your lab's chemical hygiene plan". `check-interactions` (4–5 regex pairs) gets the same treatment or is dropped.
- CRISPR off-target counts only look inside the pasted sequence. Say "off-targets within this sequence only, not the genome".
- `bio.review-protocol` is keyword matching ("control", "glove"). Call it a checklist, not a review.
- The lab page's analysis buttons act only on the first experiment, and the "Experiment Sandbox" runs nothing. Fix or remove.
- Physics curriculum and chem spectroscopy tables have no citations. Add them.
- Reuse the good patterns already there: `notComputed()` refusals and `HONEST_BOUNDARY` in materials, the "teaching models, not measurements" header in bio-systems-sim.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Lab tech or grad student | Benchling, LabArchives | Record an experiment properly | Bench work today | A record that stands up in a lab meeting or audit | Notebook entry signed and witnessed; edits after signing refused |
| Lab tech | Westgard rules | Run QC on an assay | Control results | Run accepted or rejected for the right reason | Levey-Jennings chart, Westgard rule that fired is named |
| Molecular biologist | SnapGene, Benchling | Design a cloning experiment | A gene and a vector | Primers ordered, plasmid built | Plasmid map, primers with Tm, simulated digest bands |
| Chemistry student | ChemDraw, PubChem | Draw a molecule and look it up | A name or SMILES | Correct structure in a report | 2D drawing, PubChem record linked, 3D conformer |
| Physics or engineering student | PhET, Desmos | Model a system | A homework problem | Answer they understand | Solver shows steps and units; simulation matches |
| Maths student | Wolfram Alpha | Solve and see the steps | An equation | Worked solution | Step-by-step solve; plot |
| Quantum learner | IBM Quantum Composer | Build and run a circuit | An algorithm idea | Circuit runs on real hardware elsewhere | QASM export loads in Qiskit |
| Engineer | Granta, Materials Project | Choose a material | Strength and weight needs | A material picked for the part | Shortlist and Ashby plot with sources |

Real devices: laptop at the bench (often gloved, so big targets); tablet in a fume-hood area.

Won't do: make lab safety decisions ("Not for safety decisions. Check the SDS and your lab's safety officer" on every hazard result); predict genome-wide CRISPR off-targets; claim measurements from teaching models.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Record · write | One signed notebook | Must | entries, attachments, templates, sign, witness, lock | 3 templates | lab `notebook-*` (chem, bio, physics notebooks fold in) | edit after signing refused in words |
| Record · protocol | Protocols with versions | Must | steps, reagents, version | none | `protocol-*` | running a protocol logs its version |
| Record · stock | Inventory and samples | Must | location, lot, expiry, plates | none | lab inventory, plates | expired reagent flagged |
| QC · run | Calibration and Westgard QC | Must | linear, quadratic, 4PL; rules; L-J chart | none | `calibrationCurve`, `qcAnalysis` | known data reproduces a textbook fit |
| Chem · draw | SMILES and drawing, PubChem lookup | Must | draw, name, 3D | PubChem | chem structure actions | aspirin resolves correctly |
| Chem · hazard | GHS hazards from PubChem with source | Must | pictograms, H and P statements, source link | PubChem GHS | **replace** `generate-safety` | every hazard row shows its source |
| Bio · design | Sequence tools | Must | align, map, primers, digest, CRISPR | none | bio sequence actions | primer Tm matches a reference tool within 1 °C |
| Physics · solve | Solvers and scene simulator | Must | units, steps | CODATA constants | physics solvers, `simulateScene` | projectile matches the closed form |
| Maths · solve | CAS with steps and plots | Must | solve, differentiate, integrate, plot | none | math actions | steps shown for a quadratic |
| Quantum · run | Circuit simulator | Must | gates, noise, QASM in/out | none | quantum actions | Bell state gives 50/50 |
| Materials · choose | Search, shortlist, Ashby | Must | properties, ranking, sources | Materials Project (key) | materials actions | no key → says how to add one |
| Read · feed | One arXiv feed by field | Expected | fields picked | arXiv | `live_arxiv` | one feed, not four |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and batches 1–2: not Chambers' black and pink, not The Darkroom, not The Job Box's yellow, not The Reading Room.

**A. The Bench (recommended).** A clean lab bench: lab-coat white, brushed stainless, borosilicate glass with a faint green edge, one flame orange from a Bunsen burner.
- **Signature: the witness seal.** A notebook page is plain until the server signs it; then a round seal stamps the corner with who signed, who witnessed and when, and the page locks. Every computed result also carries a small tag: "computed here", "from PubChem", "from Materials Project" or "teaching model".
- **Palette family:** white, stainless grey, glass green-grey, flame orange as the only action colour.
- **Type:** Inter Display for headings, Inter for controls, IBM Plex Mono for numbers, sequences and SMILES.
- **Benches:** Chemistry, Biology, Physics, Materials, Maths and Quantum are drawers under the bench, each with its own icon.

**B. The Blackboard.** Chalk on slate for the maths and physics benches. Signature: a worked solution chalks itself line by line as the server returns each step. Strong for teaching, weak for a signed notebook.

**C. The Specimen Cabinet.** Wooden drawers of labelled specimens. Signature: a sample's label gets its accession number when the server registers it. Wood tones sit near The Reading Room.

## 4. First ten minutes and defaults

First open: "What's your science?" with seven tiles (Lab notebook, Chemistry, Biology, Physics, Materials, Maths, Quantum). The pick opens that bench and puts it first in the rail. A notebook is always one tap away.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New notebook entry | date + title typed | from a template | Notebook | the entry |
| New molecule | from a name or SMILES | structure | Chemistry | the structure |
| New circuit | "Untitled circuit", 2 qubits | circuit | Quantum | the circuit |

Empty states: Notebook empty says "Start today's entry. You can sign it when the work is done." Materials without a key says "Add a free Materials Project key to search real materials."

Selection rules: a running simulation keeps running when switching benches; a signed entry never reopens.

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Notebook out as PDF with signatures | prints with seals and dates |
| Sequences in/out as FASTA and GenBank | SnapGene opens the export |
| Molecules in/out as SMILES and MOL | PubChem accepts the SMILES |
| Circuits in/out as OpenQASM 2/3 | loads in Qiskit |
| QC data in from CSV | chart matches |

| Job | Edge case | Test or reason |
|---|---|---|
| Sign | witness is the same person as the author | refused |
| Chem | compound not in PubChem | says so, no guessed hazards |
| Bio | sequence with ambiguous bases (N) | handled and stated |
| Quantum | more qubits than the simulator holds | refused with the limit |

## Build plan

1. Owner picks the identity.
2. Safety and honesty fixes above, first.
3. One signed notebook; fold the other three in.
4. Benches as drawers; one periodic table, one unit converter, one arXiv feed.
5. Redirect the six absorbed routes; no domain deleted.
6. Builder walk, then role walks as a molecular biologist and as a chemistry student.

Reuse: `ELNWorkbench`, `ChemStructureLab`, the quantum simulator and decoder, the CAS, bio's sequence stack, materials' honest-refusal helpers.

## Folded lenses

### neuro (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Import EEG or MEG recordings and keep a library (`importSignal`, `listRecordings`, `renameRecording`, `deleteRecording`) | Neuroscience bench (a new drawer under the bench), Recordings |
| Raw waveform over a time window and a scalp map (`waveformWindow`, `topographicMap`) | Neuroscience bench, Viewer |
| Filter, reject artifacts and cut epochs around events (`preprocess`, `epochData`) | Neuroscience bench, Pipeline |
| ERP, time-frequency, source localization and group statistics (`erpAnalysis`, `timeFrequency`, `sourceLocalization`, `statisticalTest`) | Neuroscience bench, Analyses; each result can be attached to a notebook entry |
| Band power, connectivity and ERP on a disclosed synthetic signal (`frequencyAnalysis`, `connectivityAnalysis`, `erpAnalysis`) | Neuroscience bench, a "Teaching signal" switch, results tagged "teaching model" |
| Neuroscience papers (arXiv q-bio.NC feed) | Lab's one arXiv feed, field Neuroscience |

Dropped: `train` (a logistic-regression trainer on a built-in toy dataset; Analytics' Model room does this on real tables); the PubMed and Wikipedia panels (Research owns those searches, so Lab links out); the shared realtime panel chrome.

### science (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Notebook entries (`notebook-add`, `notebook-update`, `notebook-list`, `notebook-delete`) | Notebook (a fifth notebook folded into lab's one signed notebook) |
| Step-by-step protocol runs with a log (`protorun-start`, `protorun-step`, `protorun-complete`, `protorun-list`, `protorun-delete`) | Protocols, Runs (each run logs the protocol version) |
| Protocol check (`validateProtocol`) | Protocols, Checklist (named a checklist: it checks for named steps, safety checks and overdue calibration, it does not judge the science) |
| Reagent stock and use (`reagent-save`, `reagent-consume`, `reagent-list`, `reagent-delete`) | Inventory, Reagents |
| Samples with a custody trail and an audit (`sampleAudit`, `chainOfCustody`, the Samples list) | Inventory, Samples |
| Equipment list and calibration check (`calibrationCheck`, the Equipment list) | QC, Equipment |
| Data tables with a quality report (`dataset-save`, `dataset-list`, `dataset-get`, `dataset-update`, `dataset-delete`, `dataQualityReport`) | Notebook, Data attached to an entry (stored in Analytics' one table store) |
| Statistics and charts (`stats-descriptive`, `stats-ttest`, `stats-anova`, `stats-regression`, `stats-correlation`, `stats-nonparametric`, `stats-ci`, `chart-render`) | Notebook, Analyse panel that calls Analytics' Test room; the Mann-Whitney test and the confidence-interval tool join Analytics' battery, which lacks them today |
| Field observations with map points, export and clustering (`dataExport`, `spatialCluster`) | Notebook, Field log panel |
| Notes on a lab photo (`vision`) | Notebook, on an attached image |
| Publication export of methods and data (`publication-export`) | Notebook, Export |
| arXiv tab | Lab's one arXiv feed, by field |

Dropped: the Dashboard and Workbench views as separate screens (they repeat the panels above; their counts move to the Lab home); the mint, DM, publish and agent buttons in the action panel (shared platform chrome, not lab work).

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
