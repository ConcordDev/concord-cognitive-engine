// CK-RS-10, second cut (the replay's acceptance failure on PR #2800):
// the design summary carried the research disposition from the start —
// small JSON, early fields, quotable notes — and the reply still never
// stated it, because the conkay_design tool-result formatter never
// directed the model to. The formatter lifts the verdict and the
// overall size into its imperative header for exact quotation; the
// disposition now rides the same header. These pins drive the real
// formatter over the real solver summary for the acceptance case.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatToolResults } from "../lib/chat-agent.js";
import { solveDesignText, summarizeDesignSolve } from "../lib/conkay/nlp-design-intent.js";

const headerOf = (text) => text.split("\n").slice(0, 3).join("\n");

describe("conkay_design formatter — the RS-10 disposition in the header", () => {
  it("the acceptance case: defaulted inputs are stated in the header, with value, status and blocked checks", () => {
    const summary = summarizeDesignSolve(solveDesignText("Design a wall bracket to hold a 50 kg load. I haven't chosen a material."));
    const out = formatToolResults([{ tool: "conkay_design", ok: true, result: summary }]);
    const header = headerOf(out);
    assert.match(header, /DEFAULTED INPUTS/);
    assert.match(header, /material — the checks ran on steel-a36, an uncited default/);
    assert.match(header, /research step is queued/);
    assert.match(header, /beam\.allowable-stress/);
    assert.match(header, /never present a defaulted value as the user's choice/);
  });

  it("a named material produces no DEFAULTED INPUTS line for the material", () => {
    const summary = summarizeDesignSolve(solveDesignText("Design a steel wall bracket, 200 mm arm, to hold a 50 kg load."));
    const out = formatToolResults([{ tool: "conkay_design", ok: true, result: summary }]);
    assert.ok(!/DEFAULTED INPUTS[^\\n]*material/.test(headerOf(out)), "no material default is claimed when the user named one");
    assert.ok(!summary.research, "the summary itself carries no research block for a fully-named brief");
  });
});
