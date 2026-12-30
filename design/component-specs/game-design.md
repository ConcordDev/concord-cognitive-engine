# Game Design — Prototype Box

- **Archetype:** Greybox Mat & Score-Track Record
- **Component:** `concord-frontend/components/game-design/PrototypeBox.tsx`
- **Purpose:** Greybox prototypes and playtest score tracks; scores only from recorded playtests.
- **Palette (identity colours, tokens `--cn-game-design-c1…c6`):** `#E8E6F0`, `#1B1F27`, `#2E3440`, `#23272F`, `#241B3A`, `#C4B5FD`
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
- **Board:** `../concept-boards/game-design.svg` (illustrative).
