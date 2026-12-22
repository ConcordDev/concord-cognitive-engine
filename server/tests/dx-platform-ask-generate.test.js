// Audit finding 9 — Ask honesty (FIX-dx-platform-014).
//
// chatWithCodebase never called the AI: it tokenized the question,
// grepped the indexed files, and returned a grep summary ("Found N
// matching line(s)...") as if it were an answer. The lens's own design
// intent is "answer questions grounded ONLY in indexed content" — so the
// fix keeps that guarantee: retrieve the grep hits, then generate the
// answer with the brain using ONLY those hits as context, with citations.
// When the brain cannot answer, the reply says so honestly and shows the
// matching lines instead of pretending the grep was the answer.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDxPlatformActions from "../domains/dx-platform.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`dx-platform.${name}`);
  assert.ok(fn, `dx-platform.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

function fakeBrain(text) {
  let lastPrompt = null;
  return {
    get lastPrompt() { return lastPrompt; },
    handle: {
      name: "test-brain",
      generate: async (prompt) => { lastPrompt = prompt; return text; },
    },
  };
}

const FILES = [
  { path: "src/auth/login.js", content: "export function login(user, password) {\n  const token = hashPassword(password);\n  return issueSession(user, token);\n}" },
  { path: "src/auth/session.js", content: "export function issueSession(user, token) {\n  return { user, token, expires: Date.now() + 3600000 };\n}" },
];

describe("dx-platform chatWithCodebase (finding 9)", () => {
  beforeEach(() => {
    globalThis._concordSTATE = { dtus: new Map() };
    globalThis._concordSaveStateDebounced = () => {};
  });

  it("generates an answer from the indexed lines, not a grep summary", async () => {
    const brain = fakeBrain('{"answer": "Login hashes the password and issues a session that expires in one hour.", "citations": [{"path": "src/auth/login.js", "line": 2}]}');
    registerDxPlatformActions(register, { selectBrain: async () => brain });
    const cb = call("indexCodebase", ctxA, { name: "auth", files: FILES }).result;
    const r = await call("chatWithCodebase", ctxA, { codebaseId: cb.codebaseId, question: "How does login work?" });
    assert.equal(r.ok, true);
    assert.equal(r.result.generated, true);
    assert.ok(r.result.answer.includes("hashes the password"), "expected a generated explanation, got: " + r.result.answer);
    assert.ok(!r.result.answer.startsWith("Found "), "the answer must not be the grep summary");
    assert.ok(brain.lastPrompt.includes("login"), "the brain must receive the question");
    assert.ok(brain.lastPrompt.includes("export function login"), "the brain must receive the matched indexed lines as grounding");
    assert.ok(r.result.citations.length > 0, "citations must be returned");
  });

  it("says so honestly and shows the matching lines when the brain cannot answer", async () => {
    const brain = fakeBrain(null); // brain unavailable / empty
    registerDxPlatformActions(register, { selectBrain: async () => brain });
    const cb = call("indexCodebase", ctxA, { name: "auth", files: FILES }).result;
    const r = await call("chatWithCodebase", ctxA, { codebaseId: cb.codebaseId, question: "How does login work?" });
    assert.equal(r.ok, true);
    assert.equal(r.result.generated, false);
    assert.ok(/couldn.t generate|unavailable/i.test(r.result.answer), "expected an honest brain-unavailable note, got: " + r.result.answer);
    assert.ok(r.result.citations.length > 0, "the matching lines must still be shown");
  });

  it("no matches still honestly says nothing references the question", async () => {
    const brain = fakeBrain('{"answer": "x"}');
    registerDxPlatformActions(register, { selectBrain: async () => brain });
    const cb = call("indexCodebase", ctxA, { name: "auth", files: FILES }).result;
    const r = await call("chatWithCodebase", ctxA, { codebaseId: cb.codebaseId, question: "How does the payment gateway refund?" });
    assert.equal(r.ok, true);
    assert.equal(r.result.generated, false);
    assert.ok(r.result.answer.includes("No lines"), "expected the no-lines answer");
  });
});
