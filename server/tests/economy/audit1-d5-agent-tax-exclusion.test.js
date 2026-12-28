// Audit 1 D5: AGENT_EXCLUDED_TAX_MACROS must be enforced at the agent
// dispatch surface (MCP execution bridge = chat-agent run_lens_action +
// external MCP), not just defined. Owner lens path (runMacro direct)
// is untouched.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runLensActionMcp, listLensActionsMcp } from "../../lib/mcp-execution-bridge.js";
import { findLensActions } from "../../lib/chat-agent.js";
import { AGENT_EXCLUDED_TAX_MACROS, isAgentExcludedTaxMacro } from "../../lib/tax-id.js";

const actor = { userId: "user_a", id: "user_a", scopes: ["*"] };
function lensActions() {
  const m = new Map();
  for (const key of [...AGENT_EXCLUDED_TAX_MACROS, "accounting.coa-list", "accounting.vendors-list"]) {
    m.set(key, () => ({ ok: true, result: { ran: key } }));
  }
  return m;
}

describe("D5 agent tax macro exclusion enforcement", () => {
  it("helper classifies every registry entry, nothing else", () => {
    for (const key of AGENT_EXCLUDED_TAX_MACROS) {
      const dot = key.indexOf(".");
      assert.equal(isAgentExcludedTaxMacro(key.slice(0, dot), key.slice(dot + 1)), true, key);
    }
    assert.equal(isAgentExcludedTaxMacro("accounting", "coa-list"), false);
    assert.equal(isAgentExcludedTaxMacro("accounting", "vendors-list"), false);
  });
  it("bridge run_lens_action refuses every excluded tax macro, handler never runs", async () => {
    let ran = 0;
    const m = lensActions();
    for (const k of m.keys()) m.set(k, () => { ran++; return { ok: true }; });
    for (const key of AGENT_EXCLUDED_TAX_MACROS) {
      const dot = key.indexOf(".");
      const r = await runLensActionMcp(null,
        { domain: key.slice(0, dot), action: key.slice(dot + 1), params: {}, approval: true },
        null, { actor, lensActions: m });
      assert.equal(r.ok, false, key);
      assert.equal(r.reason, "agent_tax_macro_excluded", key);
    }
    assert.equal(ran, 0);
  });
  it("bridge list_lens_actions hides excluded tax macros, keeps ordinary ones", async () => {
    const r = await listLensActionsMcp(null, { domain: "accounting" }, null, { actor, lensActions: lensActions() });
    assert.equal(r.ok, true, JSON.stringify(r));
    const names = r.actions.map((a) => `accounting.${a.action}`);
    for (const key of AGENT_EXCLUDED_TAX_MACROS) assert.equal(names.includes(key), false, key);
    assert.ok(names.includes("accounting.coa-list"));
  });
  it("find_lens_actions discovery never surfaces excluded tax macros", async () => {
    const hits = await findLensActions("efile 1099 fire vendors create customers tax", lensActions(), { limit: 25 });
    for (const h of hits) assert.equal(AGENT_EXCLUDED_TAX_MACROS.includes(h.key), false, h.key);
  });
});
