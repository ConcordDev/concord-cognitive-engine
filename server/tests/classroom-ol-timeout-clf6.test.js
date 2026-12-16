// CL-F6 — the classroom Library search hung indefinitely (Review 5,
// Pair 3 Draw 5, 2026-12-03): searching "clean code" left the Search
// button spinning and disabled for ~16 minutes — no results, no
// error, no timeout. Premise read at source: all four Open Library
// handlers in server/domains/classroom.js fetched with NO timeout
// signal, so a stalled upstream never settled the macro; and the
// frontend mutation had no error surface even when a request did
// fail (the frontend half is pinned in
// concord-frontend/tests/classroom-library-search-clf6.test.tsx).
//
// These pins hold the server half: every ol-* fetch carries an
// AbortSignal, and when the upstream stalls past the bound the
// handler settles with the named "openlibrary unreachable" refusal
// instead of hanging. The fetch stub simulates the timeout firing:
// it rejects with a TimeoutError ONLY when a signal was passed — on
// the pre-cure code (no signal) it resolves normally and both the
// signal assertions and the settle assertion fail.

import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import registerClassroomActions from "../domains/classroom.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) {
  assert.equal(domain, "classroom", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`classroom.${name} not registered`);
  const virtualArtifact = { id: null, domain: "classroom", type: "domain_action", data: input || {}, meta: {} };
  return fn(ctx, virtualArtifact, input || {});
}

before(() => { registerClassroomActions(registerLensAction); });

const realFetch = globalThis.fetch;
const seen = [];
let mode = "capture"; // "capture" | "stall"

beforeEach(() => {
  seen.length = 0;
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    if (mode === "stall") {
      if (init?.signal instanceof AbortSignal) {
        throw Object.assign(new Error("The operation was aborted"), { name: "TimeoutError" });
      }
      // No signal (pre-cure): the request would hang upstream; the
      // stub resolves so the test can observe the missing refusal.
      return { ok: true, status: 200, json: async () => ({ docs: [], works: [] }) };
    }
    return { ok: true, status: 200, json: async () => ({ docs: [], works: [] }) };
  };
});
after(() => { globalThis.fetch = realFetch; });

const CALLS = [
  ["ol-search", { query: "clean code", limit: 24 }],
  ["ol-work", { workId: "OL45883W" }],
  ["ol-subject", { subject: "biology", limit: 24 }],
  ["ol-isbn", { isbn: "9780132350884" }],
];

describe("CL-F6 — Open Library fetches are time-bounded", () => {
  it("every ol-* handler passes an AbortSignal to fetch", async () => {
    mode = "capture";
    for (const [name, input] of CALLS) {
      seen.length = 0;
      const r = await call(name, { actor: { userId: "u1" } }, input);
      assert.equal(r.ok, true, `${name} should succeed against the stub`);
      assert.equal(seen.length, 1, `${name} should fetch exactly once`);
      assert.ok(
        seen[0].init?.signal instanceof AbortSignal,
        `${name} must fetch with an AbortSignal so a stalled upstream settles (got init=${JSON.stringify(seen[0].init)})`,
      );
    }
  });

  it("a stalled upstream settles as the named unreachable refusal, not a hang", async () => {
    mode = "stall";
    for (const [name, input] of CALLS) {
      const r = await call(name, { actor: { userId: "u1" } }, input);
      assert.equal(r.ok, false, `${name} must refuse when the upstream stalls past the bound`);
      assert.match(r.error, /openlibrary unreachable/, `${name} refusal must name the failure`);
    }
  });
});
