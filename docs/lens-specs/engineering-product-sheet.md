# Engineering · product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** check a design before anyone builds it: model a frame or a part, run the numbers, stack the tolerances, list the parts, and check a robot arm's reach and path, with every result showing its formula, its code edition and the plain line that it is not a stamped engineering result.

## 0. Intake

Lenses merged in: `engineering` (home), `robotics`.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| engineering (`server/domains/engineering.js`) | 42 | Keep as the core: parametric parts, beam-frame FEA (`runFEA`, a real 3D direct-stiffness solver), load cases, tolerance chains, parts and BOM rollup, Euler buckling with its honesty block, bolt and transformer checks, thermal/aero/FSI overlays, DC circuit solve, non-Newtonian pipe flow, STL export. `mint-and-list` (sell a design) waits on money work. `bom` is superseded by `bomRollup`; keep the macro, no UI |
| engineering (inline in `server/server.js`) | 4 | Keep `structuralCheck`, `thermalAnalysis`, `electricalCheck`, `hydraulicAnalysis`, but move them into the domain file and fix their envelopes (see below) |
| robotics (`server/domains/robotics.js`) | 24 | Merge as the **Robots** room: FK and IK (`forwardKinematics`, `inverseKinematics`, CCD), A* `gridPlan`, sensor log and playback, missions, the offline safety-envelope compiler. Fleet and teleop stay only as a clearly labelled simulator. `kinematicsCalc`, `pathPlan`, `sensorFusion`, `batteryLife` are artifact-shaped toys duplicated by the real engines: keep `batteryLife`, retire the other three from the UI |

Surfaces: engineering's 12 tabs (Geometry, Model, Loads, Materials, Analysis, BOM, Tolerance, Calcs, Multi-physics, Results, Feed, Actions) fold into rooms. Robotics' 8 tabs (Fleet, Telemetry, Missions, Kinematics, Path Planning, 3D Viewer, Teleop, Sensor Logs) plus `RoboticsActionPanel` become the Robots and Test logs rooms. `SafetyEnvelopePanel` and `FsiPanel` live under `components/frontier/` today and call these macros; they get a home here. Drop from the body: `RoboticsRepos` (GitHub search), `ArxivPanel`, `HnEngineeringFeed` (Research owns feeds), `NorthStarFrame`, `RealtimeDataPanel`, `LiveIndicator` and `DepthBadge` (playbook rule 1).

**Main finding:** the solvers are real and mostly careful (the FEA element was rewritten and pinned against closed forms, Euler buckling says it is not an eigenvalue analysis, the safety envelope says Concord cannot run real-time control). The problems are at the edges a working engineer trusts most: a bolt check that reads about 1.8 times high, a "Verified" badge on a stress-only check, and not one result anywhere that says it is not a stamped or sealed engineering result.

**Fix before ship** (checked in code, worst first):
- `boltedConnection` (`engineering-compute.js:237`) is shown as "AISC allowable shear" but uses the 2005 nominal stresses (A325 threads included 48 ksi, A490 60, A307 24) with no Ω or φ. Today's AISC 360 ASD allowable for A325-N is 54/2.00 = 27 ksi, so a 3/4 in bolt in single shear reads 21.2 kips where AISC Table 7-1 gives 11.9. Unconservative. Its tests pin the code's own output, so they pass.
- No result says it is not a licensed engineer's work. `fea-verification.ts` labels a passing run **"FEA Verified"** when every member is under allowable stress, but the check is linear static stress only: no buckling, deflection limit, connection, load combination or dynamic case. `MultiDisciplineCalcPanel` prints a green "within limits" on any result with no warnings. Rename to "Stress check passed (linear static only)" and add the limits line to every result.
- `reinforcedConcreteWall` is returned under the key `bending` but computes shear. It counts the vertical bars as shear steel (`As·fy·0.6`), skips φ, ignores out-of-plane flexure (which governs a cantilever wall under wind) and uses `0.00256·V²` with no Kz, Kzt, Kd, G or importance factor. Its factor of safety can read high. Rebuild as flexure plus shear with the factors asked for, or remove it.
- `columnBuckling` on the `structuralCheck` path is Euler only and warns below "AISC FS 1.67". Without Fy and r it cannot apply AISC E3's inelastic curve or its 0.877 factor, so it overstates stocky columns. `columnBucklingCheck` is honest about this but no screen calls it.
- The four combinators return `ok: true` even when every sub-check inside fails validation.
- `conduitFill` ignores `conduitType` and always uses EMT areas. `transformerSizing` uses the three-phase size ladder for single-phase and ignores power factor. `coolingLoad` adds `windows × 30 × ΔT` with no source and no latent load; label it a rough estimate, not Manual J, as Trades' HVAC kit already does. `stressAnalysis` says "Design is within safe limits" from P/A alone.
- Robotics `teleop` is titled "Teleoperation" with drive buttons and sets the robot's status to running, but it only moves a stored x/y/z. No robot connects and there is no ROS bridge anywhere in the repo. Fleet status is typed by hand. Say "Simulated pose. No robot is connected." The page's `LiveIndicator` implies a live feed that does not exist.
- `sensorFusion` raises confidence by 10% (`mean × 1.1`) for no reason. `kinematicsCalc` calls any six joints "full-6DOF articulated" and three to five "SCARA-like" whatever the joint types.
- The URDF viewer, its 3D FK and the clearance pass run only in the browser (`lib/robotics/urdf-*.ts`) and the URDF is never saved: a client-only feature, against the playbook.
- Two material tables in two unit systems: the server's 16-entry library in MPa and the frontend's 6-entry FEA table in psi. The solver silently defaults E to 29e6 psi, area to 1 and allowable to 21.6 ksi when a member lacks them.
- Self-graded parity: `engineering.md` and `robotics.md` both claim about 85%, and `engineering.md` says in the same breath that the defining features are missing.

