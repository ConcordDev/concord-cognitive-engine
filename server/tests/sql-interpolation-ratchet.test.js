// server/tests/sql-interpolation-ratchet.test.js
//
// SQL-injection audit + ratchet for `db.prepare`/`db.exec` template literals
// that interpolate `${...}` (audited 2026-07-28).
//
// ─── THE AUDIT, AND ITS RESULT ──────────────────────────────────────────────
//
// The security dump flagged "db.prepare template interpolation (168 sites)" as
// an unwalked SAST class — the place SQL injection would actually live. Walked
// it: 204 runtime sites across 124 files (migrations/ excluded — they run at
// boot with no request data). Every one is SAFE. Values are bound with
//
// ─── A METHODOLOGY ERROR WORTH KEEPING ──────────────────────────────────────
//
// The first pass used a line-based `grep` and found "106 sites in 63 files",
// and a clean-looking audit was written up on that basis. It was wrong:
// `grep` matches per LINE, but `[^`]*` in a JS regex spans newlines, so every
// MULTI-LINE `db.prepare(`...\n...${x}...`)` template was invisible to it —
// 98 sites in 61 files, roughly half the real surface, silently unreviewed.
//
// The whole-file scanner below caught it only because it disagreed with the
// hand-built inventory and the mismatch was investigated instead of being
// treated as a broken test. If you extend this file, keep the scanner reading
// whole files; a line-oriented tool cannot see this construct at all.
//
// Values are consistently bound with
// `?`; only IDENTIFIERS (table/column names) and generated placeholder strings
// are interpolated, and each traces to a literal, a module constant, an
// allowlist, or a regex guard:
//
//   durable.js#paginatedQuery      PAGINATED_VALID_TABLES maps table -> Set of
//                                  valid columns; table, orderBy column,
//                                  orderBy DIRECTION, searchCols and every
//                                  filter KEY are all validated before use.
//   lib/training-consent.js        PLATFORM_TABLES allowlist on `table` plus
//                                  /^[a-zA-Z_][a-zA-Z0-9_]*$/ on `idCol`.
//   lib/world-snapshot.js          iterates the PER_WORLD_WRITE_TABLES constant.
//   domains/ar.js#dbStore          `table` is a parameter, but all four callers
//                                  pass string literals (ar_scenes, ...).
//   lib/combat/loadout.js          `col` is a ternary over two literals; `wornCol`
//                                  (2026-10-26) a ternary over three literals.
//   lib/npc-persona.js             table/cols come from a hardcoded `installs`
//                                  array; the user-supplied package supplies
//                                  only VALUES, which are bound with `?`.
//   lib/gear-durability.js         hasColumn() callers all pass literals.
//
// A scan for any interpolated identifier assigned from `req.` / `params.` /
// `input.` / `body.` / `query.` in the same file returned ZERO hits.
//
// So this file fixes nothing — there was nothing to fix. It exists so the
// finding does not have to be re-derived, and so the property cannot quietly
// stop being true.
//
// ─── WHY A RATCHET RATHER THAN A DETECTOR ───────────────────────────────────
//
// Deciding statically whether an interpolated identifier is attacker-reachable
// needs interprocedural taint analysis; a regex approximation would be
// false-positive noise, and a noisy gate is one people learn to ignore (see
// CLAUDE.md on the detector ratchet that cried wolf). Instead this pins the
// exact inventory: a NEW file introducing SQL interpolation, or a new site in
// an existing one, fails the test and forces a human to look at it.
//
// WHEN THIS FAILS: do not just bump the number. Open the new site and confirm
// the interpolated part is an identifier from a literal/constant/allowlist and
// that every VALUE is bound with `?`. Then update the count in the same commit
// — the same discipline this repo applies to doc-claim drift.
//
// Run: node --test server/tests/sql-interpolation-ratchet.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// Widened 2026-12-03 (scanner-widening premise, B2): the original pattern required the
// backtick immediately after the paren, so any statement formatted with the template on
// the next line was invisible to this guard — 59 sites across 40 files, all read in the
// premise pass and traced in the dated block below. `\s*` also covers the comment-free
// newline shape entire; a comment-tolerant variant was measured and adds zero.
const SQL_INTERP = /db\.(prepare|exec)\(\s*`[^`]*\$\{/g;

// Reviewed inventory: file -> number of interpolating db.prepare/exec sites.
// Every entry below was individually read and found to interpolate only
// identifiers from literals, constants, allowlists or regex-guarded input.
// ── Widened-scanner review 2026-12-03 (B2 premise pass over main 353702047ca8): the 59
// sites the widened scanner newly sees, each read in context. All interpolate only
// identifiers from literals/constants/allowlists/schema probes, fixed fragments, or
// "?"-count placeholder strings; every VALUE is bound. Per-file tracings sit at their
// entries below. Inventory total moves 301 -> 360.
const REVIEWED = {
  // economy/books-projection.js (2026-12-31, read): literal clause lists; user id and dates are bound.
  "economy/books-projection.js": 2,
  // economy/commercial-invoicing.js (2026-12-31, read): addColumn is called only in this file with literal table/column/type names.
  "economy/commercial-invoicing.js": 2,
  // economy/daily-money-check.js (2027-01-01, read): CREDIT_ROW_PREDICATE module constant; every value is bound.
  "economy/daily-money-check.js": 1,
  // economy/fee-split.js (2026-12-31, read): column name and type come from a literal list in the loop.
  "economy/fee-split.js": 1,
  // economy/recon-worker.js (2026-12-31, read): module constants (settlement event types, CREDIT_ROW_PREDICATE) and literal period/reversal clauses; every value is bound.
  "economy/recon-worker.js": 5,
  // economy/royalty-engine.js (2026-12-31, read): table name comes from a two-entry literal list.
  "economy/royalty-engine.js": 2,
  // economy/tax-center.js (2026-12-31, read): SET columns are literal keys passed by this file's own callers; values are bound.
  "economy/tax-center.js": 3,
  // economy/tax-summary.js (2026-12-31, read): CREDIT_ROW_PREDICATE module constant; user id and dates are bound.
  "economy/tax-summary.js": 1,
  // economy/treasury-ops.js (2026-12-31, read): literal clause lists; entity, account and dates are bound.
  "economy/treasury-ops.js": 3,
  // lib/asset-gen/organic/remote-3d.js (2026-12-31, read): table and column names are module constants.
  "lib/asset-gen/organic/remote-3d.js": 3,
  // lib/dtu-read-access.js (2026-12-31, read): column names come from PRAGMA table_info matched against a fixed list; ids are `?` runs.
  "lib/dtu-read-access.js": 4,
  // lib/expert-mode.js (2026-12-31, read): column names come from a fixed list checked against PRAGMA table_info; terms and domains are bound.
  "lib/expert-mode.js": 3,
  // lib/guardian/store.js (2026-12-31, read): SET columns are literal keys passed by this file's own callers; values are bound.
  "lib/guardian/store.js": 1,
  // lib/launch-protection.js (2026-12-31, read): two literal clauses (valid sign-up date, not an agent account); dates are bound.
  "lib/launch-protection.js": 3,
  // lib/reason-verify.js (2026-12-31, read): title expression is one of two literals.
  // lib/shared-computers.js (2027-01-01, read): PRAGMA/ALTER/DROP INDEX name only tables, columns and
  // indexes from the file's own TABLES/COLUMNS/INDEX_DEFS constants, or index names SQLite itself listed
  // for those tables. No request data reaches SQL text; every value is bound.
  "lib/shared-computers.js": 12,
  "lib/reason-verify.js": 1,
  // ── Reviewed 2026-12-26 (Database: GROUP BY on a copy).
  // lib/sql-copy-child.js (2) — table and column names are the member's own, so they are not from an
  // allowlist: each is double-quoted with inner quotes doubled, and the database is an empty in-memory
  // copy in a throwaway process that never opens Concord's file. Every value is bound.
  "lib/sql-copy-child.js": 2,
  // ── Reviewed 2026-12-22 (ConKay proving ground); no request data reaches SQL text.
  // lib/conkay/inhabit/spawn.js (3) — the SELECT adds only owner_id / spawned_by_user_id, two literals kept when
  // the schema probe finds them (reviewed 2026-12-26); UPDATE joins fixed "col = ?" literals gated by a schema probe;
  // INSERT names are the keys of a literal object filtered to real columns. Every value bound.
  "lib/conkay/inhabit/spawn.js": 3,
  // lib/conkay/nextgen/store.js (1) — `table` is RESOURCE_TABLES[type], a two-literal map; unknown types
  // return before the query; id bound.
  "lib/conkay/nextgen/store.js": 1,
  // lib/conkay/nextgen/turn-ledger.js (1) — `where` joins the literals "user_id = ?" / "design_id = ?";
  // both values and the limit are bound.
  "lib/conkay/nextgen/turn-ledger.js": 1,
  // domains/collab.js (2) — NEW to the inventory under the widened scanner (2026-12-03): `cols` is a ternary over two fixed column lists; the second site's fragment is ", archived_at" gated on a schema probe; ids bound.
  "domains/collab.js": 2,
  // domains/commonsense.js (1) — NEW under the widened scanner (2026-12-03): `columns` is the fixed base column names plus schema-probed optional columns (flagged / finding_at / exception_at literals); userId bound.
  "domains/commonsense.js": 1,
  // ── Reviewed 2026-11-19 (Auction House pass): sites that had landed unreviewed and
  // turned this ratchet red. Each traced to its source; none carries request data.
  // domains/fitness.js (1) — `table` iterates the literal pair ["dtu_store", "dtu_store_archive"].
  "domains/fitness.js": 1,
  // domains/move-builder.js (1) — duplicate-move INSERT: column names are the keys of a
  // row read back from `dtus` plus literal keys (id/title/bodyCol); values bound '?'.
  "domains/move-builder.js": 1,
  // economy/_batch-lookup.js (1) — NEW under the widened scanner (2026-12-03): cols/table/pkCol come from typed call sites under the module's stated contract, `placeholders` is "?" repeated, `where` a fixed fragment; values bound.
  "economy/_batch-lookup.js": 1,
  // economy/api-billing.js (1) — NEW under the widened scanner (2026-12-03): `col` is columnMap[category] with the literal "reads" fallback; cost, userId and month bound.
  "economy/api-billing.js": 1,
  // economy/marketplace-lens-service.js (1) — NEW under the widened scanner (2026-12-03): `placeholders` is "?" repeated over refs; the refs are bound.
  "economy/marketplace-lens-service.js": 1,
  // economy/reconciliation.js (1) — NEW under the widened scanner (2026-12-03): `placeholders` is "?" repeated over economy_ledger ids; the ids are bound.
  "economy/reconciliation.js": 1,
  // economy/stripe.js (2) — NEW under the widened scanner (2026-12-03): both sites are the withdrawal complete/reverse ledger updates; `placeholders` is "?" repeated over economy_ledger ids; the ids are bound.
  "economy/stripe.js": 2,
  // lib/chronicle/chronicle.js (2) — `kind` is sagaKindColumn(): the literal "type" or
  // "content_type" chosen from PRAGMA table_info; the INSERT's names are filtered by
  // cols.has(), i.e. real schema columns; values bound '?'.
  // (2026-12-03: one site since removed in code; count lowered 2 -> 1 to match.)
  // lib/chronicle/chronicle.js 1 -> 2 (2026-12-03, widened scanner): the multi-line form of the sagaKindColumn site traced above — `kind` is the PRAGMA-chosen literal column; values bound.
  "lib/chronicle/chronicle.js": 2,
  // lib/concord-code/lanes.js (1) — NEW under the widened scanner (2026-12-03): the fragment is the fixed literal "AND request_id = ?" gated on requestId's presence; userId/requestId bound in placeholder order.
  "lib/concord-code/lanes.js": 1,
  // lib/dtu-lens-routing.js (1) — NEW under the widened scanner (2026-12-03): the shape's kind/body columns are PRAGMA-derived names or the literal "NULL AS x"; the limit is bound.
  "lib/dtu-lens-routing.js": 1,
  // lib/idle-budget.js (2) — bump()'s `column` is OUTCOME_COLUMNS[cls], a frozen map of
  // three literal column names; idleSplit's `placeholders` is "?" repeated.
  "lib/idle-budget.js": 2,
  // Grown, same review: vault.js +1 (status IN over the `allowed` literal list, "?"
  // placeholders); cross-lens-discovery.js +1 (plan.kindCol, schema-derived literal);
  // mcp-tools.js +2 (shape.col()/kindCol: a column name only if PRAGMA lists it, else
  // "NULL AS x"; id placeholders "?"); player-mail.js +2 (starred/archived pick the
  // literal "unixepoch()" or "NULL"); world-vehicles.js +1 (sets of literal "col = ?").
  // lib/cockpit/run-store.js (2) — updateRun/updateStep interpolate `sets.join(", ")`, fragments built only from the
  // fixed RUN_COLS/STEP_COLS column maps and literals; every value is bound '?'.
  "lib/cockpit/run-store.js": 2,
  // embeddings.js (4) — the only identifier is the embedding table name:
  // PRIMARY_TABLE, or PRIMARY_TABLE + "__" + a model slug reduced to
  // [a-z0-9_] by tableForModel(), or a name read from sqlite_master filtered to
  // that prefix. dtu_id / embedding / created_at are bound '?'.
  "embeddings.js": 4,
  // lib/npc-gear.js (2) — NEW under the widened scanner (2026-12-03): both sites are "?"-placeholder IN lists; ids and the transfer amount are bound.
  "lib/npc-gear.js": 2,
  // lib/realm-overview.js (3) — NEW under the widened scanner (2026-12-03): `where` fragments are fixed-literal ternaries with args bound in order; `order` is a fixed candidate column intersected with PRAGMA columns, else "rowid".
  "lib/realm-overview.js": 3,
  // lib/sim-live.js (1) — NEW under the widened scanner (2026-12-03): `visibility`/`data` are dtuColumn-probed column names or the literal "NULL AS data"; the id is bound.
  "lib/sim-live.js": 1,
  // lib/user-memory.js (4) — listFacts interpolates `where.join(" AND ")` whose fragments are fixed literals pushed
  // by the function itself (user_id = ?, project_id = ?, status = ?, a LIKE pair), every value bound '?'; the three
  // purge statements interpolate `ph`, a string of "?,?,…" built from ids.length (no value ever reaches the SQL text).
  "lib/user-memory.js": 4,
  "domains/_dtu-recent-mine.js": 2,
  // domains/ar.js 5 -> 7 (2026-12-03): findRecordById / findRecordBySlug (the FIX-ar-004
  // targeted-lookup cure) interpolate only `table`; both callers pass literals
  // ("ar_scenes", "ar_publishes"), and the slug is bound as an escaped LIKE value.
  // domains/ar.js 7 -> 8 (2026-12-03, widened scanner): the dbStore INSERT — `table` from the same literal callers the guard test pins; all values bound '?'.
  "domains/ar.js": 8,
  "domains/companion.js": 1,
  "domains/creatures.js": 1,
  // domains/crisis.js 1 -> 2 (2026-12-03, widened scanner): `marks` is "?" repeated over declaredIds; the ids are bound.
  "domains/crisis.js": 2,
  // domains/dreams.js 1 -> 2 (2026-12-03, widened scanner): `placeholders` is "?" repeated over dtuIds; the ids are bound.
  "domains/dreams.js": 2,
  "domains/dtu-surface.js": 1,
  // domains/event-timeline.js 4 -> 14 (2026-12-31, read): WHERE lists are literal clauses with `?` values; channel/actor lists are `?` runs; world table/owner columns and the public status words are module constants.
  "domains/event-timeline.js": 14,
  "domains/foundry.js": 1,
  "domains/garage.js": 2,
  "domains/goddess.js": 2,
  // domains/hermes-memory.js (2) — both interpolate a fixed literal SQL
  // fragment `"AND memory_kind = ?"` (or "") chosen by a boolean gate;
  // memory_kind itself is allowlist-checked (MEMORY_KINDS.has(...)) before
  // the gate runs and bound via `?` regardless. No user string reaches SQL text.
  "domains/hermes-memory.js": 2,
  "domains/literary.js": 2,
  // domains/predict.js (7) — every site is `${TICKET_WITH_OUTCOME_SQL} ...`
  // (a module-constant SELECT+JOIN) followed by a WHERE built from
  // `clauses.push("t.<col> = ?")` literal fragments gated by presence checks;
  // every value goes into `args` and is bound via `.all(...args[, limit])`.
  // `LIMIT ?` is bound. No user string reaches SQL text.
  "domains/predict.js": 7,
  // domains/profile.js 2 -> 3 (2026-12-03): the per-lens reputation query joins the same
  // fragment family — cite/join fragments are fixed-literal ternaries on a table-exists
  // check, visibilityClause is "" or a fixed literal, and ownerCol is only ever the
  // literals "creator_id" / "owner_user_id". userId and limit are bound '?'.
  // domains/profile.js 3 -> 4 (2026-12-03, widened scanner): the reputation countRow joins the fragment family traced at the 2 -> 3 entry above (ownerCol literals, visibilityClause fixed); userId bound.
  "domains/profile.js": 4,
  "domains/repair.js": 1,
  "domains/sessions.js": 3,
  "domains/vault.js": 3,
  "domains/world-overview.js": 2,
  "domains/world.js": 1,
  "durable.js": 7,
  "economy/balances.js": 1,
  "economy/coin-service.js": 1,
  // economy/commission-service.js 1 -> 2 (2026-12-03, widened scanner): `column` is the literal ternary creator_id/client_id on role; userId bound.
  "economy/commission-service.js": 2,
  // economy/creative-marketplace.js 1 -> 4 (2026-12-03, widened scanner): two "?"-placeholder IN lists (ids bound) + the derivatives INSERT, whose insertCols is a fixed string literal and whose placeholders are repeated fixed "(?, ?, ?, ?, ?, ?)" rows; all values bound.
  "economy/creative-marketplace.js": 4,
  "economy/film-studio.js": 4,
  "economy/legal-liability.js": 1,
  // economy/lens-culture.js 3 -> 4 (2026-12-03, widened scanner): `placeholders` is "?" repeated over declaration names; the names are bound.
  "economy/lens-culture.js": 4,
  "economy/purchases.js": 1,
  "economy/routes.js": 1,
  "economy/storage.js": 1,
  // economy/treasury-reconciliation.js 1 -> 2 (2026-12-31, read): `extra` is one of two literal clauses passed by this file; the account id is bound.
  "economy/treasury-reconciliation.js": 2,
  // economy/wallet-clarity.js (1) — loadAccountTestFlag's `fields` is the
  // literal "role" plus the literal "is_test_account" only when PRAGMA
  // table_info reports that column. The user id is bound with `?`.
  // economy/wallet-clarity.js 1 -> 2 (2026-12-03, widened scanner): oneActive's selectList(cols) builds only the fixed fields id/username (+ display_name when PRAGMA lists it) and every in-file caller passes a fixed-literal whereSql; the param is bound.
  "economy/wallet-clarity.js": 2,
  "economy/withdrawals.js": 1,
  "emergent/agent-drift-watch-cycle.js": 1,
  "emergent/environment-sensor.js": 2,
  // emergent/forgetting-engine.js (1) — `placeholders` is
  // liveIds.map(() => "(?, ?, ?, ?, NULL, 0)").join(", "), a repeat-count
  // string with zero embedded data; every value is bound via the params array.
  "emergent/forgetting-engine.js": 1,
  "emergent/nemesis-cycle.js": 1,
  // emergent/store.js (1) — `cols` = Object.keys(row) where `row` is a
  // literal object with hardcoded key names (emergent_id, name, role, ...);
  // `placeholders` is all "?", `updateClause` is `<col> = excluded.<col>`
  // over those same literal cols. Values bound via .run(cols.map(c => row[c])).
  "emergent/store.js": 1,
  "guidance.js": 5,
  // lib/account-lifecycle.js 1 -> 2 (2026-12-03, widened scanner): the interpolated fragment is CREDIT_ROW_PREDICATE, a module constant; userId bound.
  "lib/account-lifecycle.js": 2,
  "lib/achievement-engine.js": 1,
  "lib/activitypub-bridge.js": 1,
  // lib/agent-runtime.js (3) — each interpolates an identifier from
  // `cols.find(c => c === "emergent_id" || c === "entity_id" || c === "user_id")`
  // (or a filter against it), where `cols` is `PRAGMA table_info(...)` output —
  // the DB's own column names, never request data. The entity id is bound with ?.
  // (2026-12-03: one site since removed in code; count lowered 3 -> 2 to match.)
  "lib/agent-runtime.js": 2,
  "lib/agent-marathon.js": 1,
  "lib/agent-self.js": 1,
  "lib/ambient-chat.js": 1,
  "lib/announcements.js": 2,
  // lib/auctions.js 1 -> 2 (2026-12-31, read): optional `ABS(amount - ?)` literal and a filter list of literal clauses; every value is bound.
  "lib/auctions.js": 2,
  "lib/betting-markets.js": 2,
  "lib/causal-edges.js": 1,
  "lib/city-engine.js": 1,
  "lib/collective-face.js": 1,
  "lib/combat-restraint.js": 1,
  "lib/combat/damage-calculator.js": 1,
  "lib/combat/faction-war.js": 1,
  "lib/combat/flow-recorder.js": 2,
  "lib/combat/loadout.js": 4,
  "lib/companions-mount-evo.js": 1,
  // lib/concord-link-walkers.js (2, 2026-12-10): listAvailableWalkers appends `rateCols`, a fixed literal pair of
  // correlated subqueries (bridge-009 observed rate); homeWorld and limit are bound '?'.
  "lib/concord-link-walkers.js": 2,
  // lib/creator-dashboard.js 1 -> 3 (2026-12-03, widened scanner): CREDIT_ROW_PREDICATE (module constant; userId bound) + `-${HOLD_HOURS} hours` inside a datetime() modifier — HOLD_HOURS is a numeric module constant, not data; userId bound.
  "lib/creator-dashboard.js": 3,
  // lib/cross-lens-discovery.js 3 -> 6 (2026-12-31, read): column names come from PRAGMA table_info matched against a fixed list; the rest are `?` runs.
  "lib/cross-lens-discovery.js": 6,
  "lib/detectors/dtu-lineage-detector.js": 4,
  // lib/detectors/predictive-growth-detector.js 1 -> 3 (2026-12-10): countTableRowsChunked interpolates `t`, which is the
  // caller's table name stripped to [a-zA-Z0-9_]; every caller iterates the SAMPLE_TABLES module constant. The rowid
  // slice bounds are bound '?'.
  "lib/detectors/predictive-growth-detector.js": 3,
  // lib/dila-recall.js (1) — `kinds` = config.skipMemoryKinds.map(() =>
  // '?').join(',') — placeholder-count string only; the actual kind values
  // are spread into .all(...config.skipMemoryKinds) and bound normally.
  "lib/dila-recall.js": 1,
  // lib/dtu-operations-log.js (2) — getOperationsLog's `where` is assembled
  // only from a fixed set of hardcoded "<col> = ?" fragments gated by
  // presence checks (never user string content becomes SQL text); `limit`
  // is Math.max(1, Math.min(1000, ...)) — always a finite number or NaN,
  // never a string, so it cannot inject text even unbound. tombstone
  // OperationalDTUs' `placeholders` is the same fixed-count IN-clause
  // idiom as forgetting-engine.js above, over a module constant array.
  "lib/dtu-operations-log.js": 2,
  "lib/dtu-portability.js": 1,
  "lib/dtu-protection.js": 4,
  // lib/dtu-store.js (1) — boot-time DDL: `${col} ${type}` iterate a hardcoded
  // literal array ([["owner_user_id","TEXT"], ...]) in an ALTER TABLE ADD
  // COLUMN loop (SQLite has no ADD COLUMN IF NOT EXISTS). No request data.
  "lib/dtu-store.js": 1,
  "lib/dx/severity-evo.js": 1,
  "lib/ecosystem/score-engine.js": 1,
  "lib/federation-mesh.js": 1,
  // lib/friend-presence.js 1 -> 2 (2026-12-03, widened scanner): `ph` is "?" repeated over userIds; the ids are bound.
  "lib/friend-presence.js": 2,
  "lib/game-theory/market-equilibrium.js": 1,
  "lib/gear-durability.js": 2,
  "lib/glyph-spells.js": 1,
  // lib/goal-decomposition.js 1 -> 2 (2026-12-03, widened scanner): `ph` is "?" repeated over tree ids; the ids are bound.
  "lib/goal-decomposition.js": 2,
  "lib/hooks.js": 2,
  "lib/horror.js": 1,
  "lib/inference/context-assembler.js": 1,
  "lib/inference/thread-manager.js": 2,
  // lib/lattice-fork.js 1 -> 2 (2026-12-03, widened scanner): the INSERT column list is the row's keys intersected with the table's real columns (cols.includes); values bound positionally.
  // lib/lattice-fork.js 2 -> 3 (2026-12-10): `PRAGMA table_info(${table})` — `table` comes from columnsOf, whose only caller
  // passes the literal "users"; a pragma takes no bound parameters.
  "lib/lattice-fork.js": 3,
  "lib/lattice-quest-composer.js": 1,
  // lib/lattice-seed.js (1) — listPages' `clauses` = ["user_id = ?"] plus an
  // optional literal "source_id = ?" / "status = ?"; values are Number()/
  // String()-coerced into `params` and bound via .all(...params).
  "lib/lattice-seed.js": 1,
  "lib/lfg.js": 1,
  "lib/literary-vec.js": 1,
  // lib/governance/auto-proposal.js — the table name is one of two literals picked by
  // proposalTable() from which exists; every value is bound.
  "lib/governance/auto-proposal.js": 7,
  // lib/log-retention.js (2) — table/tsColumn/keyColumn and the extraWhere
  // literal come only from the frozen RETAINED_LOGS constant (no
  // caller-supplied SQL); the cutoff, limit and row id are bound with `?`.
  // lib/log-retention.js 2 -> 6 (2026-12-25): walk and capEmbeddings. The walk uses the same RETAINED_LOGS constants;
  // capEmbeddings' table comes from a fixed sqlite_master filter and must match /^\w+$/. Values are bound.
  "lib/log-retention.js": 6,
  "lib/long-horizon-planner.js": 1,
  // lib/macro-billing.js 1 -> 2 (2026-12-03, widened scanner): `col` is CATEGORY_TO_USAGE_COL[category], an allowlist map guarded on a miss (the file's own comment states the same); values bound.
  "lib/macro-billing.js": 2,
  // lib/mcp-tools.js (1) — dhtpCompress's `placeholders` is the same
  // fixed-count IN-clause idiom, over boundRefs (dtuRefs capped at 33);
  // values bound via .all(...boundRefs).
  // lib/mcp-tools.js 3 -> 7 (2026-12-03, widened scanner): four multi-line sites join the shape.col()/kindExpr family traced earlier in this file — PRAGMA-derived column names or "NULL AS x" literals; ids bound.
  "lib/mcp-tools.js": 7,
  "lib/mentorship.js": 2,
  "lib/mount-gear.js": 2,
  "lib/news-story-composer.js": 1,
  "lib/notebook.js": 1,
  "lib/npc-building-affinity.js": 1,
  "lib/npc-dossier.js": 1,
  "lib/npc-labor-world.js": 1,
  "lib/npc-legacy.js": 1,
  "lib/npc-persona.js": 1,
  "lib/npc-stress.js": 1,
  "lib/personal-stake.js": 2,
  "lib/player-mail.js": 3,
  "lib/player-titles.js": 1,
  "lib/project-thread.js": 1,
  // lib/pvp-loot.js 2 -> 4 (2026-12-03, widened scanner): two "?"-placeholder IN lists; ids and quantities bound.
  "lib/pvp-loot.js": 4,
  "lib/quest-archetype-bias.js": 1,
  "lib/realm-access.js": 1,
  "lib/robotics-persistence.js": 1,
  // run-coop: `runTable` is gated by the RUN_TABLES allowlist
  // (extraction_runs / horde_runs); every value is bound with `?`.
  // lib/run-coop.js 1 -> 3 (2026-12-03, widened scanner): both sites' `runTable` is gated by the RUN_TABLES allowlist Set AND tableExists before use; ids bound.
  "lib/run-coop.js": 3,
  // lib/runtime/adaptive-field-compression.js (1) — `SELECT COUNT(*) FROM
  // ${table}` where `table` is a string literal ("dhtp_field_outcomes" /
  // "dhtp_learned_policies") passed to a local count() helper. No input.
  "lib/runtime/adaptive-field-compression.js": 1,
  // lib/runtime/causal-memory.js (1) — retrieveRelevantLessons' `clauses` are
  // fixed literal "<col> LIKE ?" fragments gated by presence checks; the
  // `%...%` wildcards are param VALUES bound with ?, never spliced into SQL;
  // `cap` is Math.min(Math.max(limit,1),20) — always a number.
  "lib/runtime/causal-memory.js": 1,
  // lib/runtime/cognitive-savings-ledger.js (2) — site 1's `placeholders` is
  // idList.map(() => "?").join(",") (values .all(...idList)); site 2's `where`
  // is a ternary over literal "mission_id = ?" / "created_at >= ?"[" AND
  // path = ?"] fragments, values bound via .get(...params).
  "lib/runtime/cognitive-savings-ledger.js": 2,
  // lib/runtime/memory-graph.js (3) — site 1's `clauses` are literal
  // "ref_id = ?" / "kind = ?" / "memory_class = ?"; sites 2-3 are the
  // fixed-count "?"-join IN-clause idiom over the frontier/ids arrays,
  // spread-bound via .all(...).
  "lib/runtime/memory-graph.js": 3,
  "lib/scheme-overhear.js": 1,
  "lib/secrets.js": 2,
  "lib/security-ingest.js": 1,
  "lib/settlements.js": 1,
  // lib/skill-marketplace.js 1 -> 2 (2026-12-03, widened scanner): `where` is built from fixed fragments only; every value travels in params and is bound.
  "lib/skill-marketplace.js": 2,
  "lib/skill-tree-engine.js": 1,
  "lib/skills/character-level.js": 1,
  "lib/social/reputation.js": 2,
  // lib/sqlite-stats-refresh.js (3) — the only interpolated identifier is a
  // table name read back from sqlite_stat1 (the DB's own catalog, never
  // caller input), double-quote escaped by quoteIdent(); no values are spliced.
  // The third site is the min/max(rowid) staleness probe, same quoteIdent().
  "lib/sqlite-stats-refresh.js": 3,
  // lib/social-share.js (2) — `table` iterates the LISTING_TABLES literals,
  // the column list is LISTING_FIELDS filtered by PRAGMA table_info, and the
  // owner column is one of two literals; listingId and userId are bound '?'.
  "lib/social-share.js": 2,
  // lib/strip-object-object-dtu-tags.js (7) — `table` is only the literals
  // "dtu_store" and "dtus". `select` and `sets` are those tables' column
  // names chosen from PRAGMA table_info, or the assignment fragments
  // "tags = ?" / "tags_json = ?" / "data = ?". Row ids and rewritten JSON
  // are bound with `?`.
  "lib/strip-object-object-dtu-tags.js": 7,
  "lib/substrate-diffusion.js": 1,
  "lib/temperament-spread.js": 2,
  "lib/tools/sandbox-manager.js": 1,
  "lib/training-consent.js": 3,
  // lib/transparency.js 1 -> 3 (2026-12-03, widened scanner): `whereClause` is built from fixed fragments only; values bound via params, limit/offset bound.
  "lib/transparency.js": 3,
  "lib/trivia.js": 1,
  "lib/understanding-consumers.js": 1,
  "lib/understanding-evolve.js": 3,
  // lib/user-email-lookup.js (2) — `${COLS}` is a module-level string constant
  // (a fixed column list, never input); the email is bound with `?` in both the
  // exact and the lower(email) lookups.
  // (2026-12-03: one site since removed in code; count lowered 2 -> 1 to match.)
  // lib/user-email-lookup.js 1 -> 2 (2026-12-03, widened scanner): `COLS` is a module-constant column list; the email is bound.
  "lib/user-email-lookup.js": 2,
  // lib/user-identity.js (1) — `display` is either "" or the literal
  // ", display_name AS displayName", chosen only when PRAGMA table_info
  // lists that column. The user id is bound with `?`.
  "lib/user-identity.js": 1,
  "lib/vassalage.js": 1,
  "lib/verified-human.js": 1,
  // npc-life.js, quest-emergence.js, quests/quest-engine.js (1 each, 2026-10-26) —
  // the interpolation is the literal " AND authored = 0" (or "q.authored"),
  // added only when quests/authored.js#hasAuthoredColumn finds migration 491's
  // column. Every value is bound with `?`.
  "lib/npc-life.js": 1,
  "lib/quest-emergence.js": 1,
  "lib/quests/quest-engine.js": 1,
  "lib/world-snapshot.js": 3,
  "lib/world-tenancy.js": 2,
  "lib/world-vehicles.js": 3,
  // routes/combat.js (1) — NEW under the widened scanner (2026-12-03): `where` joins fixed literal fragments pushed conditionally; every value is pushed to args and bound in order, limit last.
  "routes/combat.js": 1,
  // routes/concord-agents.js (2026-12-31, read): action is checked to be exactly `leads` or `escalations` first; the column is a literal per action; business id is bound.
  "routes/concord-agents.js": 1,
  "routes/evo-asset.js": 3,
  // routes/frontier-part2.js (2) — `where` is `title IN (${placeholders})`
  // over SEEDED_SYSTEM_LISTING_TITLES (a frozen constant; placeholders are
  // "?") AND an owner predicate of the literals owner_user_id / seller_id
  // `= 'system'`, chosen from PRAGMA table_info. Title values and row ids
  // are bound with `?`.
  "routes/frontier-part2.js": 2,
  "routes/inference-debug.js": 1,
  // routes/lens-portals.js (1) — NEW under the widened scanner (2026-12-03): `where` joins fixed literal fragments pushed conditionally; every value is pushed to args and bound in order, limit last.
  "routes/lens-portals.js": 1,
  "routes/messaging.js": 2,
  "routes/player-trade.js": 5,
  "routes/training-match.js": 1,
  // routes/wagers.js 6 -> 8 (2026-12-31, read): balanceCol is a value of the two-entry BALANCE_COLS map, never request text.
  "routes/wagers.js": 8,
  // routes/worlds.js 1 -> 2 (2026-12-03, widened scanner): `where` joins fixed literal fragments pushed conditionally; every value is pushed to args and bound in order.
  "routes/worlds.js": 2,
  // ── Reviewed 2026-10-31 (the ratchet was red on clean main: 7 files + 1 site went in unreviewed) ──
  // lib/archive-embed-backfill.js (6) — `${PROGRESS_TABLE}` is a module constant string literal
  // ("archive_embed_progress_v3") at 4 sites; `${phase.table}` / `${phase.where}` (2 sites) come from the
  // Object.freeze'd PHASES array of literals (table names + fixed WHERE fragments). The only runtime
  // values (rowid cursor, LIMIT, timestamps) are bound with `?`; nothing request-derived reaches SQL text.
  "lib/archive-embed-backfill.js": 6,
  // lib/dtu-bridge/outbox.js (1) — the dynamic part of the UPDATE is `sets`, built ONLY from the fixed
  // `cols` map {status, attempts, lastError, nextDueAt, updatedAt} -> literal column names; any other key
  // throws TypeError("unpatchable field") before SQL is built. Every value is bound with `?`.
  "lib/dtu-bridge/outbox.js": 1,
  // lib/liveness-report.js (1) — `skipStarter` is starterExclusion(): the literal fragment
  // " AND NOT (IFNULL(type, '') = 'material' AND id LIKE 'mat_%')" or "" (gated on a column check).
  // (Its PRAGMA table_info(${table}) helper was parameterized: pragma_table_info(?).)
  // lib/liveness-report.js 1 -> 3 (2026-12-03, widened scanner): `skipStarter` is a fixed fragment from a schema check, and createdSince returns a fixed fragment whose value travels in its bound params.
  "lib/liveness-report.js": 3,
  // lib/sim-infra.js (2) — `d.${ownerCol}` is gated by OWNER_COLS.has(ownerCol) (a Set of two literals:
  // creator_id, owner_user_id) before the query runs; `${where}` is the literal "WHERE delisted_at IS NULL"
  // or "" chosen by a PRAGMA column check. (Its PRAGMA table_info helper was parameterized.)
  "lib/sim-infra.js": 2,
  // lib/sim-stats.js (2) — `${skipStarter}` is authoredOnly(): a literal fragment parameterized only by an
  // alias that is the literal "d" or "" at the single call site; creator id is bound with `?`.
  // (Its PRAGMA table_info helper was parameterized.)
  // lib/sim-stats.js 2 -> 5 (2026-12-03, widened scanner): three sites join the traced family — `want` lists are fixed candidates filtered by columnExists, and the clauses are fixed fragments whose values are bound via params.
  "lib/sim-stats.js": 5,
  // routes/artifacts.js (1) — #1778 durable-artifacts read path (reviewed 2026-10-31). `${cols}` and
  // `${latestVersionJoin}` are module-local template-literal CONSTANTS (a fixed column list and a fixed
  // LEFT JOIN on artifact_versions) interpolated into three prepared statements (get / list / listAll);
  // nothing request-derived reaches SQL text. Every value (a.id, owner id, LIMIT) is bound with `?`.
  // routes/artifacts.js 1 -> 3 (2026-12-03, widened scanner): the list/listAll statements interpolate the same module-local constant `cols` and `latestVersionJoin` traced at the entry above; values bound.
  "routes/artifacts.js": 3,
  // server.js 5 -> 6: the new site is the archive-embed hasEmbedding probe,
  // `SELECT 1 FROM ${getEmbeddingStatus(0).table || "embedding_cache"} WHERE dtu_id = ?` — the table name comes
  // from embeddings.js's embeddingState.table (PRIMARY_TABLE, or PRIMARY_TABLE + "__" + a model slug reduced to
  // [a-z0-9_] by tableForModel(), the same source as the 4 reviewed embeddings.js sites); dtu_id is bound.
  // server.js 6 -> 7 (2026-11-29): GET /api/admin/sql-profile?plans=1 runs `EXPLAIN QUERY PLAN ${r.sql}`. r.sql is
  // the source text of a statement the server itself prepared (captured by lib/slow-sync-io.js's SQL profile from
  // Statement.source / exec's first argument), never request input; the route is owner/admin-only, EXPLAIN does
  // not execute the statement, and its parameters are bound as NULLs.
  // server.js 7 -> 9 (2026-12-03, widened scanner): the royalty-lineage lookup interpolates `placeholders` ("?" repeated; chunk ids bound twice), and the timeline read interpolates `ph` over the fixed CHANNELS constant list (channels bound as values).
  "server.js": 9,
  // domains/photos-darkroom.js (1) — release-update: `${sets.join(", ")}` joins only the literal fragments
  // "title = ?", "description = ?", "price_cc = ?"; every value is pushed to args and bound, id bound.
  "domains/photos-darkroom.js": 1,
  // domains/podcast-studio.js (2) — `IN (${ph})` where ph = ids.map(() => "?").join(","): placeholders only;
  // the ids and creator_id are bound.
  "domains/podcast-studio.js": 2,
  // lib/photo-gallery.js (1) — `SELECT ${cols}` where cols is one of two literal column lists in a fallback
  // loop for older schemas; user_id and LIMIT are bound.
  "lib/photo-gallery.js": 1,
  // lib/darkroom/store.js (2) — library query: `${where.join(" AND ")}` joins literal fragments (every value
  // pushed to args and bound; the text filter's LIKE pattern is bound too) and `${order}` is SORTS[...] with a
  // fallback, an allowlist map of literal ORDER BY clauses; batch update: `${sets.join(", ")}` joins literal
  // "col = ?" fragments, id and user_id bound.
  "lib/darkroom/store.js": 2,
  // ── Reviewed 2026-12-03 (GB-1720 premise pass, B2): three files had landed unreviewed and
  // turned this ratchet red. Each site traced to its source; none carries a VALUE in SQL text.
  // lib/concord-code/ledger.js (1) — listTickets interpolates two presence-gated literal
  // fragments ("AND request_id = ?" / "AND status = ?") or ""; userId, requestId, status and
  // the limit are bound '?', in placeholder order. (Concord Code ticket ledger, cc_tickets.)
  "lib/concord-code/ledger.js": 1,
  // lib/concord-code/project-apply.js (1) — the interpolated fragment is a ternary over two
  // fixed column-list literals, gated on hasReleasedHashColumns(db); batchId/userId bound '?'.
  "lib/concord-code/project-apply.js": 1,
  // domains/ingest.js (1) — callerIngestedDtus interpolates `ph`, a "?"-count string built
  // from the caller's identity-form count (the forgetting-engine placeholder idiom); the ids
  // themselves are bound via .all(...ids, ...ids) and come from ctx, never request data.
  "domains/ingest.js": 1,
  // domains/genesis.js (1) — NEW (GB-1917, desk-reviewed 2026-12-12): the connected-emergents lookup interpolates `${[...connectedIds].map(() => "?").join(",")}` inside `IN (...)`: "?"-count placeholders only; the ids are bound, given_name filter is literal.
  "domains/genesis.js": 1,
  // lib/cockpit/telemetry.js (2) — reviewed 2026-12-23: `filter` is one fixed fragment plus an optional
  // " AND r.user_id = ?"; the start time and user id are bound through args.
  "lib/cockpit/telemetry.js": 2,
  // lib/event-timeline.js (1) — reviewed 2026-12-23: "?"-count placeholders over the fixed PRIVATE_CHANNELS
  // list; the cutoff and channels are bound.
  "lib/event-timeline.js": 1,
  // ── Reviewed 2026-12-26 (family tree, world physics, notebook, town square); every value is bound.
  // lib/conkay/build/family-tree.js — pragma over the keys of the REQUIRED_COLUMNS literal; `where` is one fixed clause.
  "lib/conkay/build/family-tree.js": 3,
  // lib/conkay/inhabit/world-physics.js — `where` is one fixed clause; owner, design, world and hash are bound.
  "lib/conkay/inhabit/world-physics.js": 3,
  // lib/conkay/research/notebook.js — pragma names come from the EXPECTED_INDEXES literal; `where` is one of three
  // fixed fragments chosen after the filter passes the FILTERS allowlist.
  "lib/conkay/research/notebook.js": 5,
  // lib/town-square.js — pragma names from its EXPECTED_INDEXES literal; PETITION_SELECT, `where` and `sitting` are
  // fixed text; people, dates and page sizes are bound.
  "lib/town-square.js": 13,
};

function walk(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir); }
  catch (err) { if (err && err.code === "ENOENT") return out; throw err; }
  for (const e of entries) {
    // data/ holds runtime artifacts another test may delete mid-scan.
    if (e === "node_modules" || e === "tests" || e === "migrations" || e === ".git" || e === "data") continue;
    const p = path.join(dir, e);
    let st;
    try { st = statSync(p); }
    catch (err) { if (err && err.code === "ENOENT") continue; throw err; }
    if (st.isDirectory()) walk(p, out);
    else if (e.endsWith(".js")) out.push(p);
  }
  return out;
}

