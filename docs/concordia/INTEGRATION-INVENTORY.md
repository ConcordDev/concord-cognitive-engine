# Concordia integration inventory (Phase 0, 2026-12-24)

Basis: added files vs main `854033d3a8`, head `fbd1ae2b93` before this pass.
Server orphan = added `server/lib/*.js` referenced by no other production
server file (tests/scripts excluded). C# orphan = added Aura class referenced
by no non-test C# outside its own file. Re-derived counts match the
double-check: **141 server modules, 183 C# classes, 324 total**.

Classification counts: {('csharp-class', 'wire-to-consumer'): 169, ('server-module', 'wire-to-consumer'): 125, ('csharp-class', 'library-by-design'): 14, ('server-module', 'library-by-design'): 14, ('server-module', 'test-only'): 2}.
Phase counts: {(1, 'csharp-class'): 62, (1, 'server-module'): 39, (2, 'csharp-class'): 31, (2, 'server-module'): 26, (3, 'csharp-class'): 70, (3, 'server-module'): 61, (4, 'csharp-class'): 20, (4, 'server-module'): 15}.

Consumer contract: server systems are dispatched only through the
authenticated gateway/domain `concordia:system` consumer
(`server/lib/concordia-system-consumer.js`), flag-gated default OFF,
authenticated userId injected, worldId explicit, CC/money movement guarded.
C# systems are probed only through `ConcordiaAuraComposition`, consumed on
ConcordClient hello and shown on the HUD debug line; Vendor/Storefront
panels are AddComponent-wired from ConcordiaHUD.Awake behind their flags.
Registry/catalog listing alone is not counted as integration: each wired
system needs an operation/probe that executes module/class behaviour and a
consumer-path pin.

Price-0 note (CI-04 defect closure): `publishArtifact` accepting price 0 is
the standing free-listing rule, not a money path. It is pinned by
`server/tests/concordia-storefronts.test.js` ("CI-04 price-0 free listing
publishes and records free licence intent"); paid settlement still refuses
price-0 and money remains off / CC record-only. Claude should see this as a
named behaviour change in review, not a hidden flag-off change.

Full row-level inventory: `INTEGRATION-INVENTORY.csv` (324 rows). Every row
is wire-to-consumer, library-by-design with future consumer + reason, or
test-only. Unexplained orphans at inventory time: 0 by classification;
orphan *references* close only as phases land their consumers.
