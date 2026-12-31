# Agents — The Loom

- **Archetype:** Warp-Thread Approval Loom & Bobbin Record
- **Component:** `concord-frontend/components/agents/Loom.tsx`
- **Purpose:** Agent work woven thread by thread; approvals are explicit and every run leaves a record.
- **Palette (identity colours, tokens `--cn-agents-c1…c6`):** `#3A3428`, `#2B2620`, `#FBF7EC`, `#6B4A2F`, `#EFE7D3`, `#F4EFE3`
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
- **Board:** `../concept-boards/agents.svg` (illustrative).
