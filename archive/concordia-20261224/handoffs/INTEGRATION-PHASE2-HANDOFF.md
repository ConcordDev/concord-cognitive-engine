# Concordia integration Phase 2 handoff (B8 hub/world + B9 economy/housing/lens)

Local held only. Nothing pushed/PR/merged/deployed; no live DB, editor, or spend.
Money off / CC record-only; gore default off; every cf.* flag default OFF.

## Stack
- Base: 9e143e9d70 (Phase 1 complete) on branch local/concordia-b1-held-20261224
  in ~/workspace/concordia-b1/wt. Live main ls-remote: 854033d3a81a1cf27329ccb99d6428e5e79b9eed
  (unchanged, = merge-base; no rebase performed or needed).
- Commits: 341f5be968 hub/world B8 (7) · 9cdcfd8f9a economy/housing/lens B9 (15)
  · 40e35d4dd5 C# composition (31 descriptors) + panel refresh trigger
  · 1d84097541 pin + spellbook licence fix. Head: 1d84097541.
- Patch: ~/workspace/concordia-b1/concordia-integration-phase2.patch
  (git diff 9e143e9d70..HEAD). Claude lands in cadence; Ramaj merges.

## What is wired
- Server 22/22 Phase-2 wire modules: server/lib/concordia-integration-phase2.js,
  explicit static imports + registerConcordiaSystem per module (id = stem minus
  concordia-, ticket, phase 2, flag verified vs CONCORDIA_HELLO_FLAGS + module
  header + ConcordiaFlags; corrections: industrial-districts
  cf.hub.industrialDistricts, market-plaza-anchors cf.hub.marketPlaza,
  dtu-world-objects cf.economy.dtuWorldObjects), imported by
  concordia-integration-index.js, dispatched only through the concordia:system
  consumer. No unity-bridge/domain/gateway import.
- Hub/world (B8): emotes, hub-towns, hub-zones, industrial-districts,
  market-plaza-anchors, travel-book, world-map. Descriptors default to the real
  content/world/concordia-hub/city-layout.json + zones.json (caller real rows
  override; absent data = honest refusal/empty, never invented settlements,
  markers, or anchors). Anchor assignment record-only (moneyMoved 0);
  travel-book owner = ctx.userId, canon-validated, undiscovered hidden.
- Economy/housing/lens (B9): caravan-trade-hud, dtu-world-objects,
  dual-wallet-hud, evo-asset-provenance, housing, lens-districts,
  progression-presentation, reputation-effects, services-sparks, skill-sheet,
  spellbook-dtu, standing-panel, ui-sounds, world-market-screen,
  world-market-sparks. Sparks only where the module is Sparks; CC always
  record-only ccMoved 0 (consumer guard + module refusals; TEST
  concordia_credits 777 pinned untouched). Prices only from real listing/
  catalog/DB rows; unlisted/unpriced refused, no fallback price. Licence:
  blocked_pending / in_game_only / Mixamo-raw / unknown never tradeable —
  including an adapter tradeable-only enforcement on spellbook publish/sell
  (module denial alone covers raw assets; declared blocked_pending would
  have published — found by the pin, fixed in 1d84097541). Price-0 free
  spellbook stays recorded_free. Housing rent/upkeep null with named reasons
  (no substrate system). Lens portals are substrate LENS_PORTALS only
  (caller portal rows never accepted) validated against the real
  lens-registry.ts ids (272: 19 portalised, 1 refused, 253 not-configured
  named); unknown lens refused, skill gate from the portal row. Reputation
  modifier exactly as the module computes; missing tier neutral-labelled.
  Identity (buyer/seller/owner/visitor/actor/sender) forced from ctx.userId.
  DB modules (services-sparks repair/award, world-market-*) refuse
  db_unavailable without ctx.db.
- Library rows unregistered with reason: heap-download-budget (build/download
  gate), renderer-reduction (editor/perf analysis), threads-spike (deploy-gate
  probe), webgpu-spike (boot diagnostics) — future consumers in inventory.
- C# 31/31: ConcordiaAuraComposition.Phase2.cs (+.meta guid=md5(path)),
  28 wire probes invoking real behaviour (licence/CC-refused sides pinned,
  WoundStates gore-off safest) + 3 library (HeapDownloadBudget,
  RendererReduction, ThreadsSpike) listed unprobed. Vendor/Storefront panel
  descriptors stay Phase 1 (Enabled gate) + EnsurePanels — not duplicated.
  Panel routes pinned structurally: VendorPanel GET /api/npc-shop/catalog +
  POST /api/npc-shop/<npcId>/buy (Sparks, 402 surfaced); StorefrontPanel
  GET /api/creative-marketplace/artifacts?limit=50 + POST .../<id>/purchase
  (record-only status, no coin moved). New RefreshPanelsOnHello partial,
  called from ConcordiaAuraComposition.OnHello after server flags are applied
  (hello is post-auth — no pre-auth fetch): flag-gated EnsurePanels on the HUD
  host (covers flags turning on only at hello) + VendorPanel.Refresh() /
  StorefrontPanel.Refresh(null); nothing fetched while both flags off.

## Tests (exact)
Deps via temporary server/node_modules symlink to
~/workspace/restaurant-build/wt/server/node_modules, removed before final
status; tree clean.
- scripts/concordia/integration-phase2.test.mjs: 7/7 (exact-22 catalog +
  verified flags, Phase 1 still 37; flag-off all 22; flag-on representative
  all 22 ok on TEST inputs/TEST in-memory db/real hub content; money/licence/
  housing-null/identity-spoof refusals; gateway websocket hub + economy +
  housing/lens + flag-off; structural server + C# + panel routes).
- server/tests/concordia-system-consumer.test.js: 3/3.
- scripts/concordia/integration-phase1.test.mjs (regression; catalog/flag-off
  scoped to phase===1 in 341f5be968): 7/7.
- Existing per-ticket pins for the 22 touched modules: 22 files, 72/72.
- node --check clean: concordia-integration-phase2.js,
  concordia-integration-index.js, integration-phase1.test.mjs,
  integration-phase2.test.mjs.

## Named remainders / proof-blocked
- Per-session state: anchor occupancy, travel book, emote cooldown live in
  ctx.state (per system/user/world, forgotten on disconnect); persistence
  adapters remain caller-side, labelled in results.
- Lens transition skillLevel is caller-supplied; the server caller must source
  it from the progression record (labelled in the result).
- Storefront refresh browse is all-creators (Refresh(null)) until a UI picks
  a creator; panel look/feel proof-blocked-editor.
- C# compile/EditMode proof-blocked-runner/editor (structural pin only, no
  dotnet/csc on VM); Unity PlayMode/HUD visual proof-blocked-editor.
- Flag enablement, money-on, and gore defaults are Ramaj/operator calls;
  nothing here enables a flag or moves Concord Coin.

## Next
Phase 3 on this stack when directed. Claude lands Phase 0/1/2 in cadence
(one app/system-group per PR, concept/evidence in PR); Ramaj merges.