function scan() {
  const found = {};
  for (const p of walk(ROOT)) {
    const n = (readFileSync(p, "utf8").match(SQL_INTERP) || []).length;
    if (n > 0) found[path.relative(ROOT, p)] = n;
  }
  return found;
}

describe("SQL interpolation — reviewed inventory must not grow silently", () => {
  const found = scan();

  it("no NEW file has started interpolating into db.prepare/db.exec", () => {
    const added = Object.keys(found).filter((f) => !(f in REVIEWED)).sort();
    assert.deepEqual(added, [],
      `New SQL-interpolating file(s). Read each site: the interpolated part must be an ` +
      `IDENTIFIER from a literal/constant/allowlist, and every VALUE must be bound with '?'. ` +
      `Then add it to REVIEWED in the same commit.\n  ${added.join("\n  ")}`);
  });

  it("no reviewed file has GAINED interpolation sites", () => {
    const grown = Object.keys(REVIEWED)
      .filter((f) => (found[f] ?? 0) > REVIEWED[f])
      .map((f) => `${f}: ${REVIEWED[f]} -> ${found[f]}`);
    assert.deepEqual(grown, [],
      `Existing file(s) gained SQL interpolation sites — review the new ones, then update ` +
      `the count:\n  ${grown.join("\n  ")}`);
  });

  it("reports files that dropped sites, so the inventory can shrink honestly", () => {
    // Not a failure — but surfaced so REVIEWED trends down as code is
    // parameterized, instead of drifting permanently stale upward.
    const shrunk = Object.keys(REVIEWED)
      .filter((f) => (found[f] ?? 0) < REVIEWED[f])
      .map((f) => `${f}: ${REVIEWED[f]} -> ${found[f] ?? 0}`);
    if (shrunk.length) console.log(`  [info] inventory can shrink:\n    ${shrunk.join("\n    ")}`);
    assert.ok(true);
  });
});

