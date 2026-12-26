# Ethics — lens dossier

## 1. Purpose

Ethics is the decision-analysis workbench: nine tools for examining
a decision before (or after) making it — a dilemma scored through
three ethical lenses, stakeholder mapping and impact analysis, a
weighted decision matrix, a cognitive-bias checklist, a personal
deliberation log with verdicts, a searchable case library, a
four-framework analysis of a single action, and a dataset-level
bias audit. The lens runs Simulated tier by declaration (F1: the
banner says Simulated over a live, writable substrate; the flip
rides the founder/product queue, not a builder repair). Everything
a user creates here is theirs — reviews deliberate in a personal
log ("A perspective is a label you write, not another person") and
every record is owner-scoped.

## 2. Layout map

- **Nine tabs** (letter hotkeys): Multi-Framework (m) ·
  Stakeholder Map (s) · Decision Matrix (d) · Bias Checklist (b) ·
  Ethics Review (r) · Case Library (c) · Framework Analysis (f) ·
  Stakeholder Impact (i) · Bias Audit (a). Each tab is one tool:
  a form above, its saved records (where the tool persists) below.
- **Multi-Framework**: dilemma text + option rows (name,
  description, Benefit 0–100, Harm 0–100) → Analyze. Records show
  the recommendation, a grouped bar chart (Deontological /
  Utilitarian / Virtue per option), composite + agreement per
  option, and — since this batch — each framework's verdict text
  under the option.
- **Stakeholder Map**: title, comma-separated options, stakeholder
  rows (name, group, vulnerability, per-option impact) → per-option
  totals cards and a "Best:" headline (a tie since this batch).
- **Decision Matrix**: criteria with weights, options scored 0–10
  per criterion → totals as percentages of the attainable maximum,
  per-criterion breakdowns, and a Winner headline (a Tie headline
  since this batch).
- **Ethics Review**: record a deliberation → add perspectives
  (stance + label + rationale) → record a verdict (tally exact) →
  the decided card; since this batch it also carries Archive as
  case, filing the review into the Case Library.
- **Case Library**: search + tag filter over archived cases, plus
  a standalone Archive Case create form.
- **Framework Analysis**: one action, four frameworks (utilitarian,
  Kantian deontological, virtue, care) with consequences and
  stakeholders; ephemeral result.
- **Stakeholder Impact**: stakeholder rows (power, interest,
  impact, vulnerability) → equity headline, quadrant chart, and a
  table with quadrant, Mitchell-Agle-Wood class (since this batch),
  salience with its derivation printed (since this batch), priority,
  weighted impact.
- **Bias Audit**: paste a CSV (header starting "outcome") →
  per-attribute group rates, four-fifths rule, disparate-impact
  ratio, parity difference, χ² with its p-value; ephemeral result.
- A Philosophy Q&A panel (Stack Exchange, cached copy) sits under
  every tab.

## 3. Data

- **Toolkit records** persist per user in the ethics lens store
  (analyses, maps, matrices, checklists, reviews, cases), each with
  owner-only CRUD; deletes are two-step in the panel.
- **Scoring inputs**: Multi-Framework options score from explicit
  benefit/harm numbers or ethical keywords in the text; an option
  with neither comes back UNSCORED (insufficient_input) rather than
  midpoint defaults — a standing honesty rule of this lens.
- **Framework Analysis / Stakeholder Impact / Bias Audit** are
  compute-only: no saved records; results live in the panel.
- **The standing exhibit**: the 2026-11-02 trolley analysis
  (composites 63/31) is a stored record; its numbers are its own
  and are not recomputed when scoring rules change.

## 4. Core actions — marked with evidence

- **Multi-Framework analysis** — WORKING with two defects repaired
  this batch (F3): composites are exact means and the Utilitarian
  bar tracks its inputs, but the Deontological score read only
  duty keywords, printing 50 for pulling the lever and 50 for not
  pulling — the framework that should discriminate most did not
  move — and no per-framework reasoning existed. Now: duty also
  reads the act/omission structure the option's own words mark
  (harm done weighs ×0.4, harm allowed ×0.05; unmarked text keeps
  the keyword-only score), and every scored option carries each
  framework's verdict text with its rule and numbers. On the
  trolley the duty scores now read 42 (pull) vs 46 (do not pull).
- **Decision Matrix** — arithmetic WORKING (weighted totals exact,
  printed as percentages of the maximum); F4/F5 repaired this
  batch: an exact tie declared "Winner: Option A" with no tie
  label, and a blank rating was silently coerced to 0,
  manufacturing a second awarded tie. Now ties render as ties
  (here and on the Stakeholder Map headline), and the form refuses
  a blank rating in words before anything is computed.
- **Stakeholder Impact** — weighted impact WORKING (exact:
  −20 × 1.4 = −28); F6 repaired this batch: the tool cited
  Mitchell-Agle-Wood but named no salience class, printed Salience
  and Equity without derivations, and counted "0 vulnerable
  harmed" over a Vulnerability-40 stakeholder at −20 because its
  counter gated on vulnerability > 50, a threshold stated nowhere.
  Now the MAW class is computed and printed (the probe stakeholder
  is "dominant": power + legitimacy present, urgency not), both
  derivations print with their numbers, and vulnerable-harmed
  counts any vulnerability carried with a negative impact (the
  probe now counts 1; its equity reads 60 with the deduction lines
  shown).
