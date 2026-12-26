# Backup delta classification (P0-17)

Source: `apps/concordia-living-world/unity-client/.Aura/BACKUP_DELTA_REPORT.md`
(backup `51908c2565` vs `aura/gameplay` `60b7ab9f8c`, diffed 2026-12-03).
Verified headless 2026-12-24 by `scripts/concordia/p0-17-backup-delta.test.mjs`:
**250 files, 0 unassigned** — P0-05 rail (Mixamo) 224 · DROP 18 ·
L7 follow-up 1 · L9 4 · L10 1 · L11 2.

## Landed / settled without a call

- **224 Mixamo files** → the P0-05 rail. Settled in Batch 2: metadata
  manifest + dossier (`docs/concordia/MIXAMO_CLIPS.md`); raw files never
  enter git.
- **18 DROP** files, each with its reason in the report (generated
  outputs, superseded duplicates, regenerable captures, tooling
  artefacts). Nothing to land.

## RAMAJ CALL — isolated, NOT LANDED by this batch

Each item below is a land-or-drop decision for Ramaj. This batch decided
none of them and took no backup content over the in-tree files.

| Slice | Files | State in tree today | The call |
|---|---|---|---|
| L9 NPC life + presence | `Scripts/ModularPerson.cs`, `Scripts/NpcLife.cs`, `Scripts/StreamNpcPresence.cs`, `Scripts/StreamNpcSim.cs` (all modified in backup vs `aura/gameplay`) | In-tree variants exist (landed via other slices) | Take the backup variants, keep in-tree, or merge per file? |
| L10 hub scene | `Scenes/ConcordiaHub.unity` | Scene merges are Unity-side work, never text-landed (editor seat) | Reconcile in the editor, or drop the backup scene? proof-blocked-editor until then |
| L11 render settings | `Settings/URP-Renderer.asset`, `UniversalRenderPipelineGlobalSettings.asset` | Global settings asset exists in tree; renderer asset not in this sparse checkout | Take backup render settings or keep current? Visual call — editor proof either way |
| HubResidents variant | `Scripts/HubResidents.cs` (backup differs from landed L7 file by 66 diff lines) | In-tree L7 variant wired in Batch 1 (P0-15, `cf.net.livingHub` kill-switch) | Reconcile backup variant into the landed file, or drop it? |

Until Ramaj calls each one, the in-tree state stands unchanged and the
backup remains the record of the alternative.
