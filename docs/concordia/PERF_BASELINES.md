# PF-01 measured baselines

**Status: browser + desktop baselines NOT MEASURED.** No browser or
desktop-player fps has ever been measured (CONCORDIA_PLAN §9). This
file is the report template + the plan-reported editor numbers, cited
as reported — nothing here is a new measurement.

Harness: `scripts/concordia/perf-baseline.mjs <probe-log>` parses
`[PerfProbe]` lines (format: `Scripts/Aura/PerfProbe.cs`, behind
`cf.perf.probe` default OFF) and renders medians per surface+profile.
Missing surfaces render NOT MEASURED; `na` fields stay `na`.

## Required baselines (acceptance)

| Surface | Profile | Samples | fps | Renderers | Skinned | Lights | Draw calls | Heap bytes |
|---|---|---|---|---|---|---|---|---|
| chrome-m2 | — | 0 | NOT MEASURED | | | | | |
| chrome-windows | — | 0 | NOT MEASURED | | | | | |
| desktop-player | — | 0 | NOT MEASURED | | | | | |

Run: served build (PF-10) in Chrome on the M2 and on a Windows PC,
plus a CI desktop player, `cf.perf.probe` on, Court + one land each,
median of the run. Proof-blocked-editor/runner (measurement machine,
P0-30 gate row — not this lane's concern to schedule).

## Plan-reported editor numbers (cited, not measured here)

- Editor Play at the Court: **4.1 fps** (B-03, Oct 24; 11,235 transforms).
- After Oct 25 fixes: **~23–26 fps in Editor**, GPU 28–34 ms,
  triangles 56M → 7.5M (REQUESTS notes; ~75 ms/frame was IMGUI repaint
  that does not exist in a player build).
- Open: 121–311 realtime point lights (180 from forge `Lightsource`
  children) vs Q-Web2 budget ≤8 (PF-02 / PF-P10).

PF-02 profile budgets marked *est.* stay estimates until this table
has real rows.
