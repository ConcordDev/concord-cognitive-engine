# Telecom — Coverage Hills (A)
Status: DRAFT concept, pending Ramaj approval (picked 2026-12-22 18:19 ET)
Concept: concept-coveragehills.webp

## Identity
Terrain coverage map hero: rolling hills, river valley, towns, towers on
hilltops with signal footprints draped over terrain. Bright daylight
sage/grass/stone, deep sky blue sole action. Distinct from Observe
Signal Bench (dark oscilloscope panels, phosphor waveforms).

## Layout
- Content fills workspace except slim top bar + icon rail; no masthead.
- Rooms once: Coverage · Towers · Capacity · Signal · Spectrum ·
  Topology · Outages.
- Left: Towers aggregate 48 = 38 Active + 6 Planned + 4 Fault, status
  in words, search-to-narrow, "+42 more towers — search to narrow";
  selected tower card (technology, height, bands, sectors).
- Centre: coverage rings, interference overlap zone labelled, legend
  Strong/Good/Weak, Predicted (hatched) vs Measured (solid).
- Signature caption: "A coverage ring appears only from a saved tower
  and model — predicted coverage is labelled predicted, measured is
  labelled measured."
- Right: Capacity (bandwidth by band summing to total, utilisation,
  per-user throughput, headroom, upgrade recommendation in words),
  Signal quality (SNR/latency/jitter/MOS, voice quality in words),
  Spectrum allocation, Topology towers→backhaul→core, Outages & SLA.
- Next-step bar, sole blue "Run coverage model"; honesty line
  "Predicted coverage is a model, not a guarantee — validate with
  drive-test measurements."
- Ecosystem: Atlas places · Observe outages · Files measurements ·
  Accounting cost per line.

## Render nits (do not reproduce)
- Invented North Valley/Millbrook/tower names, AR avatar, "Model:
  Hillside v2.4", "Saved 12 min ago", SLA 99.2%, ETAs, all figures.
- Selected tower ring is blue while legend signal scale is green —
  selection must not read as a signal level.
- Most rings render solid while caption/legend say predicted is
  hatched; predicted vs measured must agree per ring, with model/
  measurement source and date.
- Signal quality "Measured · last drive test" has no date/source.
- Open faults 4 vs "2 in North Valley" ambiguous; fault tower's
  orange footprint reads as coverage, not fault state.
- Green/amber status dots and blue links dilute sole action colour;
  status in words.
- Painterly terrain is large — real map tiles/data and controls must
  dominate in build; no fake live state.
Coverage Hills approved Ramaj 2026-12-22 18:20 ET. Last clear shelf app.