Good already: both domains read the user from `ctx.actor`, never from request input; parts and studies check ownership (403 on another user's part); anonymous callers cannot write; numbers are checked for finiteness.

Duplicates: three unit converters (math, physics, engineering, also named in the Lab sheet); two NEC voltage-drop and conduit-fill implementations (`electrical.js` and `engineering-compute.js`); two FK engines (server 2D planar, browser 3D URDF); `bom` and `bomRollup`; arXiv, HN and GitHub feeds.

**Overlap and moves.** Operations (`manufacturing`) owns the saved multi-level BOM, MRP, work orders, stock and purchasing; Engineering keeps the design parts list (EBOM: part, material, mass, quantity, estimated cost) and gets a "Release to Operations" that creates the product's BOM there. `bomRollup`'s supplier links and lead-time critical path move to Operations purchasing. Lab owns materials science (Materials Project search, Ashby plots) and the shared unit converter; Engineering keeps its design allowables but reads them from one material store Lab can also shortlist into. Trades keeps the code kits a tradesperson uses; both apps call one compute module (`engineering-compute.js`, which `hvac.js` already imports) and `electrical.js`'s copies go. ConKay keeps its conversation and Workshop and shares the macros (`beamStudy` is ConKay's today), not the look. Nothing moves to Concordia. **App count unchanged:** 2 → 1, 164 apps.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Mechanical design engineer | SolidWorks Simulation, SkyCiv | Size a frame or bracket | A sketch and a load | A calc report the checker reads and marks up | Report PDF with model, loads, deflection, stress, reactions, assumptions and the limits line |
| Mechanical design engineer | TolAnalyst, a stack-up spreadsheet | Stack tolerances on an assembly | Drawing dimensions | Tolerances on the drawing, no interference | Worst-case and RSS closing gap against the target, exported as CSV |
| Mechanical design engineer | Onshape BOM | Hand a parts list to the shop | Saved parts | The shop builds from one list | EBOM CSV opens in a spreadsheet; release creates the BOM in Operations |
| Structural or plant engineer doing a quick check | MechaniCalc, Enercalc | Check a bolt group, weld, column or feeder | One connection or circuit | A sheet for the project file, sealed by a licensed engineer if it is built | Every value matches a published worked example; edition and limits shown |
| Robotics engineer | ROS with RViz and MoveIt | Check an arm's reach and clearance | A URDF from the team repo | Joint targets the team loads into ROS | URDF saved; FK pose matches the robot's published value; targets exported as CSV or YAML |
| Robotics engineer | ROS map_server, Nav2 | Plan a path on a floor map | An occupancy grid | A waypoint list for the robot | A* path on the imported grid, exported |
| Robotics test engineer | Foxglove | Review a test run's log | A CSV log from the robot | A fault note with a plot for the team | Log imported whole, played back, faults flagged with the sample that tripped them |
| Controls and safety engineer | A PLC toolchain | Compile a safe operating envelope | Plant model and limits | A table their real-time controller compiles | JSON, CSV or C header emitted with the boundary text inside |

Real devices: a laptop at 1280 to 1920 px is the main seat; a phone only to read a report. No robot, PLC or sensor connects to Concord; files go out and come back. Owner checks: open an exported STL in a slicer; load exported joint targets in a ROS workspace if one is at hand.

