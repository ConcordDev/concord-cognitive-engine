# Batch 5 log — Combat core B + mature core (20 tickets), LOCAL HELD

Stacked on B4 head b000be5307, branch local/concordia-b1-held-20261224
(~/workspace/concordia-b1/wt). Main 8bbb02b6a7 at start AND end
(ls-remote verified both) — no rebase needed. One commit per ticket.
All new flags default OFF both sides (C# ConcordiaFlags + server hello
+ env override), flag-off pinned in each ticket's test. Pre-existing
trues untouched (cf.anim.locomotionPolish, cf.net.livingHub kill-switch).
Money off; CC record-only (no money code touched). No push/PR/merge/
deploy/live DB/external/spend. No binary/secrets/raw Mixamo/deletions
in diff (125 files, all .js/.mjs/.cs/.meta, +2830/-5).

Proof: every ticket pin fail-before (lib absent) / pass-after.
B5 pins together 41/41. Server unity-hello-flags 3/3 (Godot hello
still byte-identical; matureEligible rides Unity hello only).
Touched-area regressions: combat-state-netcode + godot-gateway +
unity-gateway + unity-gateway-auth 47/47. scripts/concordia suite
254/257 — 3 fails are the same pre-existing P0-29 freeze sparse-
worktree artifacts named in B4 (R3F/Godot trees absent), untouched.
Pre-existing godot-gateway-integration 43 fails (B4-named) not re-run;
gateway files touched here are covered by the 47/47 above.
C#: no Unity/dotnet on VM — all C# compile/EditMode proof-blocked-runner
(20 new EditMode test files, structural mirrors only).

Wired into live paths (flag-gated, flag off = legacy exact):
- SY-C18 validateHit opt-in `court` arg (absent = legacy; checked
  before SY-C02 swing dedupe). Byte-copy control: b000be5307
  combat-netcode.js contains no court check (grep 0) — refusal was
  genuinely absent, Flower Law existed only in world-field/canon.
- MA-01 hello: gateway opt-in getHelloExtras (absent provider =
  hello byte-identical, Godot mount unchanged); Unity mount advertises
  matureEligible from deps.getAccountShape sync provider, absent
  provider/data = false. Control: b000be5307 has no getHelloExtras /
  matureEligible (grep 0/0).
Everything else is pure server model + C# mirror awaiting
editor/runner adoption. Substrate reused, not reinvented:
telegraph-peril (C09), combat-impact poise (C10), impact-feel
SEVERITY_FEEL (C11), SY-C01 resolver (C12/C25 shape), SY-C06 stamina
(C07/C16), loadout inventory shape (C05), event-shapes (C14/C15/C21),
age-gate + migration-335 date_of_birth (MA-01), content-moderation
REPORT_CATEGORIES (MA-08), world-field flowerLaw (C18).

Per ticket (hash, result):
1. SY-C05 f43a8d3697 done-headless — weapon-switch state machine over
   real player_inventory shape (owned/weapon_class/handedness enforced,
   two-hand clears hands, cancel keeps old). Duration tuning-pending.
   SY-C04 editor dep labelled. cf.combat.weaponSwitch off.
2. SY-C07 2d1f6a92c2 done-headless — frontal-arc math (wrap-safe,
   boundary inclusive, unknown geometry unblocked) + SY-C06 stamina
   drain/guard-break. Arc 70°/chip 0.1 tuning-pending (HitResolver has
   no arc number). cf.combat.blockArc off.
3. SY-C08 8fa05a10d3 done-headless — parry window + single-use riposte
   token, idempotent judge/consume replay, owner/expiry enforced.
   Windows tuning-pending. cf.combat.parry off.
4. SY-C09 66760bfec4 done-headless — peril timing over telegraph-peril
   substrate; perfect-dodge tight window; wrong/mistimed/light never
   negated. Windows tuning-pending. cf.combat.perilCounters off.
5. SY-C10 967c67ae15 done-headless — poise accumulation/decay over
   combat-impact poiseBudget (BASE_POISE 13 imported); stagger resets.
   Decay tuning-pending. cf.combat.poise off.
