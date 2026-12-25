# Concordia Batch 9 log — Concord in-world economy/housing/lens districts (18)

LOCAL HELD on local/concordia-b1-held-20261224, stacked on B8 head
9fc084780d. Main start AND end 854033d3a8 (ls-remote both, unmoved,
no rebase). Head 1abe6bcbe9. No push/PR/merge/deploy/live DB/money/
external/spend. MONEY OFF HARD: CC record-only everywhere, ccMoved 0
pinned; Sparks gameplay only via currency.js helpers, TEST in-memory
DB only in pins, no live balances. Gore default off (Q11 pending).

Diff: 111 files, +2862/-0, 0 deletions. Per ticket: server lib
concordia-{slug}.js + pin scripts/concordia/{ticket}-{slug}.test.mjs
+ C# mirror + EditMode test + metas + flag (C# const/default, hello
flag/env, hello-test expected). 18 new flags all default OFF; parity
script-verified hello == C# defaults == hello-test expected at 129
flags, only cf.anim.locomotionPolish + cf.net.livingHub true.

## Tickets (one commit each)

- MA-03 a708c9402d wound states: hp/hit derivation (thresholds
  tuning-pending), MA-01 mature stack + MA-10 Court/Hub guard;
  eligible+flag+no stored choice = posture-only gore off pinned.
- CI-02 d4e442897e world market→Sparks: price only from real
  world_market listing (getResourcePrice fallback never used,
  unlisted refused), atomic TEST buy/sell via spend/awardSparks +
  inventory, CC names refused ccMoved 0, flag-off no-op. AUDIT:
  live routes/worlds.js market trade still settles legacy
  concordia_credits — route wiring is caller-side behind flag,
  legacy byte-unchanged while off.
- CI-15 6bca0bdb64 services/repair/rewards→Sparks: repair quote =
  gear-durability repairCostFor verbatim; rewards classified CI-01
  currencyForProvenance (user_dtu_sale/creator_storefront refused
  record-only, unknown refused); source scan: no concordia_credits
  writes in module.
- CI-G15 47d73c4e56 market screen: CI-02 data only, affordability
  vs real balance or null-unknown, no CC field, SY-G02 look
  proof-blocked-editor.
- CI-G16 16b450f2f4 dual wallet HUD: Sparks spendable in-world;
  Concord Coin record-only, spend refused pinned; legacy
  concordia_credits named retired column, not the coin; missing
  balances null+reason.
- CI-05 f21aeb68ac DTU world objects: classifyProvenance enforced
  (raw Mixamo/blocked/unknown refused, creative label required),
  anchor validated vs caller registry, descriptor record-only.
- CI-06 d74a62c616 evo-asset provenance: craft/loot events only,
  deterministic record id, licence inherited never upgraded,
  record-only not minted, moneyMoved 0.
- CI-07 335fd2270f spell-book DTU: publish = licence gate forced on
  + ≥1 SY-C37-normalized spell; sell record-only intent moneyMoved
  0; use = ownership + real spell validated.
- CI-09 79c7df3f8b housing: descriptor/access over player-housing
  substrate (pin audits exports + no rent/CC in substrate); B8 town
  district anchor validation; rent/upkeep null — substrate has
  neither, none invented.
- CI-11 5da6257f11 lens districts+portals: 272 unique lens ids
  parsed from concord-frontend lens-registry.ts; 19/20 LENS_PORTALS
  valid, architecture portal refused (lens-not-in-registry, named
  finding); not-configured lenses counted honest; skill gate.
- SY-G17 51a5d41fc5 caravans/trade HUD: Crown Roads route over real
  city-layout (academy>plaza>riverside, 369m in pin), position
  derived-interpolation labelled, ETA estimate tuning-pending;
  trade Sparks-only, unpriced named, CC cargo refused.
- AD-A25 c9e676ca0a standing panel: 70 canon countries / 9 worlds
  counted in pin, faction-reputation tier/rank real; missing =
  score null, neutral-labelled, invented:false.
- AD-A26 fa61d94598 reputation effects: real tier ladder, modifier
  magnitudes tuning-pending proposals; flag-off price parity;
  hated = vendor refusal; CC price refused.
- AD-A31 5cc60151dd skill sheet: SY-C38 counts (replay deduped) +
  AD-A32 progression composed; orphan exp/unknown count skills
  named; editor look labelled.
- SY-02 eca54ed38b progression presentation: server snapshots only,
  client-claimed level refused, level-up on real exp-curve floor
  increase; render proof-blocked-runner.
- AU-P05 2d9fa01507 UI sounds: AU-P04 ui-bus gain; asset reality —
  Resources audio is 10 Footsteps oggs only, all 8 UI cues
  missing-honest, none playable claimed.
- AU-P12 f290cef662 subtitles+text scale: queue/duration clamps
  (reading speed tuning-pending), AD-A21 panel speaker null named,
  text scale clamp 0.8–1.6 proposal bounds.
- AU-P14 1abe6bcbe9 reduced-motion audit: 112 concordia libs
  scanned; compliant motion surfaces damage-numbers/hitstop/
  weapon-trails; 0 violations (handshake greeting false-positive
  stripped, named in code); guard helper for in-scope code.

## Proof

- B9 pins + hello-flags: 65/65 pass. Checkpoints 5/10/15/18 rc0
  (pins + hello each).
- Fail-before byte-copy 3/3 (CI-02, MA-03, AU-P14): lib removed →
  pin rc1; restored sha-identical → rc0. Never stash.
- C# structural: 37 .cs brace-balanced, 36 new .meta guids unique.
  EditMode proof-blocked-runner.
- Money pins: CC balance 777/555 untouched across TEST buy/sell/
  repair/reward; every CC-denominated attempt refused ccMoved 0;
  sell intent moneyMoved 0.
- Generator gen_b9.py (+ gen_b9_t1..t4.py chunks). Two in-flight
  fixes recorded: CI-11 registry ids are single-quoted (279 raw /
  272 unique); AU-P05 busGains ui already master-scaled (double
  multiply removed). AU-P14 amended pre-handoff for handshake strip.
- server/node_modules symlink (tests only) removed after records;
  never committed (explicit adds, staged check each commit).

## Gates carried (none block B10 headless)

- Ramaj/decision: Q11 gore default, money-on, P0-14, canon town
  names, COOP/COEP deploy. Editor (56): SY-G02 market/gear look,
  housing/portal placement, skill-sheet/subtitle looks, wound
  visuals (MA-02). Runner: EditMode, HUD/audio/subtitle render,
  PF-01. Caller-side wiring named: CI-02 route swap behind flag
  (legacy credits until then), housing claim writes, vendor
  reputation application, architecture lens registry/portal
  reconciliation. Tuning-pending: wound thresholds, reputation
  modifiers, subtitle reading speed/text-scale bounds, road speed.
  Missing assets named: UI/combat audio clips (footsteps only).
