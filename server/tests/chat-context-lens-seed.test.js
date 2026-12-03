// chat-context-lens-seed.test.js — Pair 2 Batch 1, Commonsense F9
// (B11). F9's badge arm: every lens toolbar promises "Ask about
// <lens> — N DTUs" (N = the lens's DTU total) and links to the chat
// page's Context Working Set. That view is served by the
// chat.context macro, which accepted the lens and ignored it — the
// harvest ran with an empty candidate set, so the working set read
// 0 and named none, whatever the badge said.
//
// The cure is wiring inside the macro: when a lens is named, the
// working set is seeded with the lens's DTUs for the viewer (the
// same set the badge counts). server.js cannot be imported by a
// unit test, so this suite pins the wiring in source; the behaviour
// it feeds (a seeded harvest) is covered by
// chat-context-pipeline.test.js, and the end-to-end leg is the
// checker's post-ship re-walk (badge number vs the working set the
// destination names).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const serverSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../server.js"), "utf8");

function macroSlice() {
  const start = serverSrc.indexOf('register("chat", "context"');
  assert.ok(start >= 0, "the chat.context registration exists");
  const end = serverSrc.indexOf('register("chat", "summary"', start);
  assert.ok(end > start, "the registration slice is bounded");
  return serverSrc.slice(start, end);
}

describe("chat.context — the named lens seeds the working set", () => {
  it("derives the seed from the viewer's visible DTUs in that domain", () => {
    const slice = macroSlice();
    assert.match(slice, /userVisibleDTUs\(viewerId\)\.filter\(\(d\) => d && d\.domain === lensName\)/);
  });

  it("passes the seed to the harvest instead of an empty set", () => {
    const slice = macroSlice();
    assert.match(slice, /workingSetDtus,\s*\}\);/);
    assert.doesNotMatch(slice, /workingSetDtus: \[\]/);
  });

  it("only seeds for a named lens (chat / no-lens keeps the old assembly)", () => {
    const slice = macroSlice();
    assert.match(slice, /lensName !== "chat"/);
  });
});
