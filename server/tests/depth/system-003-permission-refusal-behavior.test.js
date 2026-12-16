import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatToolResults } from "../../lib/chat-agent.js";

// FIX-system-003: Ask about System exposed the raw tool name. A gated
// System action fails with "Insufficient permissions" (honest — System
// is admin-only), but the tool result fed to the model carried the raw
// tool name ("[TOOL_RESULT: run_lens_action] Error: Insufficient
// permissions"), and the model echoed it into the user-facing answer
// ("I couldn't complete run_lens_action: ..."). The cure strips the
// raw tool name from a permission failure in formatToolResults and
// gives the model a plain-language refusal to explain instead.

describe("FIX-system-003 permission refusal (formatToolResults)", () => {
  const permissionFailure = {
    tool: "run_lens_action",
    ok: false,
    domain: "system",
    action: "status",
    error: "Insufficient permissions",
    reason: null,
  };

  it("a permission failure names no raw tool and no internal error", () => {
    const rendered = formatToolResults([permissionFailure]);
    assert.ok(!rendered.includes("run_lens_action"), "raw tool name must not reach the model");
    assert.ok(!rendered.includes("Insufficient permissions"), "internal error text must not reach the model");
    assert.ok(!rendered.includes("system.status"), "domain.action must not leak either");
    assert.match(rendered, /not available to your account/i, "plain-language refusal must be present");
    assert.match(rendered, /do not name the tool/i, "the model must be told not to name the tool");
  });

  it("a permission failure does not carry a retry hint", () => {
    const withHint = { ...permissionFailure, retryHint: "[TOOL_CALL: {\"tool\": \"list_lens_actions\"}]" };
    const rendered = formatToolResults([withHint]);
    assert.ok(!rendered.includes("run_lens_action"), "raw tool name must not reach the model");
    assert.ok(!rendered.includes("list_lens_actions"), "no retry hint on a denial — retrying cannot help");
  });

  it("a non-permission failure still renders with the tool name and hint (regression pin)", () => {
    const paramFailure = {
      tool: "run_lens_action",
      ok: false,
      domain: "fitness",
      action: "workout-plan-generate",
      error: "run_lens_action is missing action",
      retryHint: "[TOOL_CALL: {\"tool\": \"list_lens_actions\", \"params\": {\"domain\": \"fitness\"}}]",
    };
    const rendered = formatToolResults([paramFailure]);
    assert.match(rendered, /\[TOOL_RESULT: run_lens_action\]/, "tool name stays for a correctable failure");
    assert.match(rendered, /missing action/, "error stays for a correctable failure");
    assert.match(rendered, /list_lens_actions/, "retry hint stays so the model can self-correct");
  });

  it("a generic lens-action failure still renders with the tool name (regression pin)", () => {
    const genericFailure = {
      tool: "run_lens_action",
      ok: false,
      domain: "music",
      action: "ingest-itunes",
      error: "lens action failed",
    };
    const rendered = formatToolResults([genericFailure]);
    assert.match(rendered, /\[TOOL_RESULT: run_lens_action\]/, "tool name stays for a generic failure");
    assert.match(rendered, /lens action failed/, "error stays for a generic failure");
  });
});
