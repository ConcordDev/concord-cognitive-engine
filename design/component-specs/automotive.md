# Automotive — Glovebox

- **Archetype:** Vehicle Paperwork & Service Record
- **Component:** `concord-frontend/components/automotive/Glovebox.tsx`
- **Purpose:** Vehicle paperwork and service history in the glovebox; due dates computed from recorded dates.
- **Palette (identity colours, tokens `--cn-automotive-c1…c6`):** `#6E7681`, `#EEF0F3`, `#D4D8DE`, `#F2F4F7`, `#0F6CBD`, `#454C57`
- **Layout:** rooms live once inside the component; desktop fills the
  product area beside slim shell bars, detail beside list where the
  work needs it; 390 px single column, no horizontal scroll, tap
  targets at least 44 px, primary action reachable above any bar.
- **States:** honest empty state with next action; loading skeletons
  sized to content; inline plain-word refusals; partial/unavailable
  sources named, never substituted; success only after server
  confirmation; dirty-form guard; guest state offers join instead of
  a refusing form.
- **Honesty:** values come from records, entered inputs, or labelled
  calculations with units/datum stated; illustrative material is
  labelled; missing data shows as missing; counts reconcile with
  their basis; export/import round-trips without inventing fields.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and fields, live-region outcomes, reduced-motion signature,
  text equivalent for charts/gauges, AA contrast in both modes.
- **Board:** `../concept-boards/automotive.svg` (illustrative).