describe("the guards that make the risky sites safe must stay", () => {
  const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

  it("durable.js validates table, orderBy, searchCols AND filter keys", () => {
    const s = read("durable.js");
    assert.match(s, /const validCols = PAGINATED_VALID_TABLES\[table\];/);
    assert.match(s, /invalid filter key/, "filter KEYS are interpolated — they must be allowlisted");
    assert.match(s, /PAGINATED_VALID_ORDER_DIRS/, "orderBy direction is interpolated too");
    assert.match(s, /_validatePaginatedParams\(table, \{ orderBy, searchCols, filters \}\);/,
      "validation must actually be CALLED, not merely defined");
  });

  it("training-consent.js allowlists the table and regex-guards the id column", () => {
    const s = read("lib/training-consent.js");
    assert.match(s, /if \(!PLATFORM_TABLES\.includes\(table\)\)/);
    assert.match(s, /\/\^\[a-zA-Z_\]\[a-zA-Z0-9_\]\*\$\/\.test\(idCol\)/);
  });

  it("world-snapshot.js iterates a constant, never a caller-supplied table", () => {
    assert.match(read("lib/world-snapshot.js"), /for \(const t of PER_WORLD_WRITE_TABLES\)/);
  });

  it("ar.js#dbStore is only ever called with literal table names", () => {
    const s = read("domains/ar.js");
    // Exclude the declaration `function dbStore(ctx, table, memMap)` — the first
    // version of this assertion matched it and reported the parameter name
    // `table` as a non-literal caller.
    const calls = [...s.matchAll(/(?<!function )dbStore\(ctx,\s*([^,]+),/g)].map((m) => m[1].trim());
    assert.ok(calls.length >= 4, "expected the four ar_* stores");
    for (const c of calls) {
      assert.match(c, /^"ar_[a-z_]+"$/, `dbStore called with non-literal table: ${c}`);
    }
  });
});
