# Inheritance — Estate Box

- **Archetype:** Records & Readiness
- **Component:** `concord-frontend/components/inheritance/EstateBox.tsx`
- **Purpose:** Keep estate records, wishes and readiness in one ordered box; show what is recorded, what is missing, and who it is for.
- **Palette (identity colours, tokens `--cn-inheritance-c1…c6`):** `#5B4A2F`, `#1D2F4A`, `#2F6F6A`, `#D8C9A8`, `#B08D3E`, `#265C58`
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
- **Board:** `../concept-boards/inheritance.svg` (illustrative).