Won't do: stamped or sealed engineering. Every result says "Not a stamped or sealed engineering result. A licensed engineer must check anything that will be built." Real-time control or driving a real robot (the code itself says Node cannot). Full CAD with STEP or IGES import, nonlinear or dynamic FEA, eigenvalue buckling. Selling designs (`mint-and-list`): payments wait on money work.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Frame · model | Nodes, members, sections, supports, load cases | Must | one unit system per sheet, chosen up front; section from a list or typed; refuse a member missing E, A or I | starter cantilever and portal frame; a short table of standard steel sections | `model-save`, `model-get`, `saveLoadCase`, `parametricSolid` | model and load cases survive reload |
| Frame · solve | Linear static FEA | Must | deflection, member forces, stress, utilization, reactions, deformed shape | none | `runFEA` | cantilever tip deflection equals PL³/3EI within 0.5% |
| Frame · check | Deflection limit and stress check | Must | L/240, L/360 or typed; pass/fail per member with the clause | none | **new** on `runFEA` result | a beam over L/360 fails with the limit named |
| Column · check | Buckling | Must | Euler plus AISC E3 (needs Fy and r); K factor picker | none | `columnBucklingCheck`, E3 **to build** | matches AISC Manual Table 4-1 for one W-shape |
| Connection · check | Bolts and fillet welds | Must | grade, threads in or out, single or double shear, ASD or LRFD, edition shown | AISC 360-16 values | `connectionCheck` (fix), `weldStrength` | 3/4 in A325-N single shear ASD = 11.9 kips (Table 7-1) |
| Quick calcs | Electrical, thermal, hydraulic | Must | each input labelled with units; table range refused, not extrapolated; conduit type honoured | NEC Chapter 9 tables, AWG resistances | the four combinators (fix envelopes), `transformerSizing` | conduit fill matches NEC Annex C for one case |
| Tolerance · stack | Directional chain | Must | nominal, ± tol, direction, target gap; worst-case and RSS | worked example | `toleranceChain` | three-link example matches a hand check |
| Parts · list | EBOM | Must | part, material, mass from the solid, quantity, estimated cost; CSV out; release to Operations | none | `listParts`, `savePart`, `bomRollup`, release **to build** | CSV round-trips; Operations shows the same lines |
| Report | Calc report | Must | inputs, formula, code and edition, assumptions, limits line, sheet numbers; PDF | none | `feaReport.ts` path, PDF **to build** | PDF opens and carries the limits line on each page |
| Robot · model | URDF load and save, joint sliders, 3D FK | Must | joint limits enforced; mesh-only links named as not drawn | one simple open URDF arm | **to build** server save and FK (port `urdf-fk.ts`) | tip pose of the sample arm matches a hand FK within 1 mm |
| Robot · reach | IK to a target | Must | 3D target, reachable flag, residual error; never shows an unreached pose as reached | none | `inverseKinematics` (2D today; 3D **to build**) | out-of-reach target says unreachable |
| Robot · clearance | Link clearance | Expected | bounding-volume pass, named "geometric clearance, not collision-verified" | none | `urdf-clearance.ts` moved to server | overlapping links flagged |
| Robot · path | Grid path | Must | import PGM or CSV grid, start, goal, export waypoints | one sample floor map | `gridPlan`, import **to build** | known maze gives the shortest length |
| Test · logs | Log import and playback | Must | CSV import of a whole run, channels, scrub, min/max/mean, faults with their sample | one sample log | `sensorLog` (one sample per call today; bulk import **to build**), `sensorPlayback`, `telemetry` | 10,000-row CSV imports; stats match a spreadsheet |
| Safety · envelope | Offline envelope | Must | plant, state box, constraints, verify, emit | worked example | `safetyEnvelopeCompile`, `-Get`, `-Emit`, `-List` | emitted C header holds the same table as the JSON |
| Design · overlays | Thermal, aero, FSI, circuit, non-Newtonian flow | Expected | each says which loads it adds and what it ignores | none | `thermalStressCheck`, `aeroLoadCheck`, `fsiCheck`, `circuitSolve`, `nonNewtonianFlow` | each refuses outside its stated range |
| Design · requirements | Requirements tied to checks | Expected | each requirement points at a result and shows pass/fail | none | **to build** (nothing exists in any domain) | changing a load flips the linked requirement |
| Design · FMEA | Failure modes table | Later | severity, occurrence, detection, RPN | none | **to build** | RPN = S × O × D |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every A in this PR: not ConKay's dark workshop glass and cyan, not The Star Chart's indigo sky, not The Notebook's graph paper and red margin, not The Bench's lab white, not Trades' Blueprint Table (B), not Projects' Drafting Room (B), not Sky's copper dome. Reference products (SkyCiv, SolidWorks Simulation, ROS with RViz) differ from ConKay's Fusion 360.

