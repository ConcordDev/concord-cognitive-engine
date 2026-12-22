// Pin for FIX-law-001 — CourtListener message mapping (GB-1852, desk
// determination (C) SPLIT): when no COURTLISTENER_API_TOKEN is configured,
// ANY non-OK upstream status must show the existing "needs an account key"
// message, so the lens names the real cause — not the generic
// "returned an error" message. Same mock-fetch pattern as
// server/tests/law-patent-claims.test.js — no live network calls anywhere
// in this file. One pin covers BOTH search legs (courtlistener-search and
// recap-docket-search) because both funnel through the same
// courtlistenerGet client; the frontend renders `error` verbatim, so no
// frontend change is needed.
//
// Run: node --test tests/law-courtlistener-message-001.test.js

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerLawActions from "../domains/law.js";

// external-fetch.js routes through the SSRF guard (lib/public-fetch.js), so
// install public-fetch's documented module-scope test transport and delegate
// to whatever globalThis.fetch currently is, so each test's stub and restore
// lifecycle keeps working unchanged. Production never calls this. (Kept for
// parity with law-patent-claims.test.js; courtlistenerGet calls the global
// fetch directly, so the stub below is what intercepts it.)
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`law.${name}`);
  if (!fn) throw new Error(`law.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerLawActions(register); });

const originalFetch = globalThis.fetch;
let lastUrl = null;
beforeEach(() => {
  lastUrl = null;
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
  delete process.env.COURTLISTENER_API_TOKEN;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.COURTLISTENER_API_TOKEN;
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

const KEY_MSG = "Case law search is unavailable — CourtListener now requires an account key for search, and none is configured here.";
// Changed on purpose (Legal dossier step 4): failures also carry the plain line the screen shows
// and a setupNeeded flag; `error` keeps the detailed text.
const PLAIN_MSG = "Case search isn't set up yet.";
const GENERIC_MSG = "Case law is unavailable right now — CourtListener returned an error. Try again shortly.";
const RATE_MSG = "Case law search is busy — CourtListener's rate limit was reached. Try again shortly.";
const REFUSED_MSG = "Case law is unavailable — the configured CourtListener access was refused.";

function stubFetch(status, { html = false } = {}) {
  globalThis.fetch = async (url) => {
    lastUrl = String(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (html) throw new Error("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON");
        return { results: [], count: 0 };
      },
    };
  };
}

describe("FIX-law-001 — CourtListener message names the missing key (no token)", () => {
  it("405 with no token shows the account-key message (case-law search)", async () => {
    stubFetch(405);
    const out = await call("courtlistener-search", ctxA, { query: "Miranda rights" });
    assert.equal(lastUrl.startsWith("https://www.courtlistener.com/api/rest/v4/search/"), true);
    assert.deepEqual(out, { ok: false, unavailable: true, error: KEY_MSG, message: PLAIN_MSG, setupNeeded: true });
  });

  it("500 with an HTML body and no token shows the account-key message (case-law search)", async () => {
    stubFetch(500, { html: true });
    const out = await call("courtlistener-search", ctxA, { query: "Miranda rights" });
    assert.deepEqual(out, { ok: false, unavailable: true, error: KEY_MSG, message: PLAIN_MSG, setupNeeded: true });
  });

  it("405 with no token shows the account-key message (RECAP docket search — same client)", async () => {
    stubFetch(405);
    const out = await call("recap-docket-search", ctxA, { query: "Miranda" });
    assert.deepEqual(out, { ok: false, unavailable: true, error: KEY_MSG, message: PLAIN_MSG, setupNeeded: true });
  });

  it("429 with no token still shows the rate-limit message (preserved)", async () => {
    stubFetch(429);
    const out = await call("courtlistener-search", ctxA, { query: "Miranda rights" });
    assert.deepEqual(out, { ok: false, unavailable: true, error: RATE_MSG, message: RATE_MSG, setupNeeded: false });
  });

  it("401 with a token set still shows the configured-refusal message (preserved)", async () => {
    process.env.COURTLISTENER_API_TOKEN = "test-token-123";
    stubFetch(401);
    const out = await call("courtlistener-search", ctxA, { query: "Miranda rights" });
    assert.deepEqual(out, { ok: false, unavailable: true, error: REFUSED_MSG, message: REFUSED_MSG, setupNeeded: false });
  });

  it("403 with no token still shows the account-key message (preserved existing behaviour)", async () => {
    stubFetch(403);
    const out = await call("courtlistener-search", ctxA, { query: "Miranda rights" });
    assert.deepEqual(out, { ok: false, unavailable: true, error: KEY_MSG, message: PLAIN_MSG, setupNeeded: true });
  });

  it("200 success still returns results (control — the stub plumbing works)", async () => {
    stubFetch(200);
    const out = await call("courtlistener-search", ctxA, { query: "Miranda rights" });
    assert.equal(out.ok, true);
    assert.equal(out.result.source, "courtlistener");
    assert.equal(out.result.authenticatedWithToken, false);
  });
});

// Pristine-control note: on pristine main, the first three tests fail —
// the handler returns the generic message instead of the key message:
//   error: "Case law is unavailable right now — CourtListener returned an
//   error. Try again shortly."
// The remaining four tests pass on pristine and on the fix alike.
