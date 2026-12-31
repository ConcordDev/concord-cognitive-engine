# Creator — Studio

- **Archetype:** Studio Audience & Sales Record
- **Component:** `concord-frontend/components/creator/CreatorStudio.tsx`
- **Purpose:** A creator's studio record: works, audience and sales shown from real records only.
- **Palette (identity colours, tokens `--cn-creator-c1…c6`):** `#8A7A5C`, `#5C5138`, `#F0E8D8`, `#26221A`, `#B45309`, `#E7E0D2`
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
- **Board:** `../concept-boards/creator.svg` (illustrative).
