# Concordia Pass 2 — independent re-audit 2 (client adoption)

Ramaj loop order: another pass until top notch; parent promised re-audit
same sample + client-path trace, send back if material thinning.
Read-only on code; nothing fixed/committed/pushed. Worktree left clean
at `0a826537be`; deps symlink used for test runs and removed.
Scratch: `~/workspace/concordia-b1/re-audit-2/probe.mjs`.

## Verdict first, plain

**Send back — named defects, small fix list. Transport is real;
consumer reachability is the new thinning. Not top-notch yet.**

Pass 2 genuinely closed the probe-only defect at the transport layer:
Unity now sends `concordia:system`/`concordia:systems` over the existing
ConcordClient socket, correlated, flag-gated, identity-free payload,
server refusals verbatim, catalog 136 executed clean. Bookkeeping
re-derives exact everywhere I recomputed it (below).

But tracing call sites code-first: **half the claimed consumers are
unreachable in game.** `TrackQuest`, `ReportQuest`, `CombatStrike`,
`ClassifyRest` have zero call sites outside their own file (grep over
apps+scripts: only a comment mentions ClassifyRest). Vendor/storefront
panel system methods (`RefreshViaSystem`/`QuoteViaSystem`/
`RecordIntentViaSystem`) are likewise uncalled, and neither panel has
an `OnGUI` — they are model classes. The generic
`ConcordiaSystemPanel` is added by EnsurePanels but its `Visible`
flag is never set true anywhere in code and its GUID appears in no
scene/prefab — the panel that supposedly renders catalog, descriptors
and invoke results cannot be opened by a player. Vendor/Storefront/
Quest/Combat/Rest/Player lines are written to model properties that
nothing renders; only ConnectionLine + SystemLine reach the HUD.
What actually runs in game today (flags on): hello → catalog fetch +
vendor/storefront/quest-journal fetch into unrendered model lines +
LastResult in HUD debug line; connection HUD; gamepad look; health
bar; REST retry loop. That is real but thinner than "consumers
responses applied HUD/panel" as claimed.

Second material item: **done labels still violate the documented
convention outside the old sample.** Same-49 sample is now clean
(0/8 sampled done thin, down 30/38 → 9/17 → 0/8 — relabel-driven,
honest). But a fresh seeded B6–B16 done sample (seed 20261226, n=12)
repeats the pattern: strict acceptance-core met headless ~3/12
(SY-G04, SY-09, AD-A16 arguable); clear relabel candidates under the
builder's own convention: CI-G15 (acceptance "online trade changes
the server wallet", status row itself says "CI-02 data only"),
AN-09 (10 emotes in a wheel, coverage ≥60%), MA-03 (character
shader masks, wound bands follow hp — same render core that
relabelled SY-C14), SY-C35 (online loot:dropped → bag), AR-12
(acceptance is literally an EditMode test). AU-W31/AD-A28/SY-C31/
SY-G14 are derivation-vs-render ambiguous. The 14 relabels were
exact; the sweep that produced them was structural, not an
acceptance-core sweep of all 203 done. Either sweep all done rows
against the convention or narrow the convention in writing.

## Send-back fix list (small, headless)

1. **Reachability wiring:** a real toggle/key for
   ConcordiaSystemPanel.Visible; OnGUI (or HUD lines) rendering
   Vendor/Storefront/Quest/Combat/Player lines; call sites from
   real gameplay paths for VendorQuote/RecordIntent (panel buttons),
   TrackQuest/ReportQuest (quest event/report path — autosave
   trigger inside ReportQuest is real code, currently unreachable),
   CombatStrike (player attack path), ClassifyRest (ConcordRest
   result path) — or relabel those consumers probe/model-only in
   handoff + inventory. Pin must assert call sites exist outside
   the consumer file, not just field names inside it (current
   pass2 pin is string-presence; it passed while consumers were
   uncalled — pin-strength defect).
2. **Convention sweep:** every done-headless row checked against
   documented convention; relabel CI-G15/AN-09/MA-03/SY-C35/AR-12
   class or publish the narrower reading that keeps them done.
3. **Server master-flag enforcement:** gateway dispatch enforces
   per-system flag only; `cf.net.systemClient` is client-enforced.
   A modified client can dispatch any system whose per-system env
   flag is on while master is off. Enforce master in gateway/
   consumer or document client-only gating as accepted. (Per-system
   defaults all off, so no live exposure today.)
4. Minor: HUD debug line now always appends SystemLine
   ("systems catalog not fetched · no system call yet") even
   flag-off — legacy HUD text changed; gate it or name it.

