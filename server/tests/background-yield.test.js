// Background work steps aside for users (lib/background-yield.js), and the two
// freezes it was written for stay fixed: the autogen novelty scan and the
// embedding backfill's per-row writes and forced GC.
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

import { noteUserRequest, trafficState, yieldToTraffic, backgroundYieldStats, _resetBackgroundYieldForTest } from "../lib/background-yield.js";
import { noveltyCheck, noveltyCheckAsync } from "../emergent/autogen-pipeline.js";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("background-yield: traffic state", () => {
  beforeEach(() => _resetBackgroundYieldForTest());

  test("a request in flight is busy; it stays busy for the quiet window after it ends", () => {
    const end = noteUserRequest("/api/lens/run");
    assert.equal(trafficState().reason, "requests_in_flight");
    end();
    const now = Date.now();
    assert.equal(trafficState(now, { CONCORD_BG_YIELD_QUIET_MS: "300" }).reason, "recent_request");
    assert.equal(trafficState(now + 301, { CONCORD_BG_YIELD_QUIET_MS: "300" }).busy, false);
  });

  test("ending a request twice does not drive the count negative", () => {
    const end = noteUserRequest("/api/dtus");
    end(); end();
    assert.equal(trafficState().inflight, 0);
  });

  test("health checks, metrics, the vitals beacon and streams are not user traffic", () => {
    for (const p of ["/health", "/ready", "/metrics", "/api/metrics/vitals", "/socket.io/x", "/api/chat/stream"]) noteUserRequest(p);
    assert.equal(trafficState().inflight, 0);
    assert.equal(trafficState(Date.now() + 10_000).busy, false);
  });

  test("event-loop lag over the limit counts as busy", () => {
    _resetBackgroundYieldForTest({ lagMs: 120 });
    assert.equal(trafficState(Date.now(), { CONCORD_BG_YIELD_LAG_MS: "40" }).reason, "event_loop_lag");
  });
});

describe("background-yield: yieldToTraffic", () => {
  beforeEach(() => _resetBackgroundYieldForTest());

  test("returns at once when nobody is using the server", async () => {
    const r = await yieldToTraffic();
    assert.equal(r.waitedMs, 0);
    assert.equal(r.reason, null);
  });

  test("waits while a request is in flight, then goes on once it ends", async () => {
    const end = noteUserRequest("/api/lens/run");
    setTimeout(end, 120);
    const r = await yieldToTraffic({ env: { CONCORD_BG_YIELD_QUIET_MS: "0" } });
    assert.equal(r.reason, "requests_in_flight");
    assert.ok(r.waitedMs >= 100 && r.waitedMs < 1500, `waited ${r.waitedMs}`);
    assert.ok(backgroundYieldStats().waitedMs >= 100);
  });

  test("under constant traffic it still lets work through after maxWaitMs (no starvation)", async () => {
    noteUserRequest("/api/lens/run"); // never ends
    const t0 = Date.now();
    const r = await yieldToTraffic({ maxWaitMs: 150 });
    assert.ok(Date.now() - t0 < 1000);
    assert.ok(r.waitedMs >= 150);
  });

  test("CONCORD_BG_YIELD=0 turns it off", async () => {
    noteUserRequest("/api/lens/run");
    const r = await yieldToTraffic({ env: { CONCORD_BG_YIELD: "0" } });
    assert.equal(r.waitedMs, 0);
  });
});

// The novelty scan before 2026-11-29, verbatim in substance: the new one must give the same answer.
function referenceNovelty(dtus, candidate, threshold = 0.65) {
  const wordOverlap = (a, b) => {
    const A = new Set(a.split(/\s+/).filter((w) => w.length > 2));
    const B = new Set(b.split(/\s+/).filter((w) => w.length > 2));
    if (A.size === 0 || B.size === 0) return 0;
    let o = 0; for (const w of A) if (B.has(w)) o++;
    return o / Math.max(A.size, B.size);
  };
  const cTags = new Set(candidate.tags || []);
  const cTitle = (candidate.title || "").toLowerCase();
  const cClaims = (candidate.core?.claims || []).map((c) => String(c ?? "").toLowerCase());
  let best = null; let score = 0;
  for (const d of dtus) {
    const dTags = new Set(d.tags || []);
    const inter = [...cTags].filter((t) => dTags.has(t)).length;
    const union = new Set([...cTags, ...dTags]).size;
    const tagSim = union > 0 ? inter / union : 0;
    const titleSim = wordOverlap(cTitle, (d.title || "").toLowerCase());
    const dClaims = (d.core?.claims || []).map((c) => String(c ?? "").toLowerCase());
    let co = 0;
    for (const cc of cClaims) for (const dc of dClaims) if (wordOverlap(cc, dc) > 0.7) { co++; break; }
    const claimSim = cClaims.length > 0 ? co / cClaims.length : 0;
    const combined = tagSim * 0.3 + titleSim * 0.3 + claimSim * 0.4;
    if (combined > score) { score = combined; best = d; }
  }
  return score >= threshold && best ? { novel: false, similarity: score, existingDtuId: best.id } : { novel: true, similarity: score };
}

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const VOCAB = "energy water carbon market price grid solar wind storage battery policy demand supply river city transit housing rent wage labor tax".split(" ");
function phrase(r, n) { return Array.from({ length: n }, () => VOCAB[Math.floor(r() * VOCAB.length)]).join(" "); }
function corpus(seed, n) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({
    id: `d${i}`, title: phrase(r, 2 + Math.floor(r() * 5)), tags: [VOCAB[Math.floor(r() * 8)], VOCAB[Math.floor(r() * 8)]],
    core: { claims: Array.from({ length: Math.floor(r() * 4) }, () => phrase(r, 3 + Math.floor(r() * 6))) },
  }));
}
const stateOf = (dtus) => ({ dtus: new Map(dtus.map((d) => [d.id, d])), shadowDtus: new Map() });

