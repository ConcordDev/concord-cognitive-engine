# Lens dossier — Neuro

Filed by B9 on the close of the lens's CB-1451 W2 tickets (2026-11-29), in
the CB-1467 template. Sources: the W2 hand-walk of 2026-11-29 against
concord-os.org (Tester account), the builder09 empty-state retest the same
day, and code read from main 9ff75eadd2 (`server/domains/neuro.js`,
`concord-frontend/components/neuro/`, `server/server.js` sanitization).

## 1. Purpose

An EEG/MEG analysis workbench plus a toy-scale neural-network trainer:
import a recording (CSV text), preprocess and epoch it, read ERP
components, scalp maps, time-frequency and statistics, and run small
network experiments. The lens carries a deprecation banner — it is
scheduled to merge into the sim lens as an engine; it still works today
and everything made here remains the user's.

## 2. Layout map

Route `/lenses/neuro` (NorthStarFrame; header action Export; deprecation
banner under the header). View tabs: EEG/MEG · Bench · Trainer ·
Research.

- **EEG/MEG workbench** (`EegWorkbench`): recording header ("RECORDING —
  none imported" when empty); Import panel — format select (CSV
  channels × samples, EDF-style text), sampling-rate input (Hz), a text
  area for the signal text, "Choose File" upload (FileReader into the
  same text area), Import button; panels Waveform, Scalp Map,
  Preprocess, Epoch, Time-Freq, Source, Statistics; event markers with
  defaults (target 512, standard 768) when none are supplied.
- **Bench**: synthetic/demo signal tools; ERP readout listing component
  labels (N100/P100/N170/P300/N400/P600) with the honesty caveat quoted
  in §4.
- **Trainer**: small network training on imported or synthetic data.
- **Research**: reference/notes surface.
- **Export dialog** (shell): "Export as JSON — Full DTU bundle" /
  "Export as CSV — Tabular data"; empty state states "Nothing to export
  yet. This lens has no saved items or records, so nothing was
  downloaded."

## 3. Data

Server domain `server/domains/neuro.js`: `importSignal` parses CSV text
(a header row names the channels; a time-labelled first column is
lifted out as the timebase — FIX-neuro-008) with no length cap of its
own, and stores the recording per actor; preprocess/epoch/ERP/statistics
actions compute over the stored samples; trainer actions run the toy
network. The import posts the whole CSV as `params.text` through
`/api/lens/run` — which is where the platform sanitizer sits (see §6).
Export bundles the actor's recordings via the shared lens exporter.

## 4. Core actions

- Import a CSV recording and read its waveform — WORKING for small
  files; FAILING at walk time for a full-size one (007, §6); fixed in
  the W2 stack, pass-after proof is the post-deploy re-walk.
- ERP analysis on the synthetic demo — WORKING: each component label
  appears exactly once, with units (baseline RMS in μV, SNR stated) and
  the verbatim caveat "Named from a single epoch — treat these
  component labels as tentative; one noisy epoch cannot reliably
  identify components."
- Keyboard and labels — WORKING: first Tab focus is "Skip to main
  content"; ArrowRight roves the EEG/MEG → Bench tab focus; every
  input/select across all views carries a label (full inventory in the
  walk report). Caveat: the Upload control's hidden file input is not
  exposed in the accessibility tree.
- Export — WORKING with recordings (real JSON/CSV files) and WORKING
  empty (builder09 retest: "Nothing to export yet…", no download).

## 5. Check specs

In `~/workspace/cb1451/w2-results.jsonl`: CS-neuro-fix-neuro-007 (import
a 512-row CSV and count the samples) and
CS-neuro-nt-neuro-export_nothing-029 (empty-state export), in
WALK_CHECKS.md form.

## 6. Known gaps

- **FIX-neuro-007 — fixed in the W2 stack, awaiting deploy + re-walk.**
  The platform sanitizer (`sanitizationMiddleware` in server/server.js)
  truncated every request-body string at 10,000 characters, so a
  512-row CSV (11,729 B) imported as 437 of 512 samples/channel
  (1.707 s of 2.0 s), silently, and the default event markers fell
  outside the truncated data (0 events). The fix grants a
  5,000,000-char allowance scoped to exactly the neuro `importSignal`
  action on `/api/lens/run`, following the ConKay STEP precedent in the
  code's own comment; all other traffic keeps the 10,000 default.
- **FIX-neuro-004 — 390px half unmeasured** at this seat; rides the
  office mobile route. Desktop: all four tabs present; the Import
  floating button covers no form field.
- The deprecation banner's merge-into-sim timeline is a product matter,
  not a defect; nothing in this dossier schedules it.

## 7. Redesign notes

- A silent truncation is the worst failure shape this lens can have:
  the import "succeeds" with fewer samples than the file held. Any
  future import surface should state the parsed shape (channels ×
  samples × duration) against the file's — the walk's own numbers
  (437 vs 512) are the comparison a user should never have to make by
  hand.
- The ERP caveat is the lens at its best — a tentative label that says
  so. More of the computed readouts could carry their confidence the
  same way.
No visual decisions here — look and feel are Ramaj's.
