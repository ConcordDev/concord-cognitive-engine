# ConKay sheet-metal reference tables

**Reference data only.** In ConKay's gauge and duct-takeoff features, the shop's own entered charts stay the primary and authoritative source. Anything loaded from this folder must be labelled as reference (source, table, page or URL) and must not overwrite or masquerade as a shop chart. These files are never a design certification and never a substitute for the code or standard adopted by the authority having jurisdiction.

15 U.S.C. §206 (the 1893 uncoated sheet-iron gauge) is intentionally **not** included: it does not match galvanized or aluminum sheet.

SMACNA HVAC Duct Construction Standards—Metal and Flexible tables are deliberately **excluded** (copyright). Do not add them. Work outside the public tables below (ducts over 20 in, over 1 in w.g., or needing reinforcement) needs a shop's own chart.

## Files
- `faa-aluminum-bend-radius.json` — two tables, each with its own `source` block (`doc`, `edition`, `chapter`, `table`, `page`, `url`, `license`), `units`, and `rows`.
- `galvanized-sheet-gauge.json` — one table of customary Manufacturers' Standard Gauge values for galvanized steel sheet (gauges 8–30): nominal thickness (in and mm) and weight (lb/ft²), with sources, cross-checks, and published supplier tolerances where available.
- `imc-603-4-duct-thickness.json` — IMC 2021 Table 603.4 minimum sheet-metal thickness for ducts in single dwelling units (round and rectangular, ½ and 1 in w.g., galvanized and aluminum), plus a derived mapping from each galvanized minimum to the lightest nominal gauge in `galvanized-sheet-gauge.json`.

## Tables
| id | Source | What it gives | Rows |
|---|---|---|---|
| `faa-ac43.13-1b-table-4-6` | FAA AC 43.13-1B (9/8/98, w/ Change 1), Ch. 4, Table 4-6 "Recommended radii for 90-degree bends in aluminum alloys", p. 4-14 | Inside radius as a **range of multiples of t** (`radiusAsMultipleOfT.min/max`) for 13 alloy/tempers × 6 thicknesses (0.016–0.258 in). `minBendRadiusIn` is derived (multiple × t) and is not printed in the source. | 78 |
| `faa-h-8083-31b-figure-4-124` | FAA-H-8083-31B AMT Handbook – Airframe (2023), Ch. 4 Aircraft Metal Structural Repair, Figure 4-124 "Chart 204 Minimum Bend Radius for Aluminum Alloys", p. 4-61 | Minimum inside bend radius in **inches** for 18 thicknesses (0.012–0.375 in); grouped chart columns expanded to 13 alloy/tempers. | 234 |
| `manufacturers-standard-gauge-galvanized-sheet` | NBS Circular 391 (1931) Table 7 (weights); CSquare Steel Sheet Gauge Chart Version 202509 and Borrmann Metals GALV SHEET (nominal thickness; Borrmann also lists tolerances). Accessed 2026-12-04. | Nominal galvanized thickness (in, mm) and weight (lb/ft²) for gauges 8–30. Weight is a finished-sheet weight gage (US standard gage + 2.5 oz/ft²), regardless of coating class. | 23 |
| `imc-2021-table-603-4` | 2021 International Mechanical Code, §603.4, Table 603.4 "Duct construction minimum sheet metal thickness for single dwelling units". Official ICC page, cross-checked against the ICC chapter page and the UpCodes 2021 IMC copy. Accessed 2026-12-04. | Minimum galvanized and aluminum thickness (inches) for round diameters and rectangular dimensions up to 20 in, at ½ and 1 in w.g. `lightestNominalGalvanizedGauge` is **derived** from the gauge file and is not printed in the code table. | 11 (5 round + 6 rectangular; each with both pressure columns) |

## Provenance and checks

### FAA aluminum minimum bend radius
- PDFs downloaded from faa.gov on 2026-12-04 (URLs in the JSON). Both are US Government works, public domain. The handbook credits Figure 4-124 to the Raytheon Aircraft Structural Inspection and Repair Manual and says to use the aircraft manufacturer's chart when one exists.
- Values were extracted with `pdftotext` and checked a second time against a different text-extraction mode and a rendered image of each page. `sourceCell` keeps the exact printed cell.
- Normalisations: the sources print the annealed temper as `-0`; it is stored as `O`. AC 43.13-1B prints the 2024-O / 0.182 in cell as `0-1t0-1t` (an apparent duplication typo); it is stored as `0-1t` with a note.
- Footnotes from Table 4-6 (Alclad may use slightly smaller radii; 2024-T3 freshly quenched may use appreciably smaller radii) are carried in each row's `notes`.
- Not captured: the handbook's bend-allowance chart (Figure 4-128) and setback/K-factor charts; only minimum bend radius tables are here. Bend allowance can be computed from the handbook formula BA = (0.01743R + 0.0078T)·N.

