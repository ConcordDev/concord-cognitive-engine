# Handoff — Aviation · The Kneeboard Chart

Local stacked commit only. **Not ready** until independent audit,
split PR, merge, deploy, and an independent live second walk
(desktop + fresh-load 390px). Buying/selling/payouts not open.

- Stack: built on Agriculture `36ef56ca7`; main observed
  `f71459898` (ls-remote, audit pass5) — stack rebase owed at
  split/landing.
- Approved look: "The Kneeboard Chart" — rooms Chart · Briefing ·
  Aircraft · Logbook · Currency · Traffic, sectional-style
  schematic hero, magenta route line only for a saved plan with
  sourced coordinates, status in words, sole magenta primary
  "Save flight plan". Safety line on screen: planning aid, check
  official sources before flight, filing records are rehearsals
  and transmit nothing.
- Design packet in Git: `design/component-specs/aviation.md`,
  `design/concept-boards/aviation.svg` (illustrative),
  `--cn-aviation-c1…c6` tokens. External design tools
  mirror/backfill, never gate.
- Inventory: 60 actions, 45 wired/surfaced, 15 unsurfaced named
  in dossier §9 (`docs/lens-dossiers/aviation.md`).
- Hardening (dossier §9): strict no-coercion inputs, invalid
  enums/dates refuse instead of invented defaults, certificate
  numbers and filing pilot names never stored or returned, draft
  plans claim no route line, distance, or ETE, weight-and-balance
  missing limits cannot pass, loading over 50 stations and
  present-but-non-list loading refuse by name, METAR category
  provenance is labelled source vs derived and stations past
  the 10-cap are named (briefing too), plan and filing-rehearsal
  departures are strict (impossible dates and HHMM refuse),
  aircraft-update is atomic, external-source absence never
  reads as empty sky, import is an allowlist projection that
  strips unearned provenance, resolves aircraft references only
  to records actually present, counts garbage departures and
  over-cap/altered records invalid (track points, approaches,
  routes, aircraft kind/year), and dedupes exact records over a
  nested-key canon, Calendar sends claim before awaiting and
  cancel on delete/draft.
- Ecosystem counted: Calendar departure transfer populated,
  verified on the receiving surface, deduped on second send;
  export/import deduped. Forecast/Atlas link-only, labelled.
- Proof (builder, exact final after audit-28 pass5 cure):
  probes 32/32 + variant 16/16 + pass1 audit probe 23/23
  material + pass2 audit probe 45/45 material + pass3 audit
  probe 31/31 material + pass4 audit probe 24/24 material and
  3/3 residue + pass5 audit probe 20/21 material and 3/3
  residue + cure3 sweep 34/34 + cure4 sweep 31/31 + cure5
  sweep 31/31 (pass2/pass3 residue expectations for
  unknown-field aircraft-update and zero-weight garbage W&B arm
  superseded — both now refuse; pass5 chained-teleport import
  expectation superseded because append now refuses the chained
  hops, so the exported track is clean — direct import of a
  chained/small-hop cumulative teleport is pinned invalid);
  waypoint route distance/ETE/burn sum the sourced legs and an
  unresolved waypoint names the route unchecked, fuel against
  an unrecorded capacity or no aircraft is named capacity-
  unchecked on plan and filing surfaces, cumulative implied
  speed refuses chained teleports on append and import,
  METAR/TAF/weatherCheck/briefing timestamps and dewpoint/gust
  relations are validated and named, airport frequency use and
  band-by-use are validated with unavailable parts named,
  plan-delete names retained filing history, route-advisor
  names unverified waypoint idents, approach-plates `pdf_name`
  maps to the file name and never the cycle; server 200/200
  (49 suites); frontend 35/35 (7 files); ESLint 0 errors (1
  frontend warning); live walk 24/24 desktop + fresh-load 390
  every room overflow 0, zero page errors. Queue stays 27/50
  until independent re-audit.
- Residue: full typecheck CI-owed, stack rebase at split,
  manifest/Home pass, concept picture for the PR, sectional
  tiles/airspace/TFR plotting, NOTAM source key, winds-aloft
  forecast product, live traffic feed, surfaces for
  aircraft-update and plan-filing-update.
