# Defense — The Operations Table (A)
Status: DRAFT — pending Ramaj approval (picked A 2026-12-22 18:05 ET)
Concept: concept-operationstable.webp
Source features: docs/lens-specs/defense.md (no product sheet; 7 tabs Dashboard/Operations/Assets/Personnel/Intelligence/Logistics/Communications, DoD contracts via USAspending, COP map, mission planner, readiness rollup, threat watchlist, personnel roster, logistics, comms log)

## Layout
Sand-table terrain hero filling workspace except slim top bar + icon rail — sculpted sand/olive terrain, river, road grooves, wooden table edge, block/flag markers, selected operation route. Distinct from Public Safety Dispatch Board (pale street CAD, incident pins): warm 3D terrain model, no city streets/alarm wall.
Rooms once: Dashboard · Operations · Assets · Personnel · Intelligence · Logistics · Communications · Contracts.
Left: Operations aggregate 12 = Planning 5 + Active 4 + Complete 3, search to narrow; Personnel aggregate 248 = Available 186 + Assigned 44 + Unavailable 18, by role, no face wall.
Centre: selected operation card, sole signal-orange "Confirm update", caption "A marker moves only when an update is confirmed — nothing moves on a guess."
Right: Readiness "Ready with gaps" with basis (asset status reported by units, 28 of 32 reporting); Assets by type/status; Intelligence watchlist severity in words with source+date per item; Logistics resupply status in words; Communications log.
Bottom: phased timeline Prepare → Move → Sustain → Recover with dependencies; DoD contracts card sourced "USAspending.gov" with updated date, agency + amount per row.
Honesty: "Planning aid — not an official command system" / "Training & planning environment" in top bar. Calm, severity/status in words, no classified markings, no targeting reticles.
Ecosystem: Atlas terrain · Calendar phases · Messages comms · Files briefs.

## Render nits — do not reproduce
- Masthead "The Operations Table" in top bar + footer "Workspace v2.4"; identity label once, slim chrome only.
- Invented J. Mercer/Planner avatar, May 2025 dates, operation/place names, contract amounts and truncated award IDs — contracts only from live USAspending with full source/date, never invented figures.
- Counts: 4 operations listed + "+7 more" = 11, not 12; asset type rows sum to 111, not "142 total" despite "Counts reconcile" caption — every count must actually reconcile from server state.
- Duplicate "Medical Point 3" labels; route marker numbering (1,1,2,3,5,4) garbled/duplicated; legend vs markers must agree.
- "Scale 1:25 000 · Contour 20 m" and readiness bar segments illustrative — basis/units from real data only.
- Orange used for route/phase/readiness beyond sole primary; green status dots/bars — one action colour, status in words.
- Terrain photo-realism large — controls must dominate in build; markers move only on confirmed updates, route is a plan until confirmed.

## v2 — Military operations & readiness (2026-12-22 18:06 ET)
Status: DRAFT — pending Ramaj approval. Concept: concept-military-v2.webp
v1 Operations Table / sand table REJECTED by Ramaj 2026-12-22 18:06 ET: "Needs to make more sense defense think military" — terrain model read as a toy, not how a unit actually runs.
Layout: battalion staff board filling workspace except slim top bar + icon rail — olive drab/charcoal, sand cards, stencil headings, guidon/chevron motifs, sole signal-amber action, status in words. Distinct from Public Safety Dispatch Board (pale street CAD/incident pins): dark olive unit-readiness board, no city map/alarm wall.
Rooms once: Dashboard · Units · Personnel · Equipment · Training · Orders · Logistics · Intelligence · Contracts.
Left: Chain of command Battalion HQ (CO/XO) → Alpha/Bravo/Charlie/HHC (commander + First Sergeant, assigned/authorized); Personnel strength by rank group Officers/Senior NCOs/Junior NCOs/Junior Enlisted assigned vs authorized; By MOS/job aggregate with search + "+ more — search to narrow", no face wall.
Centre hero: Unit readiness "Ready with gaps" with stated basis; pillars Personnel/Equipment/Training % + plain-word status; selected company with platoons (strength/equipment/training each); deployment phase Prepare → Train → Deploy → Sustain → Redeploy, current marked.
Right: Orders OPORD/FRAGO with issued time + Acknowledged/Awaiting ack in words; Equipment readiness by fleet operational/in maintenance/deadline; Logistics supply classes I/III/V/VIII days of supply; Comms log; Intelligence source+date per item; DoD contracts sourced USAspending.gov with updated date.
Bottom: Training calendar next 14 days (range/field exercise/maintenance/medical); next-step sole amber "Confirm update", caption "A unit's status changes only when an update is confirmed — nothing changes on a guess."
Honesty: "Planning aid — not an official command system." No classified markings, targeting, or enemy imagery.
Ecosystem: Calendar · Atlas terrain · Messages · Files.
Counts in render reconcile: personnel rank groups 577/602 = company strengths sum; equipment fleets 214/246; Alpha platoons + Company HQ = 142.

### v2 render nits — do not reproduce
- Large "2ND BATTALION" masthead — slim chrome only, unit name small.
- Invented unit/dates (May 2024, JRTC 24-07), OPORD/FRAGO numbers, contract amounts/dates, MGRS grid, footer "v2.4.1" — all from real records/live USAspending only.
- Guidons wrong: Charlie Company and HHC both show "A"; Alpha commander MAJ in chain vs CPT on company card — insignia/ranks must agree with data.
- 15T/15U Aviation MOS row in an infantry battalion; MOS list from unit's actual authorizations.
- Training calendar dates skip/garble (14,15,16,17,18,23,24,25,27) — real consecutive dates.
- Amber beyond sole primary (phase, bars, tabs, links); green comms dots — one action colour, status in words.
- "Saved to audit log 0800Z" unverified; readiness basis/timestamps only from server state.
Military v2 approved Ramaj 2026-12-22 18:11 ET.