None of this blocks landing flag-off in cadence. All of it blocks
"top notch / client adoption complete".

## Systematic re-derivation

| Claim | Result |
|---|---|
| Head 0a826537be stacked 6b6eccecf4, 5 commits, 33 files +1926/−81, deletions 0 | Verified exact (log/diff/name-status; 0 deleted files) |
| Main 854033d3a8 unmoved = merge-base, zero overlap | Verified ls-remote at audit; merge-base = main, conflict prediction none today |
| Patch concordia-pass2.patch | Byte-identical to `git diff 6b6eccecf4..HEAD` (164,105 B both), reverse-apply check clean |
| Greps secrets/binary/Mixamo/money | Verified 0/0/0/0 over pass-2 diff added lines + filenames |
| Flags parity 230, only locomotion+livingHub true, master OFF | Verified independently 4 ways: hello 230 = env 230 = C# consts 230 = C# defaults 230, sets equal, default mismatches 0, true = cf.anim.locomotionPolish + cf.net.livingHub, NetSystemClient false both sides |
| Transport: existing socket, correlation, timeout, disconnect no_gateway, orphan named | Verified code-read: SystemRunAwait/SystemsCatalogAwait on ConcordClient, SendEvt concordia:system(s), _systemWait by requestId, Task.WhenAny timeout → local timeout, MarkDisconnected fails pending as no_gateway, orphan → LastSystemReason orphan_result. Flag-off (master or per-system) returns local flag_off before SendEvt — nothing sent, traced all call sites. Empty systemFlag bypasses per-system check; all in-tree callers pass a flag (consumers constants/literal, InvokeCatalog entry.flag) |
| Payload no identity; gateway injects user; spoof strip | Verified: BuildSystemDataJson keys exactly system/action/worldId/requestId/input; gateway userId = client.userId never payload; executed crime-heat event/state with entityId/userId/buyerId=victim → entityId u1 forced. Storefront recordIntent buyer = ctx.userId, price server lookup, ccMoved 0 (code-read; no-db refusal executed) |
| Refusals verbatim / local ok:false | Verified executed: unknown_system/unknown_action/auth_required/flag_off exact; local bodies ok:false + "local":true; ParseResult keeps server reason |
| Catalog 125→136, +11 named | Verified executed: 136 unique ids/flags/tickets; flag-off refusal 136/136; +11 representative flag-on ops run (hub-vendors ok, storefront db_unavailable honest, health-bar fraction 0.5, interior no-rooms honest-empty, ruins service unmapped named, warden registry, containers create, forge empty honest, spellcasting invalid row named, hub-metro derive ok from layout of record, crime-heat forced). Flag-on first-action sweep all 136: 60 ok / 76 named refusal / 0 system_failed. Money guard unchanged (consumer) |
| Probe recount 189 = 115/2/57/15, unexplained const 0 | Verified with nuance: independent lambda parse of 189 descriptors (unique tickets/types, inventory set identical) gives const 57 exact, library 15 exact; 8 construct+call lambdas (SY-C06/C02/C10, MA-08, SY-C05, AD-A13, SY-G01/G06) labelled method-invoke — they do call methods, defensible, but construct-property is 10 by construction vs 2 labelled. KindOf is a hardcoded ticket set, not runtime lambda parsing — drift risk if descriptors change. Const consumers: 55/57 generic "ConcordiaSystemPanel descriptor display" + CI-03/CI-04 panels; 45/57 const have catalog op, 12 do not (AN-02, CP-W21, WF-W24, SY-C28, AD-06, SY-C34, AD-A17, MU-M05/M06/M04, CP-11, CP-12). "Unexplained 0" true as labelled; credible only once panel is reachable (fix 1) |
| OnHello only method/construct, stores results, HUD split | Verified code-read: library/const counted+listed never run, flag-off skipped, results in LastProbeResults, failures stored named, LastSnapshotLine names split. Results rendered only via unreachable panel + count line in HUD |
| B6–B16 sweep done144 = 98 catalog + 46 descriptor-only + 0 neither | Verified exact on pre-relabel basis (144 = current done133 + 11 relabelled in B6–B16): 98 catalog, 46 descriptor-only (30 method/6 const/10 library), 0 neither. Current B6–B16 done133 = 91 catalog + 42 descriptor-only |
| Relabels 14, exact remainders in-row | Verified: all 14 partial-headless, remainder text present per row (PlayMode/render/online/scene/substrate/mesh/heap/two-client/runtime). Convention documented in handoff verbatim |
| Status 203/66/1 = 270, unique, editor-empty, hashes ancestry | Verified: Counter exact, 270 unique, sample/editor intersection empty by construction of set, all 270 status hashes in HEAD ancestry (0 stale) |
| Tests: pass2 pin 6/6, integration 50/50, scripts 922/925, server 43/43, broader 202/203 | Verified rerun exact (deps symlink, removed, tree clean): pass2+phase1–6 = 47, + consumer 3 = 50/50; scripts 922/925, 3 fails freeze-sparse ENOENT; server touched 8 files 43/43; broader concordia-* 202/203 sole fail VolumeFog.shader ENOENT — file exists in HEAD tree, absent only via sparse checkout, pre-existing method artefact verified |
| Pin fail-before 6/6 vs 6b6eccecf4 | Spot-verified method: parent tree has no ConcordiaSystemClient.cs / CLIENT-ADOPTION-INVENTORY.csv / systemClient flag (grep 0), catalog was 125, flags 229 — pin assertions necessarily fail there. Not re-executed against parent checkout |
| GATE-6 not claimed, C# uncompiled | Verified: no GATE-6 pass claim in handoff/status (partial); C# compile/EditMode/PlayMode never run — boundary explicit, runner owed before C#-heavy merge |

