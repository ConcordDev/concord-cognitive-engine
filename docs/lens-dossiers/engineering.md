# Engineering dossier

**Update 2026-12-22:** the bolt (AISC J3), column (AISC E3) and wall (bending, shear, ASCE 7 wind) calcs and the transformer ladder are corrected and pinned to the published values. The findings below about them describe the 2026 walkthrough, not the current code.

**Readiness tier: Not ready.** The beam solver, tolerance stack, BOM roll-up, DC circuit and flow solvers give right answers, but three structural calcs give unsafe answers with no warning (bolt shear about 1.8 times too high, column capacity about 10 times too high, concrete wall about 20 times too safe), the 3D view crashes the whole lens on any browser without WebGL (Engineering after every Run FEA, Robotics as soon as a URDF is pasted), and the thermal and wind checks fail with "lens failed".
**To reach Developing:** correct or withdraw the bolt, column, wall and transformer calcs; a limits line on every result ("Not checked or sealed by a licensed engineer"); a 2D fallback so no browser crashes the lens; thermal and wind checks that run; units on every number. Then a second walk.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Browser clock was UTC. Plan tested against: `docs/lens-specs/engineering-product-sheet.md` on PR 3288 (Engineering + Robotics, 2 to 1). The 74-app shelf sort (`docs/STANDALONE_APPS_SORT.md`) also folds Telecommunications into Engineering, so it was walked here too. The site chrome that covers buttons (footer, install banner, music bar over the floating Run FEA button) is fixed in unmerged PR 3286; it shows in this walk but isn't counted below.

People walked:
1. **Mechanical engineer sizing a part:** a 48 in steel cantilever with 1,000 lb at the tip; check deflection, stress and factor of safety; size the bolts and a column for the bracket; stack the tolerances on a shaft and bearing; roll up the BOM.
2. **Civil engineer reviewing a structure:** a 96 in simply supported beam with a 1,000 lb midspan load; check reactions and moment; check a concrete wall for wind; size a transformer and conduit for the site.
3. **Hardware maker designing a small circuit:** a 9 V divider (1 kΩ and 2 kΩ) in Multi-physics; then the Robotics bench for a small 2-link arm (reach, path, sensor fusion, battery) and the 3D URDF viewer.
4. **Telecom (folded lens), a small wireless ISP planner:** place one tower and predict its coverage.

Every hand check is written next to the result below. All test items are private; the list is in section 9. Nothing was published, sent, shared or bought. DM and Publish were never pressed.

## 1. Identity

Engineering is where you check that a part or structure will hold before you build it: frames and beams, bolts, welds and columns, tolerance stacks, a design parts list, and robot arms, each with the answer shown next to the hand calc and the limits stated plainly.

