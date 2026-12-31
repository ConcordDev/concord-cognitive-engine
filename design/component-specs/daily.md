# Daily — Five-Year Diary

- **Archetype:** Private Page & Return
- **Component:** `concord-frontend/components/daily/FiveYearDiary.tsx`
- **Purpose:** A private diary page that returns the same date across years; writing stays private unless the author chooses to share.
- **Palette (identity colours, tokens `--cn-daily-c1…c6`):** `#D8CDB4`, `#7A6F5C`, `#3D3428`, `#FBF7EA`, `#A2937A`, `#49688F`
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
- **Board:** `../concept-boards/daily.svg` (illustrative).
