# Graph (The Star Chart): folded lenses

The Graph product sheet will absorb this section when it is written. Rooms today: The sky (with the Survey) and the Chart room (your maps and mind maps).

## Folded lenses

### entity (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Build an entity graph: nodes, edges and typed attributes (`graph-get`, `node-create`, `node-update`, `node-delete`, `edge-create`, `edge-delete`) | Chart room, Your maps (entity's store merges into the graph maps, so there is one graph store) |
| Entity types with rules, and checking an entity against its type (`schema-list`, `schema-save`, `schema-delete`, `attributeValidation`) | Chart room, Types panel (new) |
| Where each attribute came from and when (`provenance-report`) | Chart room, node inspector, Sources tab |
| Find likely duplicates by name similarity (`entityResolution`), then merge or split them (`node-merge`, `node-split`) | Chart room, Find duplicates panel; split sits beside the existing merge |
| Search Wikidata and import an entity with its links (`import-wikidata`, the Wikidata search panel) | Chart room, Import, From Wikidata |
| Centrality, cycles and connected parts of a graph (`relationshipGraph`) | The sky, Survey (alongside `graphMetrics`) |

Dropped: `path-find` and `import-bulk` (the Chart room's "How are these connected?" and `map-import` already do these); the Registry tab (a screen over worldmodel's macros plus the swarm terminal: the world model goes with worldmodel to Sim, and `terminal`, `terminal_approve`, `terminal_pending` go to an operator page); the Minds tab (Concord's own qualia entities: Mind of Concord); the Agents tab (research agent status and spawning: Agents).