## Same-49 sample, now

- Met + done (8): CI-01, CP-01, CP-06, P0-21, P0-22, P0-23, CI-17,
  MU-06 — unchanged.
- Formerly thin → partial (16): unchanged partial, remainders named.
- Formerly thin-done (9): **all 9 now partial** (AN-F23, SY-C14,
  SY-G05, SY-C36, CP-INT-01, SY-W34, SY-C32, CP-W20, SY-C02) with
  pass-2 wiring + exact remainder in-row.
- Formerly not-met (5) + partials (11): still partial-correct.
- **Thinning inside sampled done: 30/38 (79%) → 9/17 (53%) → 0/8.**
  Same sample, same basis. Improvement is relabel honesty, not new
  acceptance proof — and fresh sample (above) shows the convention
  has not been swept across all 203 done.

## Consumer classification (code-first)

| Consumer | Verdict | Evidence |
|---|---|---|
| Transport + catalog fetch | **Real** | Existing socket, correlation/timeout/disconnect/orphan, hello fetch, CatalogLine + LastResult in HUD debug |
| Connection HUD | **Real** | ConnectionLine rendered in ConcordiaHUD + panel; real socket/hello state |
| Gamepad look AN-F23 | **Real** (partial label correct) | Player look path calls GamepadLook.LookDelta, settings persisted, flag-off mouse legacy; feel PlayMode owed |
| Health bar SY-C14 | **Real** (partial correct) | HUD TargetBar Fraction(real hp/maxHp), dummy maxHp added; render proof owed. Note flag-off path also changed 80f→maxHp (same value today) |
| REST retry SY-G05 | **Real loop, thin classify** | ConcordRest retry loop live behind flag; ClassifyRest consumer uncalled |
| Vendor CI-03 | **Thin** | Hello fetch into unrendered VendorLine/Raw; QuoteViaSystem/RefreshViaSystem uncalled; panel no OnGUI; Sparks debit REST unchanged (verified code) |
| Storefront CI-04 | **Thin** | Hello list fetch into unrendered line; RecordIntentViaSystem uncalled; panel no OnGUI; server record-only/price-lookup/no-buyer-identity verified |
| Quest journal | **Thin** | Hello fetch into unrendered QuestLine/Raw |
| Quest tracker/report + autosave | **Probe/model** | TrackQuest/ReportQuest zero call sites; QuestSync.OnAck→Autosave.NotifyQuestStep real but unreachable |
| Combat swing/ack | **Probe/model** | CombatStrike zero call sites; ack-not-applied P0-14 labelling honest in code |
| Player/reconnect line | **Thin** | RefreshPlayerLine from real hello/ack state; PlayerLine rendered nowhere |
| Generic system panel | **Probe (unreachable)** | Invoke/render code real IMGUI, but Visible never set, GUID in no scene; descriptor list + InvokeDescriptor unreachable in game |
| Descriptor probes | **Probe, honestly labelled** | OnHello runs method/construct, stores results, HUD count split; const/library listed only |

## Landing recommendation

Land flag-off in cadence if Ramaj wants momentum — transport,
catalog phase5, flags, inventory are safe and exact. Do not call
client adoption complete or top-notch until fix list 1–3 lands and
a runner/EditMode session compiles the C#. Next pass is small:
reachability wiring + pin that asserts call sites, convention
sweep over 203 done, server master-flag enforcement. Then re-audit
consumer reachability only — bookkeeping does not need re-proving.
