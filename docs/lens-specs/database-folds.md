# Database: folded lenses

Database has no product sheet yet; when `docs/lens-specs/database-product-sheet.md` is written, it absorbs this file under "## Folded lenses".

Database's navigation today (`app/lenses/database/page.tsx`): the tabs Live Client, Query Editor, Table Browser, Schema Map, Designer, Indexes, Monitoring, History, Analysis and Projects.

## Folded lenses

### schema (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Saved schemas with automatic version numbers and history (`registryCreate`, `registryList`, `registryGet`, `registrySaveVersion`, `registryDelete`) | Designer, Saved schemas, each with its version history |
| Compare two versions with breaking changes marked, the evolution of fields over versions, and a migration script in SQL or JSON steps (`schemaDiff`, `schemaEvolution`, `migrationGenerate`) | Designer, Versions, next to the existing migration plan (`migrationPlan`) |
| Build a schema from JSON records or SQL DDL (`inferSchema`) | Designer, Import |
| Public schema repos on GitHub (JSON Schema, OpenAPI, Protobuf) as starting points (`SchemaRepos`) | Designer, Import, "Find a public schema" |
| Example records from a schema (`sampleGenerate`) | Table Browser, "Fill with sample rows" |
| Check a dataset against a saved schema, field by field (`conformanceCheck`) | Analysis, Conformance |

Dropped: `schemaValidate` (a weaker ad hoc check that `conformanceCheck` covers); `erDiagram` (the Schema Map's draggable ER canvas does the same job over the real datasets).
