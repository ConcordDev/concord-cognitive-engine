# Mine — The Long Section

- **Archetype:** Long Section & Drill Record
- **Component:** `concord-frontend/components/mining/LongSection.tsx`
- **Purpose:** A geological long section with drill records; traces drawn from recorded collars and intervals.
- **Palette (identity colours, tokens `--cn-mine-c1…c6`):** `#6B5B43`, `#33291B`, `#8A3B12`, `#3E362A`, `#F7F2E2`, `#FBF8EF`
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
- **Board:** `../concept-boards/mine.svg` (illustrative).
