# Concordia Pass 2 — client adoption + honesty closure (handoff)

Stacked local-held on `6b6eccecf4`, branch
`local/concordia-b1-held-20261224`, worktree `~/workspace/concordia-b1/wt`.
Live main `854033d3a81a1cf27329ccb99d6428e5e79b9eed` (ls-remote start +
mid-pass, unmoved, = merge-base, no rebase needed). Nothing pushed,
no PR/merge/deploy, no live DB, no spend. Money off, CC record-only,
gore default off. **GATE-6 not claimed. Price-0 free listings remain
valid** (storefront recordIntent records price-0 free; the earlier
price-0 publish behaviour change still needs naming to Claude/Ramaj
at landing). **C# never compiled** — compile/EditMode/PlayMode are
proof-blocked-runner/editor. Top-notch headless ≠ proven live/playable
until runner + editor + flag enablement.

## Status convention (binding wording)

`done-headless` = headless side complete AND acceptance core met
headless. If the acceptance core inherently needs PlayMode/render/
online/in-game/editor proof, the ticket is `partial-headless` with
the exact remainder in its status row — however complete the
headless side is. Status after Pass 2: **203 done-headless /
66 partial-headless / 1 partial-blocked = 270** (was 217/52/1;
14 relabelled, below).

## Defect 1 — client adoption (was probe-only)

Real Unity `concordia:system` path over the existing ConcordClient
gateway socket; no parallel socket.

- Master flag `cf.net.systemClient` default OFF, exact parity
  **230** (JS hello == env == C# consts == C# defaults; only
  default-true remain cf.anim.locomotionPolish + cf.net.livingHub).
  Per-system catalog flag must also be on. Flag-off = nothing sent,
  local `flag_off` result, legacy behaviour untouched.
- `ConcordClient.SystemRunAwait` / `SystemsCatalogAwait`:
  correlation `requestId`, timeout → local `timeout`, not-ready →
  local `no_gateway`, disconnect fails pending waiters as
  `no_gateway`, orphan results named. Wire shape
  `{system, action, worldId, requestId, input}`; **no identity field
  exists in the payload** — gateway injects authenticated user;
  server refusals (`unknown_system`, `unknown_action`, `flag_off`,
  `auth_required`, module reasons) return verbatim. No fake success:
  local refusals are `ok:false` with `"local":true`.
- `Aura/ConcordiaSystemClient.cs`: typed Result/catalog model,
  `Invoke`, `InvokeCatalog` (unknown id/action refuse by name,
  nothing sent), `FetchCatalog`, LastResult/LastCatalog/CatalogLine.
- Consumers (`Aura/ConcordiaSystemConsumers.cs`), request from real
  state, response applied to HUD/panel model + raw body kept,
  refusal/offline named in the line:
  - vendor: `hub-vendors.catalog` → VendorLine/VendorRaw;
    `hub-vendors.quote` scarcity-priced Sparks quote (moves nothing;
    debit stays existing REST buy route). VendorPanel.RefreshViaSystem/
    QuoteViaSystem apply to CatalogJson/Status.
  - storefront: `creator-storefronts.list` → StorefrontLine/Raw;
    `recordIntent` sends no buyer identity, price looked up
    server-side, record-only while money off, price-0 free.
    StorefrontPanel.RefreshViaSystem/RecordIntentViaSystem.
  - quest: `quest-journal.journal` fetch, `quest-tracker.track`
    with real player position → tracker line, `quest-sync.report`
    → advanced ack fires existing Autosave quest-step trigger via
    QuestSync.OnAck; replay/refusal does not.
  - combat: `swing-registry.begin/hit` + `combat-events.consume`
    ack record; CombatLine says "ack recorded, not applied (P0-14)".
  - player/reconnect: PlayerLine from real hello resume state +
    player:state ack anchor/fallback; hello hook runs consumers
    after auth (flag-off sends nothing).
  - connection HUD: ConnectionLine = real socket/hello state +
    last system outcome (or `systems flag_off`); HUD debug line
    appends SystemLine (catalog + last result).
  - generic panel (`Aura/ConcordiaSystemPanel.cs`, EnsurePanels
    under master flag): fetch catalog, list id/ticket/flag/actions,
    invoke any catalog op by id with typed JSON input, render
    result/refusal; descriptor list kind-labelled + InvokeDescriptor.
  - SY-G05: ConcordRest retry loop behind cf.net.restRetry via
    RestRetryPolicy mirror (flag-off single attempt legacy);
    `rest-retry.classify` consumer cross-checks server policy.
  - AN-F23: right-stick look in ConcordiaPlayer via
    GamepadLook.LookDelta + persisted settings behind
    cf.input.gamepadLook (InputSystem path; flag-off mouse legacy).
  - SY-C14: HUD TargetBar fill via EnemyHealthBar.Fraction with
    real dummy hp/maxHp behind cf.hud.enemyHealthBars.

## Defect 2 — probe claim recount

Parsed every descriptor lambda. Phase1–4 basis 183 =
**112 method-invoke + 1 construct-property (SY-C22) +
56 descriptor-const + 14 library** (re-audit's "113 invoke" =
112 + construct; const reads never invoked behaviour).
Pass 2 adds Phase5 6 descriptors (3 method / 1 construct /
1 const / 1 library): **189 = 115/2/57/15**.

- Explicit `ProbeKind` on every descriptor (KindOf/ConsumerOf in
  ConcordiaAuraComposition.Kinds.cs); OnHello runs only
  method/construct, stores every result in LastProbeResults,
  counts const/library as listed; HUD line names the split.