6. SY-C11 49549de03c done-headless — hitstop from impact-feel
   SEVERITY_FEEL, kill floors knockdown; reduced-motion zeroes shake
   (AN-F22) + scales hitstop (proposal). cf.feel.hitstop off.
7. SY-C12 e74557d503 done-headless — lock-on persistence/break rules
   over SY-C01 (break band wider than acquire = hysteresis, LOS grace,
   cycle). Thresholds tuning-pending. AN-F21 camera dep labelled.
   cf.combat.lockOn off.
8. SY-C13 74fcec5568 done-headless — soft aim assist cosine/range
   falloff, never overshoots, disable/strength-0 exactly zero.
   Cone/pull tuning-pending. cf.combat.aimAssist off.
9. SY-C14 be860543e9 done-headless — enemy health bars from server
   hp/maxHp only; missing hides named, hp never invented; ghost from
   previous server value. cf.hud.enemyHealthBars off.
10. SY-C15 d875cc6061 done-headless — damage numbers aggregate real
    combat:hit-shaped events (per-victim window merge; interleaving bug
    caught by pin and fixed), accessibility toggle, reduced-motion
    static. Window tuning-pending. cf.hud.damageNumbers off.
11. SY-C16 4a5c0edfde done-headless — vitals from server hp + SY-C06
    stamina; missing = null + named reason. Editor HUD look labelled.
    cf.hud.playerVitals off.
12. SY-C18 4c8a51c413 done-headless — Court refusal regression (above).
    Arena exception caller-asserted: no arena geometry in tree, labelled.
    cf.combat.courtRefusal off.
13. SY-C20 df6ae2e992 done-headless — stable hostile ids, deterministic
    SHA-256 world+spawnKey+archetype, tamper-detected persistence.
    Play proof proof-blocked-runner. cf.combat.stableHostileIds off.
14. SY-C21 b5f355ec5e done-headless — combat:hit/kill + npc:attack
    consumer, shape validation, dedupe (eventId/derived), ack recorded
    NOT applied per P0-14 divergence (Ramaj call). cf.combat.eventConsumer off.
15. SY-C22 998757c3cf done-headless — archetype registry from real
    world_npcs/creature rows; stats row-sourced only, absent = null +
    tuningPending, conflicts recorded. Editor placement labelled.
    cf.combat.archetypes off.
16. SY-C23 a01465dad6 done-headless — attack-token pool per target,
    FIFO fairness, TTL expiry promotes waiter. Cap/TTL tuning-pending.
    cf.combat.attackTokens off.
17. SY-C25 86877e7348 done-headless — projectile sim server-authoritative
    (gravity 9.81, 80m citing ranged reach), segment-sphere vs SY-C01
    shape, earliest hit, friendly/dead/self/wide honest no-hit.
    cf.combat.projectiles off.
18. MA-01 5f1897e2ca done-headless — mature settings + matureEligible
    hello (above). Gore default "off" safest until Ramaj Q11; stored
    choice applies only eligible + cf.mature on; cf.mature stays OFF.
    Eligibility never inferred. proof-blocked-decision = Q11 only.
19. MA-11 08e0605872 done-headless — first-launch notice once per
    version, eligible+flag-on only, decline first-class/equal prominence,
    no re-prompt. cf.mature.notice off.
20. MA-08 e416cce532 done-headless — report/block/mute server records
    (TEST in-memory store; DB adapter is caller's), report pending for
    moderation queue, no outcome claimed, hourly rate limit; block
    enforces chat+presence, mute local+server chat-only.
    cf.social.reportBlockMute off.

Gates carried (none block B6 headless build): Ramaj Q11 gore default
(MA-01), P0-14 ack-applied divergence (SY-C21), GATE-1 target
consumers, Q19 signing, Q9 anim source; editor cross-lane SY-C04,
AN-F21, AN-F12/F13/F15 clips, SY-C16/C22 editor proof; runner EditMode
+ Play checks (C20) + all feel passes. Tuning-pending numbers across
C05/C07/C08/C09/C10/C11/C12/C13/C15/C16/C23/C25/MA-08 are proposals
for the feel pass, labelled in code, not canon.