### Galvanized sheet gauge
- **Weights** come from NBS Circular 391, Table 7, fetched from nvlpubs.nist.gov on 2026-12-04 (US Government work, public domain). The circular states that 2.5 oz/ft² is added to the United States standard gage weight of the same number, and that this is a weight gage for the finished sheet regardless of coating weight. Printed values are 3-decimal lb/ft²; `weightLbPerFt2Exact` stores the unrounded fifth decimal (for example 0.65625). Borrmann prints that fifth decimal and agrees after rounding.
- **Nominal thicknesses** are not in the NBS table. They are taken from the CSquare Steel Sheet Gauge Chart (https://www.csqsteel.com/toolbox/Sheet_Gauge_chart.pdf, Version 202509, accessed 2026-12-04) and cross-checked against Borrmann Metals (https://www.borrmannmetals.com/wp-content/uploads/2015/05/Sheet-and-Plate.pdf, accessed 2026-12-04) for the 13 gauges Borrmann lists. CSquare and Borrmann agree to 4 decimal inches. The same thicknesses equal `weightLbPerFt2Exact / 41.82` lb/ft²/in, rounded to 4 decimals.
- Continental Steel & Tube (2016) agrees on weight but rounds thickness to 3 decimals (0.016 in vs 0.0157 in at 30 ga, and similarly on other listed gauges). The 4-decimal CSquare/Borrmann value is stored. Web charts with typo'd or density-computed weights (MEP Academy, BendTab) were not used.
- Odd gauges 8, 9, 15, 17, 19, 21, 23, 25, 27, and 29 have thickness from CSquare only (Borrmann does not list them); their weights are in NBS Table 7 and CSquare and agree. No gauge in the 8–30 range was left unsourced. Gauge 7 has no galvanized values on CSquare and is below the start of Table 7, so it is omitted. Gauges 31–34 appear in Table 7 by weight only and are outside this file's scope.
- **Nominal thickness is not a code minimum.** Rolling tolerance can put a sheet under the nominal (Borrmann's 30 ga range is 0.0187–0.0127 in, which can fall below the 0.013 in IMC minimum). Compare code minimums to actual or ordered-to-thickness material, not to gauge number alone.

### IMC 2021 Table 603.4
- Transcribed from the official ICC page (https://codes.iccsafe.org/s/IMC2021P1/chapter-6-duct-systems/IMC2021P1-Ch06-Sec603.4) on 2026-12-04, and checked against the ICC Chapter 6 page and the UpCodes 2021 IMC copy. Thicknesses and size labels match, including the published label `12 to14` (no space), which is stored as the `sourceCell`.
- Scope is narrow on purpose: single dwelling units, round and rectangular ducts up to 20 in, ½ and 1 in w.g. only, galvanized and aluminum thickness only, no reinforcement data. Footnote a sends anything larger or at higher pressure to SMACNA, which is not included. Do not extrapolate.
- The ICC holds copyright in the IMC. The table is cited and transcribed for reference; it is not a substitute for the adopted code. Confirm the edition the authority having jurisdiction has adopted.
- Each galvanized minimum is mapped to the lightest nominal gauge in `galvanized-sheet-gauge.json` that meets it, marked `mappingDerived: true`. Those mappings are **not** in the code table. On nominal thickness they are: 0.013 in → 30 ga (0.0157 in), 0.016 in → 29 ga (0.0172 in; 30 ga is 0.0157 in and does not meet it), 0.019 in → 27 ga (0.0202 in; 28 ga is 0.0187 in), 0.024 in → 25 ga (0.0247 in; 26 ga is 0.0217 in). Because of the tolerance note above, a shop may still need the next heavier gauge or ordered-to-thickness stock to stay above the minimum after rolling tolerance.

## How the server uses the duct tables

`server/lib/conkay/sheetmetal/duct-reference.js` reads `galvanized-sheet-gauge.json` and `imc-603-4-duct-thickness.json` from `server/lib/conkay/sheetmetal/reference/` (byte-identical copies of the files here; a test keeps them in step) and builds one reference chart per material: `imc-2021-table-603-4:galvanized` and `imc-2021-table-603-4:aluminum`. No values are written in code.

- A user with no shop chart may pick one for a duct takeoff (`referenceChart`). Every result, cut list, drawing and job sheet built from it says `reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication`. A shop's own saved chart of the same material, with duct construction rows, always wins.
- A duct is matched by its diameter (round) or longest side (rectangular) to the printed size band that contains it, at exactly a printed pressure (½ or 1 in w.g.). `< 12` excludes 12. Nothing is extrapolated or interpolated: a size over 20 in, a size between two printed bands (for example 14.5 in round, between `12 to14` and `15 to 17`), any other pressure, or a job needing reinforcement returns `needs_input` asking for the shop's chart.
- Galvanized pieces use the file's derived lightest nominal gauge, which the loader re-checks against the gauge file (it must exist, meet the printed minimum, and be the lightest gauge that does) and refuses the file if it does not. The job sheet shows each piece's printed minimum next to the gauge's nominal thickness, and the to-confirm list asks to confirm the actual or ordered-to thickness meets it.
- Aluminum pieces use exactly the printed minimum thickness; there is no aluminum gauge or weight in these files, so the weight is reported as unavailable.
- A duct table is only loaded when `duct-reference.js` defines its short label (`REFERENCE_LABELS`).