- Const mirrors expose no method to upgrade to; each is
  reclassified descriptor-const with named consumer + reason in
  `docs/concordia/CLIENT-ADOPTION-INVENTORY.csv` (189 rows:
  ticket/type/flag/kind/consumer/catalog_system/reason).
  Unexplained const probes = 0. CI-03/CI-04 const mirrors are
  consumed by real panels + catalog ops; the rest render as
  descriptor data in the generic panel, behaviour via catalog op
  where registered (113 of 189 descriptors are catalogued).
- Phase header claim language corrected; phase6 pin header too.

## Defect 3 — thin-done + sweep

Catalog **125 → 136** (`server/lib/concordia-integration-phase5.js`,
11 systems): hub-vendors (CI-03), creator-storefronts (CI-04),
enemy-health-bar (SY-C14), interior-grammar (CP-INT-01),
ruins-settlements (CP-W12), hollow-warden (SY-C32),
containers (SY-G08), forge-panel (SY-G09), spellcasting (SY-C37),
hub-metro (WF-W02), crime-heat (AD-A27; entity forced ctx.userId).
SY-06 stays library (asset pipeline, meshes honest-missing).
Vendor catalog/quote exported from routes/npc-shop.js reusing
NPC_SHOPS + priceModulator math; storefront buyer/price server-side.

B6–B16 sweep (structural, exact): done 144 = **98 catalog +
46 descriptor-only (30 method-invoke / 6 descriptor-const /
10 library, each named consumer in inventory) + 0 neither**.
The six previously descriptor-less tickets now have descriptors +
catalog rows (SY-06 library descriptor).

Relabelled done → partial (14), exact remainder in status row:
AN-F23 (PlayMode feel + AN-F21 editor), SY-C02 (in-game PlayMode),
SY-C14 (render/PlayMode), SY-G05 (literal online GET), SY-C36
(PlayMode fire), CP-INT-01 (scene placement), CP-W12 (placement),
SY-C32 (render/anim), SY-W34 (in-game/render), CP-W20 (waystone
substrate + entry/render), SY-06 (meshes absent), PF-06 (heap
unmeasured), MU-M10 (Unity two-client leg), SY-03 (runtime
re-verify). Wiring landed for every one that is headless-possible;
partial is about the literal acceptance remainder, not missing code.

## Tests (exact, deps symlink method disclosed + removed)

- Pass 2 pin `scripts/concordia/pass2-client-adoption.test.mjs`
  6/6 (fail-before 6/6 against 6b6eccecf4): client shape vs
  dispatch contract both sides, spoof-strip (crime-heat entity =
  authenticated user), flag parity 230, catalog 136, inventory
  recount, consumer/panel/gamepad/healthbar wiring.
- Integration phase1–6 + consumer + pass2 pin: **50/50**
  (baseline 44/44 + 6 new).
- Scripts full: **922/925** (baseline 916/919 + 6 new; same 3
  P0-29 freeze sparse failures, pre-existing).
- Server touched (consumer, matrix, hub-vendors, storefronts,
  unity-hello-flags, npc-shop-scarcity, creative-marketplace
  buyer-authz, godot-gateway): **43/43**. Broader concordia-*
  server set: 202/203, sole failure sparse-missing
  VolumeFog.shader in visual-fidelity test (pre-existing).
- Greps over Pass 2 diff: secrets 0, binary/Mixamo 0, nonzero
  ccMoved/moneyMoved 0, deletions 0 files, stub/TODO 0.

## Commits (5 units + this handoff)

1. 122e88ec70 U1 transport + master flag parity 230
2. d35859d407 U2 consumers + generic panel + descriptor kinds
3. f4087f0685 U3 server catalog phase5 125→136
4. c822b5c6d5 U4 inventory 189 + contract pin + claim language
5. 0a826537be U5 sweep + relabel pins (checkpoint; suites above)

Patch: `concordia-pass2.patch` (6b6eccecf4..HEAD at handoff time).
BATCHES-status.csv updated beside wt (203/66/1).

## Remaining remainders (grouped, one line each)

- Runner: C# compile + EditMode/PlayMode never run; one runner
  session before merging C#-heavy ranges; client path unproven live.
- Editor: 56 editor-bound tickets untouched (Ramaj seat); panel/HUD
  look-feel, scene placement, shot judgements owed there.
- Flag enablement: everything default OFF incl. cf.net.systemClient;
  enabling any flag is Ramaj's call, money stays off until his ruling.
- Content: SY-01 recipes/parts/components, raids/dungeons 2/4,
  companions, locales, CP-03 slices, ambient beds, vehicle/creature
  meshes, road connectivity, hub→Sere bridge, gate node — honest-empty.
- Substrates: server-truth producers, party record, DB persistence
  adapters, mana pool persistence, waystone attunement feed,
  anti-cheat enforce/token issuance, PF-05 header emission.
- Decisions: Q2 asset store, Q4 licence, Q5/Q6 currency/provenance,
  Q8 Meshy, Q9 animation, Q11 gore, Q12a WorldLaw, Q14, Q16, Q17,
  Q19, Q20, P0-14 ack divergence, GATE-6 judgement, coin fees.
- Landing: flag-off cadence, one range per PR, concept/evidence in
  PR, price-0 change named, GATE-6 not claimed, C# uncompiled stated.

Ready for independent re-audit: same sample + client-path trace
(ConcordClient.SystemRunAwait → gateway concordia:system →
dispatchConcordiaSystem → phase5 ops → consumers/panel lines).
