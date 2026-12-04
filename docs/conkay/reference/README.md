# ConKay sheet-metal reference: FAA aluminum minimum bend radius

**Reference data only.** These tables are aircraft-maintenance practice for aluminum alloys. They are **not** HVAC, duct, or galvanized-steel values, and they are **never** a shop's values. In ConKay's gauge feature (`server/lib/conkay/sheetmetal/gauge.js`), the shop's own entered charts stay the primary and authoritative source; anything loaded from this folder must be labelled as reference (source, table, page) and must not overwrite or masquerade as a shop chart.

15 U.S.C. §206 (the 1893 uncoated sheet-iron gauge) is intentionally **not** included: it does not match galvanized or aluminum sheet.

## Files
- `faa-aluminum-bend-radius.json` — two tables, each with its own `source` block (`doc`, `edition`, `chapter`, `table`, `page`, `url`, `license`), `units`, and `rows`.

## Tables
| id | Source | What it gives | Rows |
|---|---|---|---|
| `faa-ac43.13-1b-table-4-6` | FAA AC 43.13-1B (9/8/98, w/ Change 1), Ch. 4, Table 4-6 "Recommended radii for 90-degree bends in aluminum alloys", p. 4-14 | Inside radius as a **range of multiples of t** (`radiusAsMultipleOfT.min/max`) for 13 alloy/tempers × 6 thicknesses (0.016–0.258 in). `minBendRadiusIn` is derived (multiple × t) and is not printed in the source. | 78 |
| `faa-h-8083-31b-figure-4-124` | FAA-H-8083-31B AMT Handbook – Airframe (2023), Ch. 4 Aircraft Metal Structural Repair, Figure 4-124 "Chart 204 Minimum Bend Radius for Aluminum Alloys", p. 4-61 | Minimum inside bend radius in **inches** for 18 thicknesses (0.012–0.375 in); grouped chart columns expanded to 13 alloy/tempers. | 234 |

## Provenance and checks
- PDFs downloaded from faa.gov on 2026-12-04 (URLs in the JSON). Both are US Government works, public domain. The handbook credits Figure 4-124 to the Raytheon Aircraft Structural Inspection and Repair Manual and says to use the aircraft manufacturer's chart when one exists.
- Values were extracted with `pdftotext` and checked a second time against a different text-extraction mode and a rendered image of each page. `sourceCell` keeps the exact printed cell.
- Normalisations: the sources print the annealed temper as `-0`; it is stored as `O`. AC 43.13-1B prints the 2024-O / 0.182 in cell as `0-1t0-1t` (an apparent duplication typo); it is stored as `0-1t` with a note.
- Footnotes from Table 4-6 (Alclad may use slightly smaller radii; 2024-T3 freshly quenched may use appreciably smaller radii) are carried in each row's `notes`.
- Not captured: the handbook's bend-allowance chart (Figure 4-128) and setback/K-factor charts; only minimum bend radius tables are here. Bend allowance can be computed from the handbook formula BA = (0.01743R + 0.0078T)·N.
