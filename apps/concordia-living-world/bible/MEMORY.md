# MEMORY

**Status:** PARTIAL on the server · MISSING in the clients' NPC loop  
**Authority:** Concord  
**Source:** `server/lib/npc-records.js`, `consequence-apply.js`, `npc-memory.js`

## LIVE

Every written character has one identity (`world_npcs.npc_emergent_id`) and one record of their life in the library (`concordia_life:<id>`). What players do to them goes into `world_consequences`; when those are applied, the character remembers it in `npc_memories`, where it fades unless it mattered, and anything of importance 0.6 or more is added to their record, twenty moments at most.

## TARGET

Working / episodic / semantic / procedural / relational / failure / social / faction / player / world / DHTP. Event → salience → appraisal → verify → promote → compress.

## Gap

Applying consequences is a world job, and the world jobs are still switched off on the live site. No client reads the record yet. Dialogue history is not memory. Do not store chat logs and call it episodic.
