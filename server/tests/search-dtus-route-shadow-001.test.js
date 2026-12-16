// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6.
// FIX-search-001 (re-walk repair): server/routes/dtus.js registers
// GET /api/dtus/search before the substrate route in server.js, so its
// handler is the live one. It searched STATE.dtus title/summary/tags
// only and returned total 0 for the viewer's local substrate DTUs —
// the exact hits /api/search returns. The handler now searches the
// local universe plus readable global DTUs over the substrate fields.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerDtuRoutes from "../routes/dtus.js";

function captureSearchHandler() {
  const handlers = new Map();
  const app = {
    get: (path, handler) => handlers.set(`GET ${path}`, handler),
    post: () => {},
    put: () => {},
    patch: () => {},
    delete: () => {},
    use: () => {},
  };
  const localDtu = {
    id: "dtu_local1",
    title: "Probe Card",
    tags: [],
    cretiHuman: "Probe body",
    tier: "regular",
    createdAt: "2026-12-04T00:00:00Z",
  };
  const STATE = {
    dtus: new Map(),
    userUniverses: new Map([
      ["user_a", { localDTUs: new Map([["dtu_local1", localDtu]]) }],
    ]),
  };
  registerDtuRoutes(app, {
    STATE,
    makeCtx: () => ({ actor: { userId: "user_a" } }),
    runMacro: async () => ({ ok: true }),
    dtuForClient: (d) => d,
    dtusArray: () => [],
    userVisibleDTUs: () => [],
    _withAck: (x) => x,
    saveStateDebounced: () => {},
    validate: () => (req, res, next) => next(),
    requireRole: () => (req, res, next) => next(),
  });
  return handlers.get("GET /api/dtus/search");
}

describe("FIX-search-001 — /api/dtus/search searches the viewer's substrate", () => {
  it("finds a local-universe DTU by title term", async () => {
    const handler = captureSearchHandler();
    assert.ok(handler, "search handler registered");
    const req = { query: { q: "Probe" }, actor: { userId: "user_a" } };
    let payload = null;
    const res = { json: (body) => { payload = body; } };
    await handler(req, res, () => {});
    assert.equal(payload.ok, true);
    assert.equal(payload.total, 1);
    assert.equal(payload.results[0].id, "dtu_local1");
    assert.match(payload.results[0].content, /Probe body/);
  });

  it("answers an honest total 0 for a nonsense query", async () => {
    const handler = captureSearchHandler();
    const req = { query: { q: "zzqxnomatch" }, actor: { userId: "user_a" } };
    let payload = null;
    const res = { json: (body) => { payload = body; } };
    await handler(req, res, () => {});
    assert.equal(payload.ok, true);
    assert.equal(payload.total, 0);
    assert.deepEqual(payload.results, []);
  });
});
