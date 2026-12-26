# CP-02 canon sync — report (2026-12-24)

Tool: `scripts/concordia/canon-sync.mjs` (report by default, `--write`
applies). Pin: `scripts/concordia/cp-02-canon-sync.test.mjs`.
Acceptance re-read: "quest_audit.py reports 0 missing; byte-identity
test". Result: **41/41 quest sources present in Canon, byte-identical,
0 missing, 0 stale.**

## Synced (byte-identical copies from content/, the quest source)

7 hub files: consolidation-stake, faction-quests, first_cycle_phase_d,
kael-torchlight, main-arc, southern-arc-mystery,
the-handshake-revelation; plus sere/quests/main-arc (Sere had no Canon
quests folder; created). No quest content invented — real files copied.

## Union-merged

`Canon/concordia-hub/npcs.json`: `relationships` added from content for
lord_curator_asbir_thelane, elder_mira_lattice, scribe_isa_velt (the
only content-side fields Canon lacked). Diff is exactly those 3 blocks.

## Drift reported, Canon kept (bidirectional — blind overwrite would destroy data)

- `concordia-hub/factions.json`: Canon-only `controlled_districts` on
  4 factions (kept); conflicts in `description` (4) and `rivalries` (2)
  — Canon text kept, content text differs. **Human call owed:** which
  description/rivalries set is canon; then sync the loser.
- `tunya/countries.json`: Canon carries placed capital/anchor
  coordinates + `territory_radius` on all 12; content anchors are 0,0
  placeholders. Canon kept whole. Content-side backfill owed if content
  is to become source of truth for countries.
- All other shared files (factions/npcs/countries/creatures/lore across
  10 lands) are byte-identical already.

Re-run `node scripts/concordia/canon-sync.mjs` any time; it reports
drift by field name and never overwrites a conflict.
