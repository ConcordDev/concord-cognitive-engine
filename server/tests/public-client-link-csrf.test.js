// A person with no account opens a token link and submits it. They have no CSRF
// cookie, so in production these routes must pass the CSRF check, and nothing
// next to them may.
import { beforeEach, afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createCsrfMiddleware } from "../middleware/csrf.js";

const KEYS = ["NODE_ENV", "CONCORD_ENFORCE_CSRF", "CONCORD_DISABLE_CSRF"];
const saved = {};
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.NODE_ENV = "production";
  process.env.CONCORD_ENFORCE_CSRF = "true";
  delete process.env.CONCORD_DISABLE_CSRF;
});
afterEach(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

function passes(path) {
  const { csrfMiddleware } = createCsrfMiddleware({ nodeEnv: "production", authMode: "jwt", auditLog() {}, jwtSecret: "test-only-not-a-deploy-key-000000" });
  let nexted = false;
  const res = { status() { return this; }, json() { return this; } };
  csrfMiddleware({ method: "POST", path, headers: {}, cookies: {}, ip: "203.0.113.8" }, res, () => { nexted = true; });
  return nexted;
}

describe("signed-out token links and CSRF", () => {
  for (const p of ["/api/consulting/portal/tok/respond", "/api/consulting/portal/proposal/tok/sign", "/api/services/booking/tok/book"]) it(`${p} passes`, () => assert.equal(passes(p), true));
  for (const p of ["/api/consulting/engagements", "/api/services/bookings"]) it(`${p} still needs a CSRF token`, () => assert.equal(passes(p), false));
});
