// Audit finding 9 — Ask honesty (events-004 and the five no-reply tickets).
//
// deterministicFallbackReply is the server's honest error when the chat
// pipeline produced NO reply for a substantive question. It said "I don't
// have an answer for that right now" but never named WHY — the user could
// not tell whether the answering brain was unreachable or the pipeline
// returned nothing. The fallback now names the failure mode: the caller
// (toUI) passes the reason it knows — brain unreachable, or the pipeline
// produced no reply.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../server.js", import.meta.url), "utf8");

function extractFn(name) {
  const start = SRC.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} present`);
  let parens = 0; let i = SRC.indexOf("(", start);
  for (; i < SRC.length; i++) {
    if (SRC[i] === "(") parens++;
    else if (SRC[i] === ")") { parens--; if (parens === 0) { i++; break; } }
  }
  i = SRC.indexOf("{", i);
  let depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === "{") depth++;
    else if (SRC[i] === "}") { depth--; if (depth === 0) break; }
  }
  return SRC.slice(start, i + 1);
}

describe("finding 9 — the fallback names the failure mode", () => {
  // eslint-disable-next-line no-new-func -- server.js is a monolith (not importable), so the test executes the function body sliced out of it, as ask-genera-a3 does
  const fallback = new Function(`${extractFn("deterministicFallbackReply")}; return deterministicFallbackReply;`)();

  it("a brain-unreachable failure says the brain isn't reachable", () => {
    const out = fallback({ body: { mode: "chat", message: "How many campaigns do I have?" } }, "brain_unreachable");
    assert.match(out, /don't have an answer/i);
    assert.match(out, /brain/i, "the failure mode must be named: " + out);
    assert.match(out, /reach/i, out);
  });

  it("a pipeline-empty failure says nothing came back", () => {
    const out = fallback({ body: { mode: "chat", message: "How many campaigns do I have?" } }, "pipeline_empty");
    assert.match(out, /don't have an answer/i);
    assert.match(out, /nothing came back/i, out);
  });

  it("no reason given keeps the old honest text", () => {
    const out = fallback({ body: { mode: "chat", message: "How many campaigns do I have?" } });
    assert.match(out, /don't have an answer/i);
    assert.ok(!out.includes("Concord is up"), out);
  });

  it("a cold start (nothing asked) still keeps the greeting", () => {
    const out = fallback({ body: { mode: "chat", message: "   " } }, "brain_unreachable");
    assert.match(out, /Concord is up/);
  });
});