**A. The Calc Pad (recommended).** The engineer's green computation pad: pale green sheets with a faint five-to-the-inch grid, a title block across the top of every sheet (Project, Subject, Sheet n of m, By, Checked, Date), a mechanical pencil and an engineer's scale. A job is a pad; each frame, calc, tolerance stack and robot study is a sheet. The title block's Checked field is printed "Not checked or sealed by a licensed engineer", which is how the honest limit lives in the design instead of in small print.
- **Signature: the answer box.** When the server returns a result, the governing value is drawn into a double-ruled box the way engineers box an answer, and the sheet count steps up. A failing check gets its box with the failing clause written beside it. Nothing is boxed until the server answers; a refused input boxes nothing and writes the reason in pencil.
- **Palette family:** computation-pad green paper, pencil graphite, faint grid green-grey, engineer's blue (the bright marking blue machinists rub on a part to check its fit) as the only action colour.
- **Type:** Architects Daughter for hand-lettered titles and the title block, Rethink Sans for controls, Ubuntu Sans Mono for numbers, units and code clauses.
- **Robots:** the URDF viewport sits on the sheet like a taped-in plot; joint targets and paths are tables in the same title block.
- **Check at pitch:** the nearest neighbour is Research's **The Margin** (indigo ink action). Keep engineer's blue brighter and less violet than indigo, more saturated than Calendar's sky blue and The Punch Clock's carbon-copy blue, and only on controls and the answer box, never as a ground, so nothing reads as Trades' cyanotype Blueprint Table. Pad green against The Notebook's graph paper and Proof's lime: no margin rule, no numbered entries, no green action colour. Plain paper, not show-through, so it stays clear of Language's Phrasebook.

**B. The Load Frame.** A materials-testing lab with a universal testing machine. Signature: a load and deflection curve draws as the server returns a solve, and a specimen fractures only when the server reports utilization over 1. Strong for FEA and buckling. Risk: sits close to Lab's The Bench, and a fracture animation invites motion beyond the event; thin for BOMs and robots.

**C. The Surface Plate.** A machine shop's granite inspection plate with a dial indicator and gauge blocks. Signature: the dial needle settles on the tolerance stack's closing gap when the server returns it. Lovely for tolerances. Risk: thin for frames and robots, and close to Operations' shop floor and ConKay's Workshop.

## 4. First ten minutes and defaults

First open: choose units once (SI or US customary; a sheet never mixes them), then "What are you checking today?" with four tiles: **A beam or frame**, **A bolt, weld or column**, **A tolerance stack**, **A robot arm**. Each opens a starter sheet already solved, with the textbook answer beside the solver's, so the user sees the tool agree with a hand calc before trusting it.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New frame | "Frame 1 · <date>" | sheet's units, one load case "LC1 Dead" | Frames | the first node |
| New check | "<check> 1" | bolt, weld, column, electrical, thermal or hydraulic | Calcs | the first input |
| New stack | "Stack 1" | two links, target gap empty | Tolerances | the first link |
| New part | from the parametric solid | material required | Parts | the part, material field |
| Load a URDF | robot name from the file | saved on the server | Robots | the base link |
| Import a log | file name | CSV | Test logs | first channel |

Empty states: Parts empty says "Save a solid from Frames or Geometry and it lands here." Robots empty says "Load a URDF, or open the sample arm." Test logs empty says "Import a CSV from a test run." Every result card ends with the limits line.

Selection rules: the selected member or joint drives the inspector; the camera never moves on a solve; units and the active load case never change on their own. The site footer, install banner and music bar stay off the sheet while a solve is open.

## 5. Data, in and out, edges

Save: a real frame is up to a few hundred members; studies and sim jobs per user (history capped at 50 today). The sensor log is a 2,000-sample ring buffer in shared state, too small for a real test run, which needs file-backed storage. Durable records (parts, models, URDFs, logs) should move from in-memory `STATE` to SQL. Models saved by the old 12-tab page must still open.

