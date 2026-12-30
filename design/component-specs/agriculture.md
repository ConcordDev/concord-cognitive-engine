# Agriculture — Field Rows

- **Archetype:** Aerial Field Schematic & Farm Record (new — a tree,
  watch-log or catalogue layout would distort this work: the hero is a
  schematic drawn from field records, and a pass line exists only
  where a planting or harvest pass is logged)
- **Component:** `concord-frontend/components/agriculture/FieldRows.tsx`
- **Purpose:** A farm record desk: fields, zones, scouting,
  prescriptions, nitrogen, passes, equipment, work orders, grain
  bins, costs, trials, soil grids and imagery links, plus generic
  crop/livestock/water/harvest-lot/certification records on a
  separate stated basis. It records work and quantities; it sells
  nothing and moves no money.
- **Palette (identity colours, tokens `--cn-agriculture-c1…c6`):** `#F4F1E8`, `#2E6B46`, `#5DA244`, `#8A7A5C`, `#E8590C`, `#D9C84A`
  Soil-paper ground, crop greens, dry-earth tan; tractor orange is
  the sole primary action colour; status in words.
- **Rooms (once):** Fields · Crops · Livestock · Equipment · Water ·
  Harvest · Certifications · Map.
- **Layout:** Fields spread — aggregates/needs/groups left, aerial
  schematic centre with crop-row stripes and selected field outlined,
  selected-field rail right (sole orange "Log a pass", weather &
  spray basis, prescription, yield estimate, trial compare); 390 px
  single column, schematic scales, rooms once, no horizontal scroll.
- **Signature:** a dashed pass line appears only when a planting or
  harvest pass is logged — one logged pass, one line.
- **States:** honest empty schematic (no invented farm, fields,
  counts, dates or imagery); signed-out visitors see no per-user
  records; refusals inline in plain words and change nothing;
  deletes arm first; unavailable external sources named plainly.
- **Honesty:** the hero is a labelled schematic from records, not
  satellite imagery or a surveyed boundary; the greenness layer is a
  modelled weather-driver proxy, never satellite NDVI; draft ≠
  approved ≠ applied for prescriptions and no rate is recommended;
  equipment levels are unknown until a recorded update/import, never
  invented defaults or live telemetry; tank-mix compatibility is
  never inferred from component count; pest matches are keyword
  overlap, not a diagnosis, with no chemical treatment surfaced;
  yield/profit figures state their recorded basis and typed inputs;
  domain and generic record bases are never summed; export/import
  validates, dedupes exact records and carries provenance, and
  calendar linkage is never imported. Illustrative board material
  labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and forms, live-region outcomes, AA contrast, colour never
  the only signal.
- **Board:** `../concept-boards/agriculture.svg` (illustrative).
