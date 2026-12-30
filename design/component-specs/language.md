# Language — Phrasebook

- **Archetype:** Learning Path & Assessment
- **Component:** `concord-frontend/components/linguistics/Phrasebook.tsx`
- **Purpose:** Phrases, lessons and honest assessment along one learning path; progress only from completed work.
- **Palette (identity colours, tokens `--cn-language-c1…c6`):** `#6B5D43`, `#1C1917`, `#FFFDF4`, `#F7F1DF`, `#D9CBA6`, `#BFAE8A`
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
- **Board:** `../concept-boards/language.svg` (illustrative).
