# Affect — Weather Inside

- **Archetype:** Inner Weather & Coping Record
- **Component:** `concord-frontend/components/mind/WeatherInside.tsx`
- **Purpose:** Inner weather logged without judgement, with coping tools beside the record, never a diagnosis.
- **Palette (identity colours, tokens `--cn-affect-c1…c6`):** `#E9EDEA`, `#1C1F1E`, `#252A28`, `#8FAF9A`, `#33463A`, `#2B1D10`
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
- **Board:** `../concept-boards/affect.svg` (illustrative).