| In / out path | Round-trip test |
|---|---|
| Model JSON out and back (`feaScene` export exists) | same nodes, members, loads, same solve |
| Calc report PDF out | opens in a browser; limits line on each page |
| Part STL out (`partStl`) | opens in a slicer; volume matches the part |
| EBOM CSV out; release to Operations | same lines and totals in both |
| URDF in; joint targets CSV or YAML out | reload gives the same pose |
| Occupancy grid in (PGM or CSV) | path length unchanged after reload |
| Sensor log CSV in and out | row count and stats unchanged |
| Safety envelope JSON, CSV, C header out | all three hold the same table and the boundary text |

| Job | Edge case | Test or reason |
|---|---|---|
| Frame | unsupported model (a mechanism) | says "add a support", no numbers shown |
| Frame | member missing E, A or I | refuses and names the member; no silent default |
| Calcs | AWG or conduit size outside the table | refuses in words, no extrapolation |
| Column | stocky column (low KL/r) | inelastic check governs, or Euler-only is refused |
| Robot | target out of reach | "unreachable", residual error shown |
| Robot | URDF with mesh-only links | links named as not drawn and left out of clearance |
| Logs | a million-row CSV | imports in chunks or refuses with the limit |
| Any | a second account asks for a part's id | 403, nothing written |

## After the Dec 17 walk

- Robotics passes the merge tests. Telecom stays its own app: the walk failed it on all three tests (`docs/lens-dossiers/engineering.md`), so this sheet takes in nothing from Telecom.

## Build plan

0. **Unsafe structural results first (from the Dec 17 walk).** Bolt shear reads about 1.8 times too high, column capacity about 10 times too high and the concrete wall about 20 times too high, all with no warning. Withdraw those three calcs and the transformer calc until they match hand-checked references, and put "Not checked or sealed by a licensed engineer" on every result.
1. Owner picks the identity and confirms the moves to Operations, Lab and Trades.
2. Safety and honesty first: correct bolt values with ASD and LRFD, the limits line on every result, rename "FEA Verified", rebuild or remove the wall check, inelastic column check, combinator envelopes, conduit type, the teleop and fleet "simulated" wording, the fusion fudge factor.
3. Replace output-pinned tests with hand-checked references (AISC Tables 4-1 and 7-1, beam closed forms, NEC Chapter 9 and Annex C, a published arm pose).
4. One material store and one unit system per sheet; the solver refuses missing properties.
5. Rooms: Frames, Calcs, Tolerances, Parts, Robots, Test logs, Safety envelope; redirect `/lenses/robotics` to `/lenses/engineering?room=robots`; no domain deleted.
6. Server-side URDF save and 3D FK and IK, CSV log and grid import, the PDF calc report, EBOM release to Operations.
7. Remove shared chrome and the feeds; builder walk at 390, 1280, 1440 and 1920 px; role walk as a mechanical engineer sizing a bracket and a robotics engineer checking an arm's reach.

Reuse: `fea-solver.js`, `engineering-compute.js`, `columnBucklingCheck`'s honesty block, `toleranceChain`, `partStl`, `feaReport.ts`, `MultiPhysicsPanel`, the URDF parser, FK and clearance libraries, A* `gridPlan`, CCD IK, `safety-envelope.js` with `envelope-artifact.js`, `SafetyEnvelopePanel`, `FsiPanel`, `notComputed()` refusals and non-Newtonian flow's `HONEST_BOUNDARY`.

## Folded lenses

### telecommunications (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Tower and site records (`towerList`, `towerSave`, `towerDelete`) | New Networks room, Sites |
| RF coverage, COST-231 Hata path loss (`propagationModel`) | Networks, Coverage |
| Cell overlap and co-channel interference (`interferenceAnalysis`) | Networks, Interference |
| Subscriber growth and capacity projection (`capacityProjection`) | Networks, Capacity |
| Topology and backhaul aggregation (`topology`) | Networks, Topology |
| Spectrum allocation with overlap and guard-band checks (`spectrumList`, `spectrumAllocate`, `spectrumDelete`, `spectrumPlan`) | Networks, Spectrum |
| Outages and SLA report (`outageList`, `outageReport`, `outageResolve`, `outageDelete`, `slaReport`) | Networks, Outages |
| Drive-test import and validation against predicted coverage (`driveTestImport`, `driveTestList`, `driveTestValidate`) | Networks, Drive test (same CSV import pattern as Test logs) |
| Single-shot calculators (`networkCapacity`, `signalQuality`, `coverageMap`, `costPerLine`) | Calcs, beside the electrical, thermal and hydraulic checks |

Dropped: `TelcoRepos`, a GitHub topic list, goes with the other feeds this sheet's build plan removes.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
