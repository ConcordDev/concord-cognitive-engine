// Lens activity — a FAILED write is recorded by name (Pair 2 Batch 1, F6).
//
// Review 2's batch-cycle re-walk (2026-12-02): the expedition-journal
// writes the server refused ("unknown world:") were recorded NOWHERE —
// the /api/lens/run route called the activity recorder only for
// successful runs. The recorder now also fires for failed write-shaped
// actions, and the row's message names the failure through
// lensActivityMessage. This suite pins that message shape: the success
// form is byte-identical to the recorder's original inline composition,
// and the failure form appends the refusal, truncated at 120 chars.

import test from "node:test";
import assert from "node:assert/strict";

import { lensActivityMessage } from "../lib/lens-activity-labels.js";

test("success message is the original verb: object composition", () => {
  const msg = lensActivityMessage(
    "expedition-journal", "entry-add",
    { worldId: "cyber", text: "Shore leave notes" },
    { entry: { id: "entry-1" } },
    undefined,
  );
  assert.equal(msg, "entry add: Shore leave notes");
});

test("success message with no object is the bare verb", () => {
  const msg = lensActivityMessage(
    "expedition-journal", "mark-stage",
    { worldId: "cyber", stageId: "arrive", done: true },
    { world: { worldId: "cyber" } },
    undefined,
  );
  assert.equal(msg, "mark stage");
});

test("a failed write's message names the refusal", () => {
  const msg = lensActivityMessage(
    "expedition-journal", "entry-add",
    { worldId: "cyber", text: "Shore leave notes" },
    { ok: false, error: "unknown world: " },
    "unknown world: ",
  );
  assert.equal(msg, "entry add: Shore leave notes — failed (unknown world: )");
});

test("a failed write with no object still names the action and the refusal", () => {
  const msg = lensActivityMessage(
    "expedition-journal", "mark-stage",
    { worldId: "cyber", stageId: "arrive", done: true },
    { ok: false, error: "unknown world: " },
    "unknown world: ",
  );
  assert.equal(msg, "mark stage — failed (unknown world: )");
});

test("a long refusal is truncated in the message", () => {
  const long = "x".repeat(300);
  const msg = lensActivityMessage("expedition-journal", "mark-stage", {}, {}, long);
  assert.equal(msg, `mark stage — failed (${"x".repeat(120)})`);
});