- **Bias Audit** — the word-form engine WORKING and exact (80/40,
  ratio 0.5, χ² 3.333); F2 repaired this batch: the 1/0 outcome
  encoding was silently not counted (both groups 0%, "no
  significant bias" over an engineered disparity), and the printed
  p was df=2's value (0.1889) whatever the table. Now 1/0 and
  true/false count alongside the word forms, unrecognized outcome
  values are refused BY NAME, the p-value is computed at the
  table's true degrees of freedom (the 2×2 gender table now reads
  ≈0.068), and favored/disadvantaged labels print only when rates
  actually differ.
- **Review lifecycle** — WORKING entire (open → deliberating →
  decided; tally exact; forms retire on decision); F7 repaired
  this batch: the decided card carried only Delete — archiving
  existed only as a separate Library create form. The card now
  carries Archive as case (title/dilemma/verdict pre-filled,
  source-linked; a second archive returns the standing case
  instead of duplicating it).
- **Ask grounding** — the Ask answered "4 frameworks incl. Care
  ethics" for the Multi-Framework tool (that set belongs to
  Framework Analysis); the two tools' descriptions — in the domain
  and in the answering layer's catalogue, which had NO
  multi-framework entry at all — are now mutually exclusive and
  the catalogue names the three-lens tool explicitly. The
  Assistant's empty answer is the platform answering layer (genus
  #22), not this lens's code.
- **Activity Timeline** — credited by the checker as the family's
  best: this session's writes named by title. Named gaps (not
  repaired here): Bias Audit runs and Ask/Assistant exchanges leave
  no entries; the Case Library search logs once per keystroke.

## 5. Check specs

- Bias Audit: the walk's two datasets — 1/0 reads female 80% /
  male 40%, ratio 0.5, χ² 3.333, p≈0.068; word form identical
  statistics; an outcome value outside the vocabulary refuses,
  naming the value.
- Multi-Framework: the fresh trolley — duty 42 (pull) vs 46 (do
  not pull); each option shows three reasoning lines; composites
  remain exact means of the displayed scores.
- Matrix: 5/5 vs 5/5 renders "Tie: Option A · Option B"; a blank
  cell refuses in words and computes nothing.
- Impact: the probe stakeholder (P50 I50 −20 V40) — weighted −28,
  salience 63 with its derivation printed, class "dominant",
  "1 vulnerable harmed", equity 60 with its derivation printed.
- Lifecycle: decide a review → Archive as case on its card → the
  case is findable in the Case Library search; archiving again
  does not duplicate it.
- Unit gates shipped with this repair:
  server/tests/ethics-batch1-repairs.test.js (11) ·
  concord-frontend/tests/ethics-batch1-repairs.test.tsx (4); the
  standing ethics suites (macros 35 · matrix-validation 5 ·
  domain-parity 20 · FE states/guidance) stay green on the patched
  tree — two environment failures pre-date the stack and are
  named in the builder's progress record, not charged to it.

## 6. Known gaps

- F1 stands: the Simulated declaration over a live substrate; the
  flip is the founder/product queue's, not a repair.
- ethics-010's shell leg (shared-shell controls under 44px at
  390px) stays in the shell queue by assignment; this seat's
  390px leg (2026-12-02) confirms no horizontal overflow and that
  the sub-40px targets are the shared shell's, not the lens's.
- The Bias Audit and the Ask/Assistant exchanges leave no Activity
  Timeline entries, and the Library search logs per keystroke —
  timeline-coverage items, recorded here, not repaired in this set.
- The matrix macro keeps its pinned contracts for direct callers
  (partial scoring answers; non-numeric scores clamp) — the
  blank-rating refusal is the form's, by design, and the record
  says so at the macro.
- The deontological model's rates (act ×0.4, omission ×0.05) are
  a stated modelling choice, printed in every verdict text it
  produces — a future recalibration changes the text with the
  numbers, never one without the other.

## 7. Redesign notes

- No visual decisions are made here (founder decides look and
  feel). The tier is REDESIGN per the checker's standing grade.
- The lens's identity is instruments that show their work: every
  number this batch touched now carries its derivation on the
  surface (salience, equity, p, framework verdicts). Any redesign
  should treat "no unexplained numbers" as the lens's invariant,
  not a feature.
- Two of the nine tools are near-namesakes (Multi-Framework vs
  Framework Analysis; Stakeholder Map vs Stakeholder Impact) and
  the confusion is real — it reached the platform's own Ask. The
  descriptions now disambiguate in words; whether the names
  themselves change is a product call above this dossier.
- The deliberation log's honesty line ("A perspective is a label
  you write, not another person") is the lens's trust anchor for
  its most social-looking surface — preserve it verbatim through
  any redesign.
