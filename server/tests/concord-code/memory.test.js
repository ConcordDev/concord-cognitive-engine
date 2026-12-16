// CC-MEM-05/06/08 pins for the pattern memory. In-memory only; no DB, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPatternMemory, nextWeight, WEIGHT, SEED_OWNER, MAX_EVIDENCE, SNIPPET_MAX } from "../../lib/concord-code/memory.js";

const SIG = "0123456789abcdef01234567";
const seedRecs = [
  { ticket_id: "CC-FIX-1", title: "Cart total off by one", fix_note: "pagination loop used <= instead of < when summing cart rows", signature: SIG },
  { ticket_id: "CC-FIX-2", title: "Login spinner never stops", fix_note: "missing finally block cleared the loading state on auth error " + "x".repeat(400), signature: "f".repeat(24) },
];

test("an unsigned seed is refused; a signed-off seed loads read-only", () => {
  const m = createPatternMemory();
  assert.deepEqual(m.loadSeed(seedRecs), { ok: false, reason: "seed_not_signed_off" });
  assert.equal(m.loadSeed(seedRecs, { signedOff: true }).loaded, 2);
  assert.deepEqual(m.applyFeedback({ userId: "u1", patternId: "seed:CC-FIX-1", event: "reopen" }), { ok: false, reason: "seed_read_only" });
  m.get({ userId: "u1", patternId: "seed:CC-FIX-1" }).text = "tampered"; // get() hands out a copy
  assert.equal(m.retrieve({ userId: "u2", signature: SIG })[0].snippet.startsWith("pagination loop"), true);
});

test("MEM-05: a known signature brings the seed pattern; evidence is shaped and capped", () => {
  const m = createPatternMemory();
  m.loadSeed(seedRecs, { signedOff: true });
  const ev = m.retrieve({ userId: "u1", signature: SIG, text: "cart total wrong" });
  assert.equal(ev[0].id, "seed:CC-FIX-1");
  assert.equal(ev[0].source, "memory");
  assert.equal(ev[0].origin, "seed");
  assert.equal(ev[0].match, "signature");
  const long = m.retrieve({ userId: "u1", text: "login spinner loading state auth error" });
  assert.equal(long[0].match, "text-overlap", "text matching is labelled for what it is, not called semantic");
  assert.ok(long[0].snippet.length <= SNIPPET_MAX);
  for (let i = 0; i < 20; i++) m.learn({ userId: "u1", ticketId: `T-${i}`, status: "VERIFIED", signature: SIG, fixNote: `fix ${i}` });
  assert.equal(m.retrieve({ userId: "u1", signature: SIG }).length, MAX_EVIDENCE);
  assert.equal(m.retrieve({ userId: "u1", signature: SIG, limit: 50 }).length, MAX_EVIDENCE);
  assert.deepEqual(m.retrieve({ userId: "u1", text: "completely unrelated telescope" }), []);
});

test("MEM-06: FPV / OPEN create nothing; VERIFIED creates a pattern owned by that user", () => {
  const m = createPatternMemory();
  for (const status of ["FIXED_PENDING_VERIFY", "OPEN", "REOPENED", "NEEDS_HUMAN", undefined]) {
    assert.deepEqual(m.learn({ userId: "u1", ticketId: "T-1", status, fixNote: "x" }), { ok: false, reason: "not_verified" });
  }
  assert.equal(m.size(), 0);
  const r = m.learn({ userId: "u1", ticketId: "T-1", status: "VERIFIED", signature: SIG, title: "Cart", fixNote: "guard null cart" });
  assert.equal(r.created, true);
  assert.equal(m.get({ userId: "u1", patternId: r.patternId }).owner, "u1");
  assert.equal(m.get({ userId: "u2", patternId: r.patternId }), null);
  assert.equal(m.learn({ userId: SEED_OWNER, ticketId: "T-2", status: "VERIFIED", fixNote: "x" }).reason, "bad_owner");
  // Learning the same ticket again is a re-verify, not a duplicate.
  assert.equal(m.learn({ userId: "u1", ticketId: "T-1", status: "VERIFIED", fixNote: "again" }).weight, 1.25);
  assert.equal(m.size(), 1);
});

test("MEM-08: weight sequence over reopen / reverify events, with cap and floor", () => {
  const seq = ["reopen", "reverify", "reopen", "reopen", "reopen", "reopen", "reopen", "reverify"];
  const out = [];
  let w = WEIGHT.initial;
  for (const e of seq) { w = nextWeight(w, e); out.push(w); }
  assert.deepEqual(out, [0.5, 0.75, 0.375, 0.1875, 0.09375, 0.05, 0.05, 0.05]);
  let c = 1;
  for (let i = 0; i < 10; i++) c = nextWeight(c, "reverify");
  assert.equal(c, WEIGHT.cap);
  assert.equal(nextWeight(0.7, "unknown"), 0.7);
});

test("a pattern at the floor is kept but no longer retrieved; only the owner can give feedback", () => {
  const m = createPatternMemory();
  const { patternId } = m.learn({ userId: "u1", ticketId: "T-1", status: "VERIFIED", signature: SIG, fixNote: "guard" });
  assert.equal(m.applyFeedback({ userId: "u2", patternId, event: "reopen" }).reason, "not_found");
  for (let i = 0; i < 6; i++) m.applyFeedback({ userId: "u1", patternId, event: "reopen" });
  assert.equal(m.retrieve({ userId: "u1", signature: SIG }).length, 0);
  assert.equal(m.get({ userId: "u1", patternId }).events.length, 6);
});