describe("noveltyCheck: same answer as before, without holding the main thread", () => {
  test("matches the original scan on 40 random corpora (similarity, verdict and match)", async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const dtus = corpus(seed, 300);
      const r = rng(seed * 7919);
      const cand = { title: phrase(r, 4), tags: [VOCAB[seed % 8]], core: { claims: [phrase(r, 5), phrase(r, 4)] } };
      const want = referenceNovelty(dtus, cand, 0.5);
      const got = noveltyCheck(stateOf(dtus), cand, { similarityThreshold: 0.5 });
      const gotAsync = await noveltyCheckAsync(stateOf(dtus), cand, { similarityThreshold: 0.5, chunk: 17, yieldFn: async () => {} });
      for (const g of [got, gotAsync]) {
        assert.equal(g.novel, want.novel, `seed ${seed}`);
        assert.equal(g.similarity, want.similarity, `seed ${seed}`);
        if (!want.novel) assert.equal(g.existingDtuId, want.existingDtuId, `seed ${seed}`);
      }
    }
  });

  test("an exact copy of an existing DTU is proposed as a patch to that DTU", () => {
    const dtus = corpus(3, 200);
    const target = dtus[123];
    const res = noveltyCheck(stateOf(dtus), { title: target.title, tags: target.tags, core: { claims: target.core.claims.length ? target.core.claims : ["x"] } }, { similarityThreshold: 0.6 });
    assert.equal(res.novel, false);
    assert.equal(res.action, "propose_patch");
  });

  test("the async scan steps aside every chunk", async () => {
    let yields = 0;
    await noveltyCheckAsync(stateOf(corpus(9, 1000)), { title: "solar grid", tags: ["solar"] }, { chunk: 100, yieldFn: async () => { yields++; } });
    assert.equal(yields, 9);
  });
});

describe("embedding backfill: the two freeze sources stay gone", () => {
  const src = fs.readFileSync(path.join(here, "../embeddings.js"), "utf8");
  const backfill = src.slice(src.indexOf("export async function backfillEmbeddings"), src.indexOf("// ── Status & Monitoring"));

  test("the backfill never forces a full GC and yields to traffic per DTU", () => {
    assert.ok(backfill.length > 500);
    assert.ok(!/global\.gc\s*\(/.test(backfill), "backfill calls global.gc() again");
    assert.match(backfill, /await yieldToTraffic\(\)/);
  });

  test("storeEmbedding queues rows and flushes them in one transaction", async () => {
    const emb = await import("../embeddings.js");
    assert.equal(typeof emb.flushEmbeddingWrites, "function");
    assert.match(src, /_db\.transaction\(\(items\) =>/);
    assert.ok(!/storeEmbedding[\s\S]{0,1500}_db\.prepare\(`INSERT OR REPLACE INTO \$\{embeddingState\.table\}/.test(src), "per-row INSERT is back in storeEmbedding");
  });

  test("the batched write lands every row, and a later row for the same id wins", () => {
    // The same SQL shape flushEmbeddingWrites runs, against a real SQLite table.
    const db = new Database(":memory:");
    db.exec("CREATE TABLE t (dtu_id TEXT PRIMARY KEY, embedding BLOB, created_at TEXT)");
    const stmt = db.prepare("INSERT OR REPLACE INTO t (dtu_id, embedding, created_at) VALUES (?, ?, ?)");
    const rows = new Map();
    for (let i = 0; i < 200; i++) rows.set(`d${i % 150}`, [`d${i % 150}`, Buffer.from(new Float32Array([i]).buffer), "now"]);
    db.transaction((items) => { for (const [id, buf, iso] of items) stmt.run(id, buf, iso); })([...rows.values()]);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM t").get().c, 150);
    const v = new Float32Array(new Uint8Array(db.prepare("SELECT embedding FROM t WHERE dtu_id = 'd10'").get().embedding).buffer)[0];
    assert.equal(v, 160);
    db.close();
  });
});
