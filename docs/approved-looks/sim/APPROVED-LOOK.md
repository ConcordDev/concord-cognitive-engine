# Sim — Tanks & Pipes (draft, pending Ramaj approval)

Concept: `concept-tankspipes.webp` — generated 2026-12-22, no code.
Identity A picked by Ramaj 2026-12-22 18:12 ET over B Wind Tunnel / C Petri Dish.
Features from `docs/lens-specs/sim.md`: scenarios, parameters, runs, results,
comparison, models; Monte Carlo (up to 10k, percentiles, 90% CI), parameter
sweep, sensitivity elasticity, stock-and-flow builder with feedback loops,
agent-based (SIR / Schelling / Lotka-Volterra), discrete-event queues,
formula / goal-seek / scenario-diff / calibration toolkit.

## Layout
- Stock-and-flow tank hero filling the workspace except slim top bar + icon
  rail: deep slate-blue bench, glass tanks (Customers / Inventory / Cash
  reserve) with cyan levels and gauge marks, steel pipes, valve wheels,
  feedback loop pipe. Distinct from Eco Trailhead: no cedar, contour map,
  trees, or cream paper.
- Rooms once: Scenarios · Parameters · Runs · Results · Comparison · Models.
- Signature: "Tank levels move only when a run completes — a draft changes
  nothing." Sole valve-orange primary "Run scenario".
- Left: scenarios aggregate 18 (Baseline 6 + Growth 5 + Stress test 4 +
  Archived 3 = 18) with search-to-narrow; parameters sliders with units and
  distribution labels (Normal / Uniform / Triangular), "Assumptions affect
  every run".
- Right: Monte Carlo 10,000 trials histogram, percentiles 10th 720 / Median
  940 / 90th 1,180, "90% range, not a promise"; sensitivity tornado ranked
  with "Most sensitive: order growth" in words; Agents SIR/predator-prey
  grid card; Queues wait/utilisation card.
- Bottom: results over 52 weeks, three scenario lines with widening
  uncertainty band; run history with status in words (Completed / Draft —
  not run yet); honesty line "Estimates from your assumptions — not a
  prediction. Check assumptions before deciding."
- Ecosystem strip: Analytics · Docs assumptions · Files export · ConKay solvers.

## Render nits — do not reproduce
- "Tanks & Pipes" top-bar label and OP avatar; "Assumptions saved 2 min ago",
  "Last run: 14:32", "Updated just now", "Solver ConKay 2.4" unverified/invented.
- "Live structure" claim — structure is the saved model, nothing is live.
- "Showing 4 of 18 groups" and "+12 more" contradict the group counts, which
  already sum to all 18 scenarios; one counting rule in build.
- Pipe topology is semantically wrong (New orders Customers→Inventory,
  Reorder into Cash reserve); flows must connect the stocks the model defines,
  with units that agree per tank.
- Sensitivity bars all positive — churn elasticity should be signed; tornado
  must show direction, not just magnitude.
- Monte Carlo median marker sits left of the histogram peak; results chart
  starts near 250 while Inventory tank reads 860 — chart, tank, and
  percentiles must come from the same run.
- Draft run numbered #1043 after completed #1042 — run ids only on completed
  runs; drafts stay unnumbered.
- All figures illustrative from real run output; uncertainty band and
  percentiles labelled with trial count and assumptions version.

Status: pending Ramaj approve/change.
Tanks & Pipes approved Ramaj 2026-12-22 18:13 ET.
