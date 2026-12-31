# Whiteboard — Glass Wall

- **Archetype:** Facilitated Canvas
- **Component:** `concord-frontend/components/whiteboard/GlassWall.tsx`
- **Purpose:** A facilitated canvas where boards, notes and decisions stay visible to the people in the room.
- **Palette (identity colours, tokens `--cn-whiteboard-c1…c6`):** `#52707A`, `#B9CDD1`, `#17323A`, `#33565F`, `#7FA6B3`, `#8C5A00`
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
- **Board:** `../concept-boards/whiteboard.svg` (illustrative).
