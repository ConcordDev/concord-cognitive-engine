# Concordia Batch 2 log — M0 remainders + slice store/reconnect

Built 2026-12-24 evening ET, stacked on Batch 1 head `0386508b8b`
(base main `db4f5c9921`, ls-remote verified start and end — main
unmoved, no rebase). Local held only: no push/PR/merge/deploy, no live
DB, money off (CC record-only), TEST data labelled, no raw Mixamo.
Head: `83fc065c71`. 15 commits, one per ticket. Diff vs B1 head:
55 files, +4142/−8, zero binary/raw/secrets.

Method per ticket: pin written first and run (fail-before counts
below), then implementation, then pass. C# is structural-pin +
brace-balance only (no Unity/dotnet on VM) — EditMode green is
proof-blocked-runner throughout.

| Ticket | Commit | Result | Pin fail→pass | Notes |
|---|---|---|---|---|
| P0-02 | d0dbbb1fdf | done-headless | 0/2→2/2 | UNITY_BUILD_DIR prepended in unityWebRootCandidates, blank/unset = legacy; relink/verify script refuses non-symlink overwrite. P0-01 off-Mac copy proof-blocked-runner. |
| P0-03 | 3fcc319b69 | done-headless | 1/4→4/4 (1 trivial exit-1) | smoke-unity-client --dir/--base/--expect-data, SMOKE OK data=<bytes>; deploy hook doc, deliberately non-blocking. |
| P0-05 | eda4d7f408 | done-headless | 0/2→2/2 | Metadata tool + committed manifest: 110 clips, 68,148,336 B, all GUIDs (Dive_Roll 2de3ff1e…e9e0), in_game_only, agrees with ASSET_MANIFEST rows. Store home Q2 proof-blocked-decision. |
| P0-06 | af59e39da8 | done-headless | 1/2→2/2 | 108 characters hashed (3,836,034,400 B), guid honest-null (no .meta in set), in_game_only; reconcile updated; blocked stays blocked; Q2 labelled. |
| P0-07 | 6d585bd284 | done-headless | 0/1 suite→4/4 | catalog-check enforcement; real manifest 25,823 rows (12,155/675/12,993), lod 158 filled / 25,665 honest-null; 953 prompts vs 400 earlier snapshot, one prompts catalog. |
| P0-13 | fd9ca58e3f | done-headless | 3/4→4/4 | Thresholds 0/5.2/6.65/8.1 agree polish+tuning+player; new EditMode test; cf.anim.locomotionPolish default TRUE pre-existing both sides, named not flipped; feel proof-blocked-editor. Apply() still has no caller — wiring it is an editor-feel call, named. |
| P0-17 | 4a62600a09 | partial-headless (by design) | 1/2→2/2 | 250 files 0 unassigned verified; L9(4)/L10(1)/L11(2)/HubResidents(1) isolated as RAMAJ CALL in docs/concordia/BACKUP_DELTA_CLASSIFICATION.md, none landed, none decided. |
| CI-01 | c7a538f91d | done-headless | 0/1 suite→3/3 (+completeness 6/6 with it) | currencyForProvenance/currencyBoundaryDenial + docs/concordia/CURRENCY_MAP.md; no migration, no ledger change; Q5/Q6 remainder labelled. |
| CI-17 | 4503d4a1d8 | done-headless | 1/3→3/3 (14/14 with existing gate tests) | Gate wired into publishArtifact listing path (storefront path), declared license_class honoured; Mixamo-raw/Meshy/Creative-unlabelled refused, tradeable + built-on allowed, flag off unchanged. Creative suite 71/71. |
| CI-03 | f8087c6673 | done-headless | 0/2→2/2 | cf.econ.vendors default off both sides; gated /catalog from real NPC_SHOPS (honest empty off); existing shop/buy routes unchanged (named: gating them off would regress live behaviour); VendorPanel.cs; 402 + Sparks debit pinned TEST db. |
| CI-04 | d5b6a4b6ce | done-headless | 0/3→3/3 | cf.econ.stores default off; stores-on+money-off purchase records licence intent + labelled cascade estimate, moneyMoved 0, no licence/ledger rows; price-0 publish+free intent valid; flag-off legacy money_off unchanged (named behaviour split); buyerId=self already route-enforced; CI-17 re-checked at purchase; StorefrontPanel.cs. Behaviour change named: publishArtifact now accepts price 0 (was invalid_price); purchase price-0 with stores OFF still invalid_price on settlement path. |
| SY-C19 | 67a65cca37 | partial-headless | 1/2→2/2 | Server acks 10/10 dummy strikes (substrate already acked; pin is new). Client KernelDummyRoundTrip tracker + ConcordiaPlayer.RunKernelDummyRoundTrip + ServerStrikeAck.AckCount + EditMode tests; cf.combat.serverAuthority default off, offline unstarted. Client execution proof-blocked-runner. |
| MU-M01 | 17ef7b5f96 | done-headless | 0/4→4/4 | cf.mmo.hud default off; ConnectionHud derivation connected/connecting/reconnecting/offline from real client state, no ping invented; HUD indicator gated; EditMode tests. P0-12 closure proof-blocked-editor. |
| MU-06 | 1ca9521ec8 | done-headless | 0/2→2/2 | cf.mmo.resume default off (flag off hello has no token); token issue, resume reattaches user+rooms, stateFetch [player:state] (P0-22/23), older socket session:superseded + closed, idempotent, bogus token honest resumed:false; client token store/send gated. Sessions are in-memory per gateway process (named limit; restart = fresh session, honest). |
| MU-04 | 83fc065c71 | done-headless | 0/2→2/2 | cf.mmo.singleStream default off (both forward legacy); on: newest owns player:move, older refused player:move:refused/superseded_stream and not forwarded; client guard stops sending when superseded. No fake telemetry (refusedMoves is a real count). |

## Final verification (exact counts)

- Concordia script suite `scripts/concordia/*.test.mjs` excl.
  `freeze.test.mjs` (sparse artifact, as B1): **73/73**.
- Server suites touched: **145/145** (currency provenance, licence
  enforcement + gate, currency-map completeness, hub vendors,
  storefronts, kernel dummy, session resume, single stream, hello
  flags, npc-attack WS, creative marketplace + buyer authz, godot
  gateway, unity gateway, player state, npc-shop scarcity).
- Pre-existing failure named: `godot-gateway-integration.test.js`
  0/43 pass — byte-copy control against B1-head gateway/bridge files
  gives the identical 43 failures; not a Batch-2 regression.
- C# structural: brace balance on all touched .cs (ConcordClient's
  +4 delta is pre-existing JSON-string braces, unchanged). No Unity/
  dotnet compile ran — proof-blocked-runner.
- Main ls-remote start = end = `db4f5c99219c890f6ebe120e366dcd2135d6fd89`.
- server/node_modules symlink removed; final git status clean.
