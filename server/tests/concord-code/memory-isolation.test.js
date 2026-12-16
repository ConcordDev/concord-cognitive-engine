// CC-MEM-07: tenant isolation for pattern memory. 1,000 randomised queries across
// users; no user ever sees another user's private pattern; the seed is read-only to all.
// (The plan's third pin, "packs visible only after a licence", is skipped: M7 packs are
// off while money is off.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPatternMemory, SEED_OWNER } from "../../lib/concord-code/memory.js";

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const WORDS = "cart login spinner null guard pagination render state cache token parse date timezone index route modal focus scroll upload retry".split(" ");
const pick = (r, a) => a[Math.floor(r() * a.length)];
const phrase = (r, n) => Array.from({ length: n }, () => pick(r, WORDS)).join(" ");
const sig = (r) => Array.from({ length: 24 }, () => "0123"[Math.floor(r() * 4)]).join("").slice(0, 24);

test("1,000 randomised queries: retrieval never crosses tenants", () => {
  const r = rng(20261203);
  const users = Array.from({ length: 12 }, (_, i) => `user-${i}`);
  const m = createPatternMemory();
  const sigs = Array.from({ length: 6 }, () => sig(r));
  m.loadSeed(Array.from({ length: 30 }, (_, i) => ({ ticket_id: `CC-SEED-${i}`, title: phrase(r, 3), fix_note: phrase(r, 12), signature: pick(r, sigs) })), { signedOff: true });
  const owner = new Map();
  for (let i = 0; i < 400; i++) {
    const u = pick(r, users);
    const res = m.learn({ userId: u, ticketId: `T-${i}`, status: r() < 0.7 ? "VERIFIED" : "FIXED_PENDING_VERIFY", signature: pick(r, sigs), title: phrase(r, 3), fixNote: phrase(r, 12) });
    if (res.created) owner.set(res.patternId, u);
  }
  assert.ok(owner.size > 200, "fixture has enough private patterns to mean something");
  let returnedPrivate = 0;
  for (let q = 0; q < 1000; q++) {
    const u = pick(r, users);
    const ev = m.retrieve({ userId: u, signature: r() < 0.5 ? pick(r, sigs) : undefined, text: phrase(r, 4) });
    for (const e of ev) {
      if (e.origin === "seed") { assert.ok(e.id.startsWith("seed:")); continue; }
      returnedPrivate++;
      assert.equal(owner.get(e.id), u, `query ${q}: ${u} got ${e.id}`);
    }
    // Direct reads by id follow the same rule.
    const probe = pick(r, [...owner.keys()]);
    const got = m.get({ userId: u, patternId: probe });
    assert.equal(got === null, owner.get(probe) !== u);
    // Feedback on someone else's pattern is refused without saying it exists.
    if (owner.get(probe) !== u) assert.equal(m.applyFeedback({ userId: u, patternId: probe, event: "reopen" }).reason, "not_found");
  }
  assert.ok(returnedPrivate > 100, "the suite actually exercised private retrieval");
});

test("the seed is read-only to every user, and no one can learn as the seed owner", () => {
  const m = createPatternMemory();
  m.loadSeed([{ ticket_id: "CC-SEED-1", title: "t", fix_note: "n" }], { signedOff: true });
  for (const u of ["user-1", "user-2", SEED_OWNER, "", null]) {
    assert.equal(m.applyFeedback({ userId: u, patternId: "seed:CC-SEED-1", event: "reopen" }).ok, false);
  }
  assert.equal(m.learn({ userId: SEED_OWNER, ticketId: "x", status: "VERIFIED", fixNote: "n" }).ok, false);
  assert.equal(m.get({ userId: "user-1", patternId: "seed:CC-SEED-1" }).weight, 1);
});

test("an anonymous caller sees the seed only", () => {
  const m = createPatternMemory();
  const SIG = "a".repeat(24);
  m.loadSeed([{ ticket_id: "CC-SEED-1", title: "t", fix_note: "n", signature: SIG }], { signedOff: true });
  m.learn({ userId: "user-1", ticketId: "T", status: "VERIFIED", signature: SIG, fixNote: "n" });
  for (const u of [undefined, null, ""]) assert.deepEqual(m.retrieve({ userId: u, signature: SIG }).map((e) => e.origin), ["seed"]);
});
