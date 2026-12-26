# CP-03 Grok slices — inventory (2026-12-24)

**Status: NOT FOUND on this VM — 0/24.** Plan home
`~/.zuko/grok-slices/out/S01…S24` does not exist here and no slice files
are tracked in the repo (only Grok mission docs under
`Generated/AssetCatalog/` and `Generated/NativeBible/`). Nothing was
invented to fill this: no Canon/<land>/grok/ files were created.

Importer ready: `scripts/concordia/grok-import.mjs`
(`node scripts/concordia/grok-import.mjs --from <dir>`), schema-validates
each slice (creatures/quests/npcs/politics arrays, entries need string
id/name, unknown categories named) and logs counts per slice. Tested
against labelled TEST fixtures in
`scripts/concordia/cp-03-grok-import.test.mjs`.

Slice homes (CONCORDIA_PLAN §6): S01–S02 hub, S03–S04 fantasy/Sundering,
S05–S06 tunya, S07–S08 sovereign-ruins, S09–S10 crime, S11–S12 cyber,
S13–S14 frontier, S15–S16 superhero/Dawn, S17–S18 lattice-crucible,
S19–S20 sere, S21 cross-world trade (hub), S22 companions (hub),
S23 raids (hub), S24 backstories (hub).

**Unblock:** Mac seat copies the real slice pack to a reachable path;
then CP-03 closes by running the importer and committing
Canon/<land>/grok/*.json. Downstream CP-04/CP-05/CP-11/CP-12 read these
counts — they stay blocked-named until the slices exist.
