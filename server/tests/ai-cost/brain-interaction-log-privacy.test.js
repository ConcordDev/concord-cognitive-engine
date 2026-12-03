// brain_interactions stores metadata only by default: no prompt text, no
// answer text, no brute-forceable prompt hash. Full content is an explicit
// operator opt-in (CONCORD_BRAIN_LOG_CONTENT=redacted) and is redacted for
// credentials and PII. The corpus-sample route that shows stored rows is
// admin only. The secrets below are built at runtime from fragments so no
// key-shaped literal sits in the repo; none is a real credential.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import express from "express";

import { up as up109 } from "../../migrations/109_brain_interactions.js";
import {
  logBrainInteraction, resolveBrainInteraction, buildPositiveCorpus, scrubStoredBrainContent,
} from "../../lib/brain-training/interaction-log.js";
import { setOracleDb, synthesizeLore } from "../../lib/oracle-brain.js";
import createBrainsRouter from "../../routes/brains.js";

const ANTHROPIC = ["sk", "ant", "q9Wz".repeat(8)].join("-");
const BEARER = "Bearer " + "Tk7r".repeat(6);
const URL_KEY = "https://api.vendor.test/v1?key=" + "Gq3m".repeat(4);
const SECRET_WORDS = "my private diagnosis is hypertension";

const ORIGINAL_MODE = process.env.CONCORD_BRAIN_LOG_CONTENT;
const ORIGINAL_FETCH = globalThis.fetch;
let db;

beforeEach(() => {
  delete process.env.CONCORD_BRAIN_LOG_CONTENT;
  db = new Database(":memory:");
  up109(db);
});
afterEach(() => {
  if (ORIGINAL_MODE === undefined) delete process.env.CONCORD_BRAIN_LOG_CONTENT;
  else process.env.CONCORD_BRAIN_LOG_CONTENT = ORIGINAL_MODE;
  globalThis.fetch = ORIGINAL_FETCH;
  setOracleDb(null);
});

const rowText = (id) => JSON.stringify(db.prepare("SELECT * FROM brain_interactions WHERE id = ?").get(id));
const sample = () => logBrainInteraction(db, {
  brainId: "conscious",
  userId: "user-A",
  prompt: { messages: [{ role: "user", content: `${SECRET_WORDS}. key ${ANTHROPIC}` }, { role: "user", content: BEARER }] },
  response: { content: `noted. ${URL_KEY}`, model: "m" },
  domain: "chat",
  latencyMs: 812,
  tokensIn: 120,
  tokensOut: 45,
});

describe("brain_interactions content policy", () => {
  it("default: metadata only, no prompt text, no answer text, no prompt hash", () => {
    const id = sample();
    const row = db.prepare("SELECT * FROM brain_interactions WHERE id = ?").get(id);
    const all = rowText(id);
    for (const s of [SECRET_WORDS, ANTHROPIC, BEARER, URL_KEY, "noted"]) assert.ok(!all.includes(s), `row must not hold: ${s.slice(0, 12)}`);
    assert.equal(row.response_json, null);
    assert.equal(row.prompt_hash, "metadata_only");
    assert.deepEqual(
      [row.brain_id, row.user_id, row.domain, row.latency_ms, row.tokens_in, row.tokens_out, row.outcome],
      ["conscious", "user-A", "chat", 812, 120, 45, "pending"],
    );
    const meta = JSON.parse(row.prompt_json);
    assert.equal(meta.stored, false);
    assert.equal(meta.messages, 2);
    assert.ok(meta.promptChars > 0 && meta.responseChars > 0);
  });

  it("default: metadata rows never reach the training corpus", () => {
    const id = sample();
    resolveBrainInteraction(db, id, "positive", {});
    assert.deepEqual(buildPositiveCorpus(db, "conscious"), []);
  });

  it("any value other than 'redacted' stays metadata only", () => {
    for (const v of ["full", "1", "true", "raw"]) {
      process.env.CONCORD_BRAIN_LOG_CONTENT = v;
      assert.ok(!rowText(sample()).includes(SECRET_WORDS), v);
    }
  });

  it("opt-in 'redacted': content kept, credentials replaced, corpus fed", () => {
    process.env.CONCORD_BRAIN_LOG_CONTENT = "redacted";
    const id = sample();
    const all = rowText(id);
    assert.ok(all.includes(SECRET_WORDS), "the operator opted in to content");
    for (const s of [ANTHROPIC, BEARER, URL_KEY]) assert.ok(!all.includes(s), `credential must be redacted: ${s.slice(0, 8)}`);
    assert.ok(all.includes("[redacted:anthropic_key]"));
    assert.ok(all.includes("[redacted:bearer_token]"));
    assert.ok(all.includes("[redacted:key_in_url]"));
    resolveBrainInteraction(db, id, "positive", {});
    const corpus = buildPositiveCorpus(db, "conscious");
    assert.equal(corpus.length, 1);
    assert.ok(!JSON.stringify(corpus).includes(ANTHROPIC));
  });

  it("scrub: dry run counts, --apply strips text and keeps metadata", () => {
    process.env.CONCORD_BRAIN_LOG_CONTENT = "redacted";
    const a = sample(); sample();
    delete process.env.CONCORD_BRAIN_LOG_CONTENT;
    sample();
    assert.deepEqual(scrubStoredBrainContent(db), { ok: true, withContent: 2, scrubbed: 0 });
    assert.ok(rowText(a).includes(SECRET_WORDS), "dry run changes nothing");
    assert.deepEqual(scrubStoredBrainContent(db, { apply: true }), { ok: true, withContent: 2, scrubbed: 2 });
    assert.ok(!rowText(a).includes(SECRET_WORDS));
    assert.equal(db.prepare("SELECT tokens_in FROM brain_interactions WHERE id = ?").get(a).tokens_in, 120);
    assert.deepEqual(scrubStoredBrainContent(db), { ok: true, withContent: 0, scrubbed: 0 });
  });

  it("a real caller (oracle-brain) logs metadata only by default", async () => {
    setOracleDb(db);
    globalThis.fetch = async () => new Response(JSON.stringify({ response: `lore text ${ANTHROPIC}`, prompt_eval_count: 30, eval_count: 9 }), { status: 200 });
    await synthesizeLore([{ type: "event", summary: SECRET_WORDS }], []);
    const rows = db.prepare("SELECT * FROM brain_interactions").all();
    assert.equal(rows.length, 1);
    const all = JSON.stringify(rows);
    for (const s of [SECRET_WORDS, ANTHROPIC, "lore text"]) assert.ok(!all.includes(s), s.slice(0, 10));
    assert.deepEqual([rows[0].tokens_in, rows[0].tokens_out], [30, 9]);
  });
});

describe("GET /api/brains/:id/corpus-sample", () => {
  async function call(role) {
    const app = express();
    app.use((req, _res, next) => { req.user = { id: "u1", role }; next(); });
    const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).end());
    const requireRole = (...roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({ ok: false }));
    app.use("/api/brains", createBrainsRouter({ db, requireAuth, requireRole }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/brains/conscious/corpus-sample`);
      return res.status;
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  it("is refused to a member and served to an admin", async () => {
    assert.equal(await call("member"), 403);
    assert.equal(await call("admin"), 200);
  });
});
