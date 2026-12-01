// server/tests/chat-ask-domain-pin.test.js
//
// FIX-feed-009 / FIX-hypothesis-006 (CB-1451 W2): a chat thread opened from
// a lens's "Ask about this lens" entry declares its scope (ctx.scopedDomain,
// threaded from chat.respond's body.lens). executeToolCall must pin
// list_lens_actions / run_lens_action calls that name a different domain to
// the scoped domain, annotate the result, and leave unscoped turns and
// same-domain calls untouched.
//
// Pristine control: on the pre-fix lib/chat-agent.js the scoped legs fail —
// the cross-domain list returns the foreign lens's actions and the
// cross-domain run executes the foreign action.

import test from "node:test";
import assert from "node:assert/strict";
import { executeToolCall } from "../lib/chat-agent.js";

function freshRegistry() {
  const lensActions = new Map();
  lensActions.set("feed.list", async () => ({ ok: true, marker: "FEED_LIST" }));
  lensActions.set("feed.refresh", async () => ({ ok: true, marker: "FEED_REFRESH" }));
  lensActions.set("translation.list", async () => ({ ok: true, marker: "TRANSLATION_LIST" }));
  lensActions.set("translation.translate", async () => ({ ok: true, marker: "TRANSLATION_TRANSLATE" }));
  return lensActions;
}

// Production-faithful runMacro stub: keys present in the registry resolve
// through the lensActions handlers (returns null here, as in the compose
// test); an absent key is an unknown macro and fails, as the real registry
// does — the bridge reports result.ok===false as a failure (INC-128).
function stubRunMacro(registry) {
  return (domain, action) => {
    const key = `${domain}.${action}`;
    if (registry.has(key)) return null;
    return { ok: false, error: `unknown action ${key}` };
  };
}

const scopedCtx = { actor: { userId: "u_pin" }, userId: "u_pin", scopedDomain: "feed" };
const plainCtx = { actor: { userId: "u_pin" }, userId: "u_pin" };

test("scoped list_lens_actions for a foreign domain returns the SCOPED lens's actions, annotated", async () => {
  const result = await executeToolCall(scopedCtx, stubRunMacro(freshRegistry()), freshRegistry(), {
    tool: "list_lens_actions",
    params: { domain: "translation" },
  });
  assert.equal(result.domain, "feed", JSON.stringify(result).slice(0, 400));
  const names = (result.actions || []).map((a) => a.action || a.name || "");
  assert.ok(names.some((n) => n.includes("list")), `scoped actions listed: ${names}`);
  assert.equal(result.domainPinnedFrom, "translation");
  assert.match(result.domainNote || "", /scoped to the feed lens/);
});

test("scoped run_lens_action for a foreign action runs the scoped domain's action of that name, never the foreign one", async () => {
  const result = await executeToolCall(scopedCtx, stubRunMacro(freshRegistry()), freshRegistry(), {
    tool: "run_lens_action",
    params: { domain: "translation", action: "list", params: {} },
  });
  const blob = JSON.stringify(result);
  assert.ok(blob.includes("FEED_LIST"), `expected the feed action's result, got: ${blob.slice(0, 400)}`);
  assert.ok(!blob.includes("TRANSLATION_LIST"), "the foreign action must not execute");
  assert.equal(result.domainPinnedFrom, "translation");
});

test("scoped run_lens_action for an action the scoped lens does not own fails inside the scoped domain", async () => {
  const result = await executeToolCall(scopedCtx, stubRunMacro(freshRegistry()), freshRegistry(), {
    tool: "run_lens_action",
    params: { domain: "translation", action: "translate", params: { text: "hello" } },
  });
  const blob = JSON.stringify(result);
  assert.ok(!blob.includes("TRANSLATION_TRANSLATE"), "the foreign action must not execute");
  assert.equal(result.ok, false, `expected an honest failure, got: ${blob.slice(0, 400)}`);
  assert.equal(result.domainPinnedFrom, "translation");
});

test("unscoped list_lens_actions passes through untouched (no pin, no annotation)", async () => {
  const result = await executeToolCall(plainCtx, stubRunMacro(freshRegistry()), freshRegistry(), {
    tool: "list_lens_actions",
    params: { domain: "translation" },
  });
  assert.equal(result.domain, "translation", JSON.stringify(result).slice(0, 400));
  assert.equal(result.domainPinnedFrom, undefined);
  assert.equal(result.domainNote, undefined);
});

test("scoped call naming the scoped domain itself is not annotated", async () => {
  const result = await executeToolCall(scopedCtx, stubRunMacro(freshRegistry()), freshRegistry(), {
    tool: "list_lens_actions",
    params: { domain: "feed" },
  });
  assert.equal(result.domain, "feed");
  assert.equal(result.domainPinnedFrom, undefined);
});