Recommended identity (plan pitch A, "The Calc Pad"): pale green computation-pad paper with a title block on every sheet, graphite ink, and engineer's blue as the only action colour. Signature: **the answer box**, the governing value drawn into a double-ruled box only once the server answers, with a failing clause written beside a failing box. The title block's Checked field reads "Not checked or sealed by a licensed engineer", so the limit lives in the design. Owner still picks between A Calc Pad, B Load Frame and C Surface Plate (plan build step 1).

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **First run:** pick units once (SI or US; a sheet never mixes them), then four tiles: A beam or frame, A bolt weld or column, A tolerance stack, A robot arm. Each opens a solved starter with the textbook answer beside the solver's.
2. **Frames:** nodes, members from a real section table (W-shapes, HSS, pipe, rectangle), supports, loads and load cases; a 2D/3D solve that reports deflection, moment, shear, reactions and utilization with units, against a stated limit (stress and L/360 or the user's). Works without WebGL.
3. **Calcs:** bolts, welds, columns, walls, electrical, hydraulic and HVAC, each with code reference, ASD and LRFD where the code has both, and a refusal outside its range.
4. **Tolerances:** worst case and RSS stacks with a clear pass or fail against the required gap.
5. **Parts:** a design parts list (EBOM) tied to the model's members, CSV out, and "Release to Operations".
6. **Robots room:** URDF saved on the server, 3D forward and inverse kinematics, path plan, sensor fusion and battery, with teleop and telemetry saying plainly when nothing real is connected.
7. **Test logs and Safety envelope:** CSV logs in, the safety envelope reused from `safety-envelope.js`.
8. **Report:** a PDF calc package with the title block, inputs, formulas, hand checks and the limits line.
9. **Won't do (said in the app):** stamped or sealed results; live robot control from the browser until a real adapter exists.

## 3. Walk findings

### Top 3 blockers

1. **Three structural calcs give unsafe answers, with nothing to say so.** Bolted connection, 3/4 in A325, single shear: **21.2 kips**; AISC gives 11.9 kips ASD (17.9 LRFD), so it is about 1.78 times too high (`engineering-compute.js:237`, uses Fv 48 ksi on the gross area with no Ω or φ). Column, 12 ft, I 82.8 in⁴: **Pcr 1,142.9 kips, FS 22.9**; an AISC check gives about 118 kips ASD, FS about 2.4, so about 10 times too high (`columnBuckling`, line 165, Euler only, no inelastic range, no Fy). Concrete wall: **"shear factor of safety 79.9"**; flexure governs at a factor near 4, so about 20 times too safe (`reinforcedConcreteWall`, line 98, shear only, counts the vertical rebar as shear steel, no φ, no wind factors). A civil engineer trusting any of these would under-size a real connection or column.
2. **The 3D view crashes the whole lens on a browser without WebGL.** Every Run FEA, and opening Results, shows "The engineering lens hit an error" with `THREE.WebGLRenderer: Error creating WebGL context`. Pasting a URDF into Robotics' 3D Viewer does the same ("The robotics lens hit an error"). "Try again" recovers the data, but the Results tab and its "FEA Verified" badge can't be seen at all. There is no 2D fallback (`FEAResultViewer.tsx:324`, `GeometryEditor.tsx:334`, `UrdfViewer.tsx:249` mount `<Canvas>` with no error boundary or capability check). Plenty of office laptops, VMs and older phones have no WebGL.
3. **Results claim more than they check.** "All Members PASS ✓" and "FEA Verified" (`fea-verification.ts:92`) come from a stress-only check with no deflection limit; moment and reactions print with no units ("48000.00", "N1: y 1000.00 · rz 48000.00"); no result carries a limits line; the pinned result cards stay up when the model changes and don't mark themselves stale. Multi-physics "Check thermal" and "Check wind" both fail with "The solver refused: lens failed" (the handler returns a failure with no reason, which `lens-run-http.js:216` turns into `lens_failed`). Robotics' sensor fusion inflates confidence by 1.1 (two sensors at 0.5 report 55%).

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Calcs > Bolted connection | 3/4 in A325 single shear = 21.206 kips; AISC 11.9 ASD / 17.9 LRFD. | Shows both ASD and LRFD with the AISC clause; test: 3/4 in A325-N single shear gives 11.9 / 17.9 kips per AISC Table 7-1. |
| 2 | Calcs > Column | Euler only: 12 ft, I 82.8, E 29,000 gives Pcr 1,142.9 kips, FS 22.9. | AISC E3 with Fy, area and r (inelastic and elastic), ASD and LRFD; test against AISC Table 4-1 for a W8x31 at KL 12 ft. |
| 3 | Calcs > Concrete wall | Reports "shear factor of safety 79.858"; no flexure; rebar counted as shear steel; no φ, no wind factors; key named "bending". | Remove until rebuilt, or rebuild with flexure (φMn vs Mu) and shear (φVc), ASCE 7 wind with Kz, Kzt, Kd, G, and the governing check boxed; test with a worked textbook wall. |
| 4 | Calcs > Transformer | 1 phase, 480 V, 100 kVA × 1.25 picks 150 kVA (next single-phase size is 167); shows 312.5 A as "Primary Amps" (that is the secondary at 480 V); PF ignored. | Separate single- and three-phase ladders; label primary and secondary amps from both voltages; use PF when load is in kW; test 100 kVA 1φ gives 167 kVA. |
| 5 | Calcs > Conduit fill | No conduit-type input; always EMT areas. | Type picker (EMT, IMC, RMC, PVC 40/80, FMC) with NEC Ch. 9 Table 4 areas; test per type. |
| 6 | Calcs > Cooling load | Rule of thumb with no latent load and no note. | Labelled "rough estimate, not Manual J", as Trades' HVAC kit does. |
| 7 | Calcs > Voltage drop | Warning says "feeder" on a branch circuit. | Wording follows the circuit type chosen. |
| 8 | Calcs > Hydraulic | Right answer, but no nominal pipe size suggested. | Suggests the next nominal size for the target velocity. |
| 9 | Run FEA / Results | Lens crashes on WebGL context error; Results tab unreachable. | Capability check before mounting the canvas; 2D SVG diagram (deflected shape, moment and shear) as fallback; test with WebGL disabled shows results and no error screen. |
| 10 | Result cards | "All Members PASS ✓" and "FEA Verified" from stress alone; no deflection check. | Deflection limit (L/360 default, editable) checked and shown; badge renamed "Stress and deflection within limits" with the limits line; test: a beam that passes stress but fails L/360 shows Fail. |
| 11 | Result cards | Moment and reactions shown with no units. | Every number carries its unit (lb·in, lb, in, psi); snapshot test. |
| 12 | Result cards | Cards pinned above every tab, stay up after a model edit, not marked stale. | Cards live on Results; any model edit marks them "Out of date, run again". |
| 13 | Model > nodes | New nodes all land at 0,0,0 on top of each other. | New node placed at last node + one member length along x. |
| 14 | Model > members | New member defaults to N1→N2, duplicating M1 with no warning. | New member defaults to the next free pair; duplicates are refused with a message. |
| 15 | Model > sections | Default section A 8.25, I 82.8, depth 8.06 matches no W-shape (W8x28 has Ix 98; 82.7 is W8x24). | Section picker from a real AISC table; free entry marked "custom". |
| 16 | Model > loads | New load defaults to the fixed node N1. | Defaults to the last free node. |
| 17 | Model | "Saving…" stays up a long time. | Save state clears within 2 s or shows an error. |
| 18 | Materials tab | 16 materials in SI (GPa, MPa, kg/m³) while the model is in in, psi, lb; the model's picker is a different list (A36, A992, 6061-T6, Grade 60 rebar, 3000 psi concrete, Douglas fir). | One material store and one unit system per sheet; the solver refuses a missing property. |
| 19 | Materials tab | Concrete "yield" 30 MPa (its compressive strength); Douglas fir yield 50 MPa (far above design values); HDPE, PET, recycled PP and the recycled composite show a blank "$/kg $". | Concrete shows f'c, not yield; wood shows NDS design values; blank prices hidden. |
| 20 | Tolerance | Gap target 0.01 reads "fits within worst-case envelope" although the stack runs down to 0.000. | Pass or fail against a stated minimum and maximum gap; test: min 0.01 against worst case 0.000 shows Fail. |
| 21 | BOM | "Find at supplier" links are generic searches (DigiKey for a steel beam, McMaster for "BASEPLATE-A"). | Supplier links removed here (they move to Operations per the plan). |
| 22 | BOM | Not tied to the model's members. | "Add model members" fills lines with section, length, mass. |
| 23 | Multi-physics | "Check thermal" (ΔT 40, A36) and "Check wind" fail: "The solver refused: lens failed". The handler returns `ok:false` with no reason. | Both run on the saved model; thermal returns σ = EαΔT (A36 ΔT 40 °C ≈ 93.6 MPa fully restrained); any refusal carries a reason. |
| 24 | Multi-physics > circuit | Element rows overflow the card at 1440 px and hide Remove. | Rows wrap; Remove always visible at 1280, 1440, 1920 px. |
| 25 | Multi-physics > flow | Reynolds number shown without its "Re" label. | Label shown. |
| 26 | Header | Data badge "Real. Real but static / open-access dataset" on the user's own models (`manifest.ts` engineering `dataTier: 'REAL_FREE'`; Robotics the same). | Badge reads Workspace, as Telecom's does. |
| 27 | Header | "Lab workspace navigation" strip of 20 lenses on Engineering and Robotics. | Engineering shows its own rooms only. |
| 28 | Header | "Export .dtu" repeated in several places. | One Export menu. |
| 29 | Phone 500 px | Six result cards stack across about two screens before the model; Members table scrolls sideways and the ID column scrolls away; Run FEA is an unlabelled lightning icon. | Results below the model; ID column sticky; Run FEA labelled. Re-check at 390 px. |
| 30 | Robotics > bench Kinematics | "Reach 500mm" is the sum of link lengths; joint angles are ignored; no end-effector position; 3+ joints labelled "SCARA-like". | Forward kinematics gives the end-effector pose (2-link at 90°, 90° with 300 and 200 mm gives x −200, y 300); type labels removed or correct. |
| 31 | Robotics > bench Sensor fusion | Two sensors at confidence 0.5 report 55% (`robotics.js:39`, × 1.1). | Remove the factor; inverse-variance fusion when variances are given; test: two equal sensors at 0.5 never report above the stated method's value. |
| 32 | Robotics > bench Battery | "safe 96 minutes (80% reserve)": it keeps 20% in reserve, not 80%. | Reads "80% usable (20% reserve)". |
| 33 | Robotics > bench | Toast shows the previous result (Battery pressed, toast "620 mm path."). | Toast matches the action just run. |
| 34 | Robotics > Teleop | Jog moves a dot and x/y/z with "units" and nothing says no robot is connected. | Banner "Simulated: no robot connected" until a real adapter answers; units named. |
| 35 | Robotics > Telemetry | "Nominal" badge and "All systems nominal" with no samples logged; Fleet says "1 Online" while the header says "Offline". | No data shows "No data yet", never "nominal"; online counts only robots that reported. |
| 36 | Robotics > 3D Viewer | Pasting a valid URDF crashes the lens (WebGL). URDF is parsed client-only and never saved. | Same fallback as #9; URDF saved on the server and reloads. |
| 37 | Robotics > Register | Two unlabelled number fields (50 and 35). | Labelled (with units) or removed. |
| 38 | Robotics | arXiv feed sits above the tab content; at 500 px it scrolls over the header (FIX-robotics-001 is only partly fixed). | Feeds removed from the work surface (plan step 7). |
| 39 | Telecom > RF Coverage | Total received power at the cell edge is labelled "Edge RSRP". | Label "Edge Rx power" or compute RSRP per resource element. |
| 40 | Telecom > coverage map | Footprint drawn on a world map: one dot, no visible circle. | Map zooms to the sites with the range circle drawn. |

**Passes worth keeping.** Cantilever FEA: deflection 0.0154 in vs PL³/3EI 0.01535; utilization 10.8% (σ = M·c/I = 2,336 psi over 21,600); FoS 9.25. Simply supported beam: deflection 0.0077 in vs PL³/48EI 0.00768; moment 24,000 = PL/4; reactions 500 and 500; utilization 5.4%. So FIX-engineering-010 (c = √A/2) and FIX-engineering-011 (reactions, moment, FoS) are fixed in the live app. Fillet weld 37.1 kips; voltage drop 5.79 V (4.8%); breaker 20 A; conduit 13.1%; hydraulic ΔP 2.37 psi and 1.44 BHP; sensible heat 923 BTU/h; duct 7.82 in; tolerance stack nominal 0.050, worst case ±0.050, RSS ±0.0308, with a clear visual chain; BOM roll-up $907.20 + 15% = $1,043.28 with a 21-day critical path (FIX-engineering-009 fixed); DC circuit N2 6.000 V, 3.00 mA, 9 and 18 mW; power-law flow 3.26 L/s, 1.66 m/s, Re 883 laminar; Robotics path 620 mm and battery 120 min; Telecom COST-231 Hata range 3.206 km (hand check 3.20 km), EIRP 62 dBm, link budget 154 dB, area 32.29 km². Model, supports and last results survive a reload. Supports cycle Free, Fixed, Pinned, Roller with a hint. Telecom's data badge ("Workspace … not live carrier-network data") and Robotics' URDF empty state ("this viewer never invents one") are the honest tone the rest should match.

### Folded lenses and the three merge tests

| Lens | Same user intent | Shared workflow | Preserved depth | Verdict | Where it lives |
|---|---|---|---|---|---|
| **Robotics** (plan fold) | Yes: mechatronics and robotics engineers check reach, loads and power like any other design. | Yes: an arm is a frame with joints; materials, loads and the safety envelope are shared. | Only if the Robots room keeps Fleet, Telemetry, Missions, Kinematics, Path planning, 3D viewer, Teleop and Sensor logs. | **Passes.** | Robots room; `/lenses/robotics` redirects to `/lenses/engineering?room=robots`. |
| **Telecommunications** (sort fold, not in the plan) | No: RF planners, NOC staff and WISP owners place towers, track outages and SLAs; they don't check beams or bolts. | Weak: shares only "compute over my own records". | Its RF planner has 8 tabs (Sites, RF Coverage, Interference, Capacity Plan, Topology, Spectrum, Outages / SLA, Drive Test) plus a NOC bench; the plan has no room for any of it. | **Fails same user intent.** | Recommend keeping it standalone, or giving it its own "Networks" room with all 8 tabs if the owner keeps the fold. The plan needs a line either way. |
| Energy | Not walked: the sort sends it to Home; `lens-status.ts:964` still says engineering. | | | Owner call. | Fix `lens-status.ts` to match the sort. |
| Materials | Not walked: the plan sends it to Lab; `lens-status.ts:889` still says engineering. | | | Goes to Lab. | Fix `lens-status.ts`; Engineering reads allowables from the shared material store. |

Useful Robotics capabilities to keep: fleet register with status and battery, telemetry that says "Not available" instead of inventing data, mission sequencer, kinematics and path planning, the URDF parser, FK and clearance libraries (`lib/robotics/`), A* grid planning, CCD IK, sensor logs, the bench (kinematics, path, fusion, battery), Mint to a private DTU. Useful Telecom capabilities: COST-231 Hata coverage, interference, capacity, topology, spectrum, outages and SLA, drive tests, the NOC bench (capacity, signal MOS, coverage, cost per line).

## 4. Visual direction

**One line:** an engineer's green calc pad: pale green paper, graphite numbers, one engineer's-blue action, and every governing answer boxed only when the server returns it.

- **Layout.** A title block across the top of each sheet (Project, Subject, Sheet n of m, By, Checked "Not checked or sealed by a licensed engineer", Date), 56 px tall. Left rail (240 px, collapsible): rooms Frames, Calcs, Tolerances, Parts, Robots, Test logs, Safety envelope. Work area: inputs on the left (min 360 px), the sheet's sketch or plot in the middle, the answer column on the right (320 px) with the boxed result, the hand check and the limits line. Max width 1440 px. Run sits in the answer column, never floating over chrome.
- **Type.** Architects Daughter for the title block and sheet titles (22/28); Rethink Sans for controls and body (15/22, phone 16/24); Ubuntu Sans Mono 14 with tabular figures for every number, unit and code clause. Units always follow the number in the same weight.
- **Colour.** Light: paper `#E8F1E2`, surface `#F3F8EF`, grid lines `#C6D6BD` at 5 per inch, graphite ink `#2D332F`, secondary `#5D6860`, engineer's blue `#1F4FD8` for the one primary action, focus ring and the answer box only. Fail ink `#B3261E` with the failing clause written beside the box; pass is plain graphite, never green. Dark: paper `#131915`, surface `#1A221D`, grid `#2A362E`, ink `#E2EAE0`, secondary `#A3B0A6`, blue `#5B86FF`. AA contrast minimum; never blue as a background.
- **Motion.** The answer box draws its double rule in 180 ms when the server answers; nothing is boxed before. Stale results fade to 50% with "Out of date, run again". Reduced motion: box appears without the draw.
- **Phone width (390 px).** One column: title block collapses to Subject and Sheet n of m; inputs, then a Run button full width at the bottom of the inputs, then the answer box. Tables keep the ID column sticky. The 3D view becomes the 2D diagram by default on phone.
- **Data viz.** Frames: 2D SVG deflected shape (exaggeration stated), moment and shear diagrams with peak values labelled, reactions as arrows with units; 3D only where WebGL exists. Tolerance: the existing chain bar, with min and max gap lines. Robots: arm drawn from FK with the reach circle.
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: **cloudai-x/threejs-skills** and **Moh4696/open-3d-skills** fit the frame viewer and the URDF arm (context-loss handling, fallbacks, lighting a line model). **struqapp/struq-design** and **MengTo/Skills** fit the calc-sheet layout, title block, dense input tables and empty states. **sickn33/agentic-awesome-skills** may help with the build workflow.

## 5. Code map

- **Page and workspace:** `concord-frontend/app/lenses/engineering/page.tsx`; `components/engineering/useEngWorkspace.tsx`, `EngineeringPane.tsx`, `EngineeringKeepMenu.tsx`, `EngineeringActionPanel.tsx`, `ActionsPanel.tsx`, `FeedPanel.tsx`, `HnEngineeringFeed.tsx`.
- **Frames:** `GeometryPanel.tsx`, `GeometryEditor.tsx` (Canvas at 334), `ModelPanel.tsx`, `LoadsPanel.tsx`, `AnalysisPanel.tsx`, `ResultsPanel.tsx`, `FEAResultViewer.tsx` (Canvas at 324), `EngineeringFeaProvider.tsx`, `SimHistoryPanel.tsx`, `NumCell.tsx`, `fea-verification.ts` ("FEA Verified" at 92), `feaReport.ts`, `types.ts`. Server: `server/lib/simulation/fea-solver.js`, `server/lib/chat/fea-honesty.js`, `runFEA` in `server/domains/engineering.js`.
- **Calcs:** `MultiDisciplineCalcPanel.tsx`; `server/lib/compute/engineering-compute.js` (wall 98, column 165, weld 217, bolt 237, voltage drop 262, breaker 291, conduit 309, transformer 335, cooling 603, pipe and pressure 629-720, sections 721). Duplicate NEC code in `server/domains/electrical.js`.
- **Multi-physics:** `MultiPhysicsPanel.tsx` (run helper 146, thermal 269, wind 292, bundle 312); `thermalStressCheck` (`engineering.js:1481`), `multiPhysicsCheck` (1741), `circuitSolve`, `aeroLoadCheck`, `nonNewtonianFlow`; `server/lib/asset-gen/thermal-gate.js`; error envelope `server/lib/lens-run-http.js:216`.
- **Materials, tolerance, BOM:** `MaterialsPanel.tsx`, `TolerancePanel.tsx`, `BomPanel.tsx`.
- **Robotics:** `app/lenses/robotics/page.tsx`; `components/robotics/` (FleetManager, TelemetryDashboard, telemetry-reasons.ts, MissionSequencer, KinematicsStudio, PathPlanner, UrdfViewer (Canvas at 249), TeleopConsole, SensorLogPanel, RoboticsActionPanel, RoboticsRepos); `lib/robotics/` (urdf-parser, urdf-fk, urdf-clearance, urdf-types); server `server/domains/robotics.js` (bench calcs at 37-40), `server/lib/robotics-persistence.js`, `server/lib/robotics/actuator-adapter.js`.
- **Safety envelope:** `server/lib/simulation/safety-envelope.js`, `envelope-artifact.js`.
- **Telecom:** `app/lenses/telecommunications/page.tsx`; `components/telecommunications/RFPlanner.tsx`, `TelecommunicationsActionPanel.tsx`, `TelcoRepos.tsx`; `server/domains/telecommunications.js`.
- **Registry:** `lib/lenses/manifest.ts` (engineering `dataTier: 'REAL_FREE'`, robotics `REAL_FREE`, telecom `REAL_LIVE`); `lib/lenses/lens-status.ts` (889 materials, 895 telecom, 912 robotics, 964 energy, 965 engineering).
- **Contracts:** `content/contracts/derived/engineering.json`, `robotics.json`, `telecommunications.json`.
- **Tests:** `tests/engineering-*.test.tsx`, `fea-verification.test.ts`, `fea-report.test.ts`, `slice-b7-engineering.test.tsx`, `robotics-*.test.ts(x)`, `telecommunications-lens-states.test.tsx`.
- **North-star images:** `docs/lens-northstar/435`, `436` (engineering), `225`, `226` (robotics), `463`, `464` (telecom).

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Latest status per id:

| Ticket | Status | This walk |
|---|---|---|
| FIX-engineering-001 saving a part makes a duplicate | OPEN | Not walked (parts save). Keep open. |
| FIX-engineering-002 deleted node returns after reload | OPEN | Not walked. Keep open. |
| FIX-engineering-003 negative axial load gives FoS null | OPEN | Code now refuses a negative load (`engineering-compute.js:183`); not walked. Verify, then close. |
| FIX-engineering-004 deleted tolerance row still named | OPEN | Not walked. Keep open. |
| FIX-engineering-005 Export says nothing to export | OPEN | Not walked. Keep open. |
| FIX-engineering-006 no search | OPEN | Confirmed: no search. Keep open. |
| FIX-engineering-007 390 px overflow, Run FEA overlaps | OPEN | Still true at 500 px (issue 29). Keep open. |
| FIX-engineering-008 a11y score 80 | OPEN | Unlabelled fields seen in Robotics (issue 37). Keep open. |
| FIX-engineering-009 BOM doesn't roll up | OPEN | **Fixed in the live app** (roll-up $1,043.28). Close. |
| FIX-engineering-010 FEA uses c = √A/2 | OPEN | **Fixed in the live app** (σ matches M·c/I with the section depth). Close. |
| FIX-engineering-011 results omit reactions, moment, FoS | OPEN | **Fixed in the live app**; units still missing (issue 11, new ticket). Close. |
| FIX-engineering-012 node delete confirm has no Cancel or Esc | OPEN | Not walked. Keep open. |
| FIX-engineering-013 skip link not first Tab stop | OPEN | Not walked. Keep open. |
| FIX-engineering-014 tablist ignores arrows | OPEN | Not walked. Keep open. |
| FIX-engineering-015 Export menu keys | OPEN | Not walked. Keep open. |
| FIX-robotics-001 feed pushes tabs down | FIXED_PENDING_VERIFY | Partly fixed: feed is a short box now but still above the tab content and over the header at 500 px (issue 38). Keep open. |
| FIX-robotics-002 to 008 | FIXED_PENDING_VERIFY | Register and tabs worked at 1440; 390 px checks not possible here. Leave pending. |
| FIX-telecommunications-005 no Sites search or sort | OPEN | Still true. Keep open. |
| FIX-telecommunications-008 unknown action returns 422 | OPEN | Not walked. Keep open. |
| Other telecom tickets | FIXED_PENDING_VERIFY | Tabs wrapped and fit at 500 px. Leave pending. |

New tickets this dossier adds: issues 1 to 40 above, with 1 to 4, 9, 10 and 23 the first to file.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Honest words.** Data badge to Workspace for Engineering and Robotics; remove the Lab strip; one Export menu; rename "FEA Verified" to "Stress within limits" until step 6 adds deflection; battery "80% usable (20% reserve)"; Telemetry "No data yet" instead of "nominal"; Teleop banner "Simulated: no robot connected"; label the two Register fields; telecom "Edge Rx power". Tests: label snapshots; no "nominal" with zero samples.
2. **Limits line and units.** Every result card carries "Not checked or sealed by a licensed engineer" and a unit on every number (lb·in, lb, in, psi, or SI). Tests: snapshot of each card; no bare number in results.
3. **Unsafe calcs out or right.** Bolt per AISC J3 with ASD and LRFD; column per AISC E3; transformer with single-phase ladder and named primary and secondary amps; withdraw the concrete wall (shows "Not available yet") until step 9. Tests: AISC Table 7-1 (3/4 in A325-N: 11.9 / 17.9 kips), Table 4-1 (W8x31 at 12 ft), 100 kVA 1φ gives 167 kVA, 480 V and 240 V amps.
4. **Remove the fudge factors.** Sensor fusion without × 1.1 (inverse variance when variances are given); kinematics returns the end-effector pose from angles; combinators return ok:false when any sub-check fails; conduit type picker; cooling load labelled rough estimate. Tests: two equal sensors at 0.5; 2-link pose (−200, 300); a failing sub-check fails the combinator; PVC 40 areas.
5. **No WebGL, no crash.** Check for WebGL before mounting each `<Canvas>`, wrap each in an error boundary, and draw a 2D SVG frame diagram (deflected shape, moment, shear, reactions) and a 2D arm; same for the URDF viewer. Tests: render with WebGL disabled shows Results and the badge, no error screen; context loss mid-session falls back.
6. **Deflection and staleness.** L/360 default (editable) checked per member; badge "Stress and deflection within limits"; cards move to Results and mark "Out of date" after any edit. Tests: beam passing stress but failing L/360 shows Fail; edit marks stale.
7. **Model defaults.** New node offset from the last; new member the next free pair, duplicates refused; load on the last free node; section from an AISC table; save state clears or errors within 2 s. Tests: one per default.
8. **Multi-physics runs.** Reproduce "lens failed" on the saved TEST model, fix the cause, and make every refusal carry a reason. Tests: thermal on A36 ΔT 40 °C gives 93.6 MPa fully restrained; wind returns; a refusal has a message.
9. **One material store and units.** One store (shared with Lab), one unit system per sheet, concrete shows f'c, wood shows NDS values, blank prices hidden; the solver refuses missing properties. Then rebuild the concrete wall with flexure and shear and ASCE 7 wind. Tests: unit round-trip; worked wall example.
10. **Tolerance pass or fail.** Minimum and maximum gap; pass only when the whole range fits. Test: min 0.01 against worst case 0.000 fails.
11. **Rooms and the Robots fold.** Frames, Calcs, Tolerances, Parts, Robots, Test logs, Safety envelope; `/lenses/robotics` redirects to `?room=robots` keeping all 8 tabs; feeds removed from work surfaces. Tests: redirect; every Robotics tab reachable; no feed on load.
12. **URDF saved and 3D FK/IK.** URDF stored on the server and reloads; FK and CCD IK on the saved model. Tests: save, reload, same pose; IK reaches a reachable target and refuses an unreachable one.
13. **Parts and release.** EBOM tied to members; CSV out; "Release to Operations"; supplier links move to Operations. Tests: CSV round-trip; Operations shows the same lines.
14. **Phone layout.** One column at 390 px, sticky ID column, labelled Run, results under inputs. Tests: layout at 390, 1280, 1440, 1920 px.
15. **Calc report.** PDF with title block, inputs, formulas, hand checks and the limits line. Test: PDF holds every input and the limits line.
16. **Identity pass.** Calc Pad (or the owner's pick): colours, fonts, answer box. Tests: visual snapshots at 390 and 1440 px, light and dark.
17. **Telecom decision.** After the owner decides: either drop it from the fold in the sort and keep it standalone, or add a Networks room with all 8 planner tabs and the NOC bench. Tests: whichever route, every telecom tab reachable.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2-4 roles, each with 3-6 jobs that end outside the app, approved by the owner (plan has roles; owner approval pending; telecom roles missing from the plan)
- [ ] Every job done end to end by an outside tester on a fresh account (bolt, column and wall jobs give unsafe answers; Results can't be seen without WebGL)
- [ ] Real-device checks done by the owner, or named and scheduled (390 px phone; a browser without WebGL)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (code-backed calcs, deflection checks, URDF save, EBOM release missing)
- [ ] No feature graded only as "exists" (thermal and wind checks exist but fail; teleop exists with no robot)
- [ ] What the app won't do is said in the app, with the reason (no stamped results line yet; URDF viewer and multi-physics do say their limits)

**First run**
- [ ] A new account opens on a starter or a guided empty state (no units choice or starter tiles)
- [ ] Stock content ships for every shelf a new user can open (demo BOM rows ship; model starts empty)
- [ ] Every "new" action has a sensible name, type and place (new nodes stack at 0,0,0; members duplicate)
- [ ] Every empty state says why it's empty and what to do next (Robotics telemetry and URDF do; Engineering model doesn't)

**In and out**
- [ ] Every import the jobs need works (CSV logs, URDF save not built)
- [ ] Every way out round-trips (calc report PDF and EBOM CSV not built; Export not walked)
- [ ] Saved work from the old version still loads (model and results survived a reload)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss ("Saving…" lingers)
- [ ] Edge list per job has tests (negative load guard in code; no WebGL case untested)
- [ ] Two accounts can't see or change each other's work (not tested)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (circuit rows overflow at 1440; phone stacks cards before the model)
- [ ] Shortcuts work whatever has focus (not tested)
- [ ] What the user just made stays on screen after create (yes)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails: data badge, "FEA Verified", "nominal", fusion × 1.1, unsafe calcs)

## 9. Test data left in the Conclaude account

All private; nothing published, sent, shared or bought:
- **Engineering model** (saved, not labelled TEST because the model has no name field): N1 Pinned at 0,0,0; N2 Free at 48,0,0; N3 Roller at 96,0,0; members M1 (N1-N2) and M2 (N2-N3) with the default section and A36; one load at N2, Fy −1,000 lb; its last FEA results. Delete the nodes, members and load to clear it.
- **Calcs** inputs left in the fields: bolts 1 (3/4 in A325 single shear), transformer 1 phase 480 V 100 kVA, column 12 ft, wall and electrical defaults.
- **Tolerance:** the three-dimension chain (housing bore +50 ±0.025, shaft OD −49.95 ±0.015, race 0 ±0.01), target gap 0.01.
- **Multi-physics circuit:** V1 9 V, R1 1 kΩ (N1-N2), R2 2 kΩ (N2-GND), saved.
- **BOM:** the three demo rows were already there; roll-up run only.
- **Robotics:** robot **TEST arm (Claude walk)**, type arm, idle, jogged once to y 0.5 in Teleop (simulated). Bench fields left filled (two joints, three waypoints, two sensors, 100 Wh, 30/5/15 W); nothing minted, DM'd or published.
- **Telecom:** site **TEST site (Claude walk)** at 40.0, −75.0 (a made-up point), 30 m, 40 W, 16 dBi, 1,800 MHz, 3 sectors, 4G, suburban, active, fiber; one coverage prediction run.
- Not created: no URDF saved (the paste crashed the lens), no missions, no sensor logs, no outages, no DTUs.
