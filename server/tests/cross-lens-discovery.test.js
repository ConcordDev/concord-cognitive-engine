/**
 * Tier-2 contract tests for Phase 6c — Cross-lens Discovery.
 *
 * Run: node --test tests/cross-lens-discovery.test.js
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  searchDtus,
  getKindFacets,
  getTrending,
  _internal,
} from "../lib/cross-lens-discovery.js";

// Marker paths in projection order (lib/dtu-read-access.js):
// root scan fields, meta marker subset + canonical owner, then
// meta.meta / meta.meta.meta marker subsets.
const SCAN_FIELDS = [
  "scope", "visibility", "privacy", "federation_tier", "federationTier",
  "status", "source", "tags", "machine", "machine_kind", "machineKind",
  "owner_id", "owner_user_id", "ownerId", "ownerUserId", "author",
  "authorId", "author_user_id", "userId",
  "createdBy", "created_by", "creator_id", "creatorId", "creator", "owner",
];
const MARKER_SUBSET = [
  "scope", "visibility", "privacy", "federation_tier", "status",
  "source", "tags", "machine", "machine_kind",
];
const MARKER_PATHS = [
  ...SCAN_FIELDS,
  ...[...MARKER_SUBSET, "owner_id", "owner_user_id", "author", "creator_id"]
    .map((f) => "meta." + f),
];
function markerArray(metaJson) {
  let blob = null;
  try { blob = JSON.parse(metaJson); } catch { return '"__dtu_invalid__"'; }
  if (!blob || typeof blob !== "object") return '"__dtu_invalid__"';
  const vals = MARKER_PATHS.map((path) => {
    let cur = blob;
    for (const part of path.split(".")) {
      if (!cur || typeof cur !== "object") return null;
      cur = cur[part];
    }
    return cur ?? null;
  });
  return JSON.stringify(vals);
}

function makeFakeDb() {
  const tables = { dtus: new Map(), dtu_citations: new Map() };
  function prepare(sql) {
    const s = sql.replace(/\s+/g, " ").trim();
    return {
      run: (...a) => runStmt(s, a),
      all: (...a) => allStmt(s, a),
      get: (...a) => allStmt(s, a)[0],
      iterate: (...a) => allStmt(s, a)[Symbol.iterator](),
    };
  }
  function runStmt() { return { changes: 0 }; }
  function allStmt(sql, args) {
    if (sql.startsWith("PRAGMA table_info(dtus)")) {
      // R8/CL3 gap fix: searchDtus probes for the optional content/body_json
      // columns before building its SELECT. This fake db has neither.
      // GB-1538 follow-on: the probe now resolves the whole column plan
      // (kind/body/lens columns vary by dtus lineage), so the stub names
      // the migrated shape this fake's SQL matchers emulate — id, type,
      // title, creator_id, data, created_at — and nothing else.
      return ["id", "type", "title", "creator_id", "data", "created_at"].map((name) => ({ name }));
    }
    if (sql.startsWith("SELECT COUNT(*) AS c FROM")) {
      return [{ c: tables.dtus.size }];
    }
    if (sql.startsWith("SELECT d.id, substr(d.type, 1, 256) AS kind, substr(d.title, 1, 512) AS title,")) {
      // Fixed corpus window: params are like1, like2, [kind], limit.
      // Match is a computed _match column; creator filter post-filters
      // on visible rows in JS, never in SQL.
      const limit = args[args.length - 1];
      const likePattern = args[0]; // "%query%"
      const pattern = likePattern.slice(1, -1).toLowerCase();
      const filterKind = sql.includes("d.type = ?") ? args[2] : null;
      const all = Array.from(tables.dtus.values()).filter(d =>
        !filterKind || d.kind === filterKind);
      return all.sort((a, b) => b.created_at - a.created_at).slice(0, limit)
        .map(d => ({ id: d.id, kind: d.kind, title: d.title, creator_id: d.creator_id,
          created_at: d.created_at,
          _match: `${d.title} ${d.meta_json}`.toLowerCase().includes(pattern) ? 1 : 0,
          _mk0: markerArray(d.meta_json), _lex0: 0,
          _col_creator_id: d.creator_id, _col_type: d.kind }));
    }
    if (sql.startsWith("SELECT id, substr(title, 1, 8192) AS _title, SUBSTR(data, 1, 262144) AS data")) {
      return args.map((id) => tables.dtus.get(id)).filter(Boolean)
        .map(d => ({ id: d.id, _title: d.title, data: d.meta_json, _len_data: d.meta_json.length }));
    }
    if (sql.startsWith("SELECT id, CAST(substr(CAST(type AS BLOB), 1, 512) AS TEXT) AS type, CAST(substr(CAST(creator_id AS BLOB), 1, 512) AS TEXT) AS creator_id, CAST(substr(CAST(data AS BLOB), 1, 65536) AS TEXT) AS data")) {
      // Raw verification fetch (single id or IN chunk).
      return args.map((id) => tables.dtus.get(id)).filter(Boolean)
        .map(d => ({ id: d.id, type: d.kind, creator_id: d.creator_id, data: d.meta_json,
          _len_data: d.meta_json.length, _lexhard_data: 0 }));
    }
    if (sql.startsWith("SELECT id, substr(type, 1, 256) AS kind,")) {
      // Facets post-filter projected rows through the unified predicate.
      const limit = args[args.length - 1];
      return Array.from(tables.dtus.values())
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, limit)
        .map(d => ({ id: d.id, kind: d.kind, _mk0: markerArray(d.meta_json), _lex0: 0, _col_creator_id: d.creator_id, _col_type: d.kind }));
    }
    if (sql.startsWith("SELECT id, substr(title, 1, 512) AS title, substr(type, 1, 256) AS kind,")) {
      // Trending visibility scan.
      const limit = args[args.length - 1];
      return Array.from(tables.dtus.values())
        .sort((a, b) => String(b.id).localeCompare(String(a.id)))
        .slice(0, limit)
        .map(d => ({ id: d.id, title: d.title, kind: d.kind, creator_id: d.creator_id,
          _mk0: markerArray(d.meta_json), _lex0: 0, _col_creator_id: d.creator_id, _col_type: d.kind }));
    }
    if (sql.startsWith("SELECT parent_id AS id, COUNT(*) AS citations")) {
      const [cutoff, ...ids] = args;
      const counts = {};
      for (const c of tables.dtu_citations.values()) {
        if (c.created_at <= cutoff || !ids.includes(c.parent_id)) continue;
        counts[c.parent_id] = (counts[c.parent_id] || 0) + 1;
      }
      return Object.entries(counts).map(([id, citations]) => ({ id, citations }));
    }
    return [];
  }
  return { prepare, _tables: tables };
}

function seedDtu(db, opts) {
  db._tables.dtus.set(opts.id, {
    id: opts.id, kind: opts.kind || "skill", title: opts.title || "untitled",
    creator_id: opts.creator_id || "u1",
    meta_json: typeof opts.meta_json === "string" ? opts.meta_json : JSON.stringify(opts.meta_json || {}),
    created_at: opts.created_at ?? Math.floor(Date.now() / 1000),
  });
}

describe("searchDtus", () => {
  it("matches by title", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "d1", title: "Frostbreaker" });
    seedDtu(db, { id: "d2", title: "Fireball" });
    const r = searchDtus(db, "frost");
    assert.equal(r.ok, true);
    assert.equal(r.results.length, 1);
    assert.equal(r.results[0].id, "d1");
  });

  it("matches by meta_json content", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "d1", title: "x", meta_json: { author_kind: "npc", element: "ice" } });
    seedDtu(db, { id: "d2", title: "y", meta_json: { author_kind: "player", element: "fire" } });
    const r = searchDtus(db, "ice");
    assert.equal(r.results.length, 1);
    assert.equal(r.results[0].id, "d1");
  });

  it("rejects too-short query", () => {
    const db = makeFakeDb();
    const r = searchDtus(db, "a");
    assert.equal(r.ok, false);
    assert.equal(r.reason, "query_too_short");
  });

  it("rejects too-long query", () => {
    const db = makeFakeDb();
    const r = searchDtus(db, "x".repeat(300));
    assert.equal(r.ok, false);
    assert.equal(r.reason, "query_too_long");
  });

  it("respects kind filter", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "d1", kind: "skill", title: "frost shard" });
    seedDtu(db, { id: "d2", kind: "spell_recipe", title: "frost dome" });
    const r = searchDtus(db, "frost", { kind: "skill" });
    assert.equal(r.results.length, 1);
    assert.equal(r.results[0].kind, "skill");
  });

  it("excludes personal-scope DTUs from non-owner queries", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "d1", title: "secret journal", creator_id: "u1", meta_json: JSON.stringify({ scope: "personal" }) });
    const rNonOwner = searchDtus(db, "journal", { requesterId: "u2" });
    assert.equal(rNonOwner.results.length, 0);
    const rOwner = searchDtus(db, "journal", { requesterId: "u1" });
    assert.equal(rOwner.results.length, 1);
  });

  it("computes a snippet around the match", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "d1", title: "Some title Frostbreaker tier", meta_json: { extra: "stuff" } });
    const r = searchDtus(db, "frost");
    assert.ok(r.results[0].snippet.toLowerCase().includes("frost"));
  });
});

describe("getKindFacets", () => {
  it("counts by kind", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "d1", kind: "skill" });
    seedDtu(db, { id: "d2", kind: "skill" });
    seedDtu(db, { id: "d3", kind: "spell_recipe" });
    const facets = getKindFacets(db);
    const skill = facets.find(f => f.kind === "skill");
    assert.equal(skill.n, 2);
  });
});

describe("getTrending", () => {
  it("ranks by citation count in lookback window", () => {
    const db = makeFakeDb();
    seedDtu(db, { id: "popular", title: "Popular" });
    seedDtu(db, { id: "quiet",   title: "Quiet" });
    const now = Math.floor(Date.now() / 1000);
    db._tables.dtu_citations.set("c1", { id: "c1", parent_id: "popular", created_at: now });
    db._tables.dtu_citations.set("c2", { id: "c2", parent_id: "popular", created_at: now });
    db._tables.dtu_citations.set("c3", { id: "c3", parent_id: "quiet",   created_at: now });
    const t = getTrending(db, { lookbackS: 3600, limit: 10 });
    assert.equal(t[0].id, "popular");
    assert.equal(t[0].citations, 2);
  });
});

describe("internals", () => {
  it("MAX_RESULTS bound", () => {
    assert.equal(_internal.MAX_RESULTS, 100);
  });
});
