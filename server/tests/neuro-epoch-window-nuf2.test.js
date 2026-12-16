// NU-F2 — Epoch rejects a fitting window (Pair 3, Draw 7).
//
// R5's walk: on a 20-sample recording (256 Hz, event at sample 10), a
// pre 10 ms / post 20 ms window — covering samples ~7–15, inside the
// recording — returned "All candidate epochs were rejected or out of
// bounds." A wider window on a longer recording succeeded in the same
// sitting.
//
// Mechanism at source: epochData silently floored postMs at 50 ms
// (Math.max(50, ...)), so the requested 20 ms post window became
// 50 ms = 13 samples, end = 10 + 13 = 23 > 20 samples, and the epoch
// was rejected for exceeding bounds the handler itself had inflated.
// Cure: the requested window is the window (no silent floor), plus an
// explicit empty-window refusal when pre+post spans < 1 sample.
//
// Hermetic register harness mirroring neuro-lens-macros.test.js.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerNeuroActions from "../domains/neuro.js";
import { peelRedundantArtifactWrapper } from "../lib/lens-input-normalize.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "neuro", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`neuro.${name} not registered`);
  const rest = peelRedundantArtifactWrapper(input);
  const virtualArtifact = { id: null, domain: "neuro", type: "domain_action", data: rest, meta: {} };
  return fn(ctx, virtualArtifact, rest);
}

before(() => { registerNeuroActions(register); });

const ctx = { actor: { userId: "nuf2_a", id: "nuf2_a" }, userId: "nuf2_a" };

function importRecording(eventIndex) {
  // 20 samples, one channel, 256 Hz; one event at `eventIndex`.
  const rows = ["Fz", ...Array.from({ length: 20 }, (_, i) => String(Math.sin(i / 2)))].join("\n");
  const r = call("importSignal", ctx, {
    format: "csv", name: `nuf2-${eventIndex}`, sampleRate: 256, text: rows,
    events: [{ label: "target", sampleIndex: eventIndex, condition: "oddball" }],
  });
  assert.equal(r.ok, true, `import failed: ${r.error || ""}`);
  return r.result.recordingId;
}

describe("NU-F2 — epochData honours the requested window", () => {
  it("a fitting pre 10 ms / post 20 ms window epochs successfully", () => {
    const recordingId = importRecording(10);
    const r = call("epochData", ctx, { recordingId, preMs: 10, postMs: 20 });
    assert.equal(r.ok, true, `fitting window refused: ${r.error || ""}`);
    assert.equal(r.result.epochCount, 1);
    assert.equal(r.result.rejectedCount, 0);
    // preSamp = round(0.010*256) = 3, postSamp = round(0.020*256) = 5.
    assert.equal(r.result.epochLength, 8);
    assert.equal(r.result.postMs, 20);
    assert.equal(r.result.epochs[0].samples.length, 8);
    assert.equal(r.result.epochs[0].onset, 10);
  });

  it("a genuinely out-of-bounds window still refuses (guard)", () => {
    const recordingId = importRecording(1);
    const r = call("epochData", ctx, { recordingId, preMs: 10, postMs: 20 });
    assert.equal(r.ok, false);
    assert.match(r.error, /rejected or out of bounds/);
  });

  it("the shipped default window (200/800 ms) still refuses on a 20-sample recording (guard)", () => {
    const recordingId = importRecording(10);
    const r = call("epochData", ctx, { recordingId, preMs: 200, postMs: 800 });
    assert.equal(r.ok, false);
    assert.match(r.error, /rejected or out of bounds/);
  });
});
