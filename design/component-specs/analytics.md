# Analytics — The Green-Bar

- **Archetype:** Fanfold Printout & Reproducibility Record
- **Component:** `concord-frontend/components/analytics/GreenBar.tsx`
- **Purpose:** Run named statistical procedures on your own tables and
  print a sheet — n, excluded rows, method, seed, input hash — that a
  re-run either reproduces exactly or diffs field by field.
- **Palette (identity colours, tokens `--cn-analytics-c1…c6`):** `#2E3A1E`, `#EEF3E0`, `#E2EBCB`, `#B9C9A3`, `#5C7A1F`, `#FBFCF6`
  Pale green fanfold bars and dot-matrix graphite; olive is the sole
  action colour.
- **Rooms (once):** Tables · Procedures · Results · Reports · Reproduce.
- **Layout:** fanfold sheet centre stage with tractor-feed edges;
  table inventory beside property detail; 390 px single column, sheet
  mono legible, run action reachable, no horizontal scroll.
- **Signature:** the REPRODUCED overstrike appears only after a re-run
  with the same table, procedure and seed returns identical numbers;
  changed data prints the diff and preserves the original sheet.
- **States:** honest empty ("Import a CSV or track an event");
  signed-out visitors see no tables, runs, or platform counts;
  refusals inline in plain words; alerts evaluate in-room, nothing
  pushed; local folder not-bound stated plainly.
- **Honesty:** no fabricated metrics — every number is computed from
  the actor's own rows; excluded missing/non-numeric/other-group rows
  are counted, never zero-filled; assumptions stated not checked, p
  is model evidence not cause; strict inputs (seed, counts,
  thresholds) are never coerced; percentages from a zero base are
  undefined, not invented; export carries aggregates, parameters,
  seed and hash only — raw rows, raw property values and distinct ids never travel;
  platform counts labelled platform-wide, never as your tables;
  illustrative board material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled rooms
  and procedure radiogroup, live-region outcomes, text equivalent for
  the histogram, AA contrast, colour never the only signal.
- **Board:** `../concept-boards/analytics.svg` (illustrative).
