# Voice — Spectrograph

- **Archetype:** Capture Transcript & Consent
- **Component:** `concord-frontend/components/voice/Spectrograph.tsx`
- **Purpose:** Voice capture with transcript and consent state always visible before anything is shared.
- **Palette (identity colours, tokens `--cn-voice-c1…c6`):** `#57523E`, `#7A7358`, `#26241C`, `#D8D2BD`, `#E8E3D5`, `#84CC16`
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
- **Board:** `../concept-boards/voice.svg` (illustrative).
