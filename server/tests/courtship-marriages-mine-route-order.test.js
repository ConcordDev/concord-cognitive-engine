// Pin: FIX-courtship-003 — GET /api/courtship/marriages/mine must be
// registered BEFORE GET /api/courtship/:partnerKind/:partnerId in
// server.js. Express matches in registration order; with the parameter
// route first, a request for marriages/mine is captured as
// partnerKind="marriages", partnerId="mine" and answered
// { ok: true, courtship: null } by the getCourtship handler — so the
// header count, the Marriages view and the Family gate all read empty
// while the marriage record itself exists (reproduced live 2026-12-02:
// macro courtship.marriages returned the marriage; the REST route
// returned courtship:null in both the unmarried and married states).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const srv = readFileSync(join(here, "..", "server.js"), "utf8");

test("marriages/mine is registered before the parameter route", () => {
  const mine = srv.indexOf('app.get("/api/courtship/marriages/mine"');
  const param = srv.indexOf('app.get("/api/courtship/:partnerKind/:partnerId"');
  assert.ok(mine > -1, "marriages/mine route exists");
  assert.ok(param > -1, "parameter route exists");
  assert.ok(mine < param, "marriages/mine must precede :partnerKind/:partnerId");
});

test("the marriages/mine handler returns marriages + children, not a courtship lookup", () => {
  const start = srv.indexOf('app.get("/api/courtship/marriages/mine"');
  const block = srv.slice(start, srv.indexOf("}));", start) + 4);
  assert.match(block, /listMyMarriages\(db, userId, true\)/);
  assert.match(block, /listChildren\(db, userId\)/);
  assert.doesNotMatch(block, /getCourtship/);
});

test("the parameter route would capture marriages/mine if it ran first (the defect shape)", () => {
  // Express parameter segments match any single segment: "marriages" and
  // "mine" are both single segments, so the pattern covers the literal
  // path — order is the only protection.
  const pattern = /^\/api\/courtship\/[^/]+\/[^/]+$/;
  assert.ok(pattern.test("/api/courtship/marriages/mine"));
});
