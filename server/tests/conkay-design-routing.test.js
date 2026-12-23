// The quick single-part tool must not answer for things it cannot do: a hollow
// section, or a change to a build the person already has open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOLLOW_SECTION_RE, STARTS_NEW_RE } from "../lib/conkay/ask-words.js";
import { executeToolCall } from "../lib/chat-agent.js";

const design = (text, ctx = {}) => executeToolCall({ userPrompt: text, ...ctx }, async () => ({}), new Map(), { tool: "conkay_design", params: { text } });

test("a tube, channel or angle goes to the builder, with what to call", async () => {
  for (const t of ["a 50 x 50 mm square tube, 3 mm wall, 1 m long, holding 2 kN", "a C channel beam 2 m long under 1 kN"]) {
    assert.match(t, HOLLOW_SECTION_RE);
    const r = await design(t);
    assert.equal(r.reason, "section_not_here", JSON.stringify(r).slice(0, 300));
    assert.match(r.retryHint, /conkay_build/);
  }
});

test("with a build open, a change goes to that build; a new thing does not", async () => {
  const r = await design("make the legs 20 mm thicker", { openBuildId: "bld_1" });
  assert.equal(r.reason, "build_open", JSON.stringify(r).slice(0, 300));
  assert.match(r.retryHint, /bld_1/);
  assert.match("design a new shelf bracket", STARTS_NEW_RE);
  assert.doesNotMatch("make the legs 20 mm thicker", STARTS_NEW_RE);
  assert.notEqual((await design("design a new steel plate bracket 100 mm long holding 500 N", { openBuildId: "bld_1" })).reason, "build_open");
});
