
# Optional animation sources (AN-04)

Tooling only — **nothing downloaded, Q9 undecided.**

- `scripts/concordia/optional-sources.mjs` plans an import from a
  declared metadata manifest (source, declaredLicence, clip list,
  provenance) and previews verb→clip mapping against that list.
- Licence class comes only from declared metadata. UAL2's CC0 status
  is asserted only when the manifest declares it; KCC/Ethan material
  with no declared licence reports `unknown-undeclared` and blocks.
- Without explicit route approval the plan is `blocked-q9`: whether
  Concordia takes the UAL2-download route, a generator route, or
  neither is Ramaj's Q9 decision. Gaps this could fill (from AN-F17):
  repair, chopping, hammering, sawing, sweeping, reading, cooking,
  eating — still null+named until a source actually lands.
- No raw animation files are committed by this tooling, ever;
  imported clips follow the Mixamo rail (metadata manifest in git,
  raw FBX out, in-game-only where the licence says so).
