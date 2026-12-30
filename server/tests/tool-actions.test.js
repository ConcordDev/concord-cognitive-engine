// Verified outcomes, person confirmation, undo journal, background
// containment, and tool budgets (lib/tool-actions/*) plus their wiring
// into the MCP bridge and the cockpit executor/menu.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Database from "better-sqlite3";

import {
  TOOL_OUTCOMES, classifyToolOutcome, annotateOutcome,
} from "../lib/tool-actions/outcome.js";
import {
  confirmationRequirement, mintConfirmationToken, verifyConfirmationToken, parseConfirmationToken,
  verifyAndClaimConfirmation,
} from "../lib/tool-actions/confirmation.js";
import {
  cleanReversal, registerUndo, listUndo, undoEntry, claimUndo,
} from "../lib/tool-actions/undo-journal.js";
import {
  classifyToolAccess, validateAgentToolSet, containAgentToolSet, fetchGuardedPage,
} from "../lib/tool-actions/containment.js";
import {
  briefDescription, selectToolsWithinBudget, runRoutingBench,
} from "../lib/tool-actions/tool-budget.js";
import { ROUTING_CASES } from "../lib/tool-actions/routing-cases.js";
import { keyIdForRawPublic } from "../lib/receipts/attest.js";
import { authorizeBridgeCall, BRIDGE_RISK } from "../lib/mcp-hermes-identity.js";
import { runLensActionMcp } from "../lib/mcp-execution-bridge.js";
import { MCP_TOOLS, listMcpTools, callMCPTool, mcpToolRisk } from "../lib/mcp-tools.js";
import { buildToolMenu } from "../lib/cockpit/tool-menu.js";
import { runTool } from "../lib/cockpit/executor.js";
import { up as up595, down as down595 } from "../migrations/595_tool_action_journal.js";
import express from "express";
import { mountCockpitRoutes } from "../routes/cockpit.js";

function testKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  const raw = Buffer.from(der.subarray(der.length - 32));
  return {
    key: { privateKey, keyId: keyIdForRawPublic(raw), publicKeyB64: raw.toString("base64") },
    publicKeys: { [keyIdForRawPublic(raw)]: raw.toString("base64") },
  };
}

// ── Outcome taxonomy ──────────────────────────────────────────────────

test("outcome: the five outcomes classify conservatively", () => {
  assert.deepEqual([...TOOL_OUTCOMES], ["done", "unverified", "failed", "ask", "started"]);
  assert.equal(classifyToolOutcome({ ok: true, results: [1] }, { risk: "read" }), "done");
  assert.equal(classifyToolOutcome({ ok: true, id: "x" }, { risk: "write" }), "unverified");
  // Self-claimed evidence is forgeable and never counts as verified.
  assert.equal(classifyToolOutcome({ ok: true, id: "x", signed: true }, { risk: "write" }), "unverified");
  assert.equal(classifyToolOutcome({ ok: true, verified: true, readBack: true }, { risk: "write" }), "unverified");
  assert.equal(classifyToolOutcome({ ok: true, receipt: { hash: "abc", signature: "x" } }, { risk: "high" }), "unverified");
  assert.equal(classifyToolOutcome({ ok: true, result: { verified: true, signed: true, receipt: { digest: "y" } } }, { risk: "write" }), "unverified");
  assert.equal(classifyToolOutcome({ ok: true, outcome: "done", signed: true }), "unverified"); // unknown risk
  assert.equal(classifyToolOutcome({ ok: true, id: "x" }), "unverified"); // unknown risk
  assert.equal(classifyToolOutcome({ ok: true, id: "x" }, { risk: "write", verified: true }), "done");
  assert.equal(classifyToolOutcome({ ok: false, error: "no" }), "failed");
  assert.equal(classifyToolOutcome({ ok: false, reason: "approval_required" }), "ask");
  assert.equal(classifyToolOutcome({ ok: false, errorClass: "needs_confirm" }), "ask");
  assert.equal(classifyToolOutcome({ ok: true, status: "running" }), "started");
  assert.equal(classifyToolOutcome({ ok: true, dry_run: true }), "unverified");
  // A claimed "done" without evidence on a write is downgraded.
  assert.equal(classifyToolOutcome({ ok: true, outcome: "done" }, { risk: "high" }), "unverified");
  // A failed call is never done, whatever it claims.
  assert.equal(classifyToolOutcome({ ok: false, outcome: "done", error: "x" }), "failed");
});

test("outcome: annotate copies, never mutates, passes non-objects through", () => {
  const r = { ok: true };
  const out = annotateOutcome(r, { risk: "read" });
  assert.equal(out.outcome, "done");
  assert.equal(r.outcome, undefined);
  assert.equal(annotateOutcome("text"), "text");
  assert.equal(annotateOutcome(null), null);
});

// ── Confirmation split and tokens ─────────────────────────────────────

test("confirmation: split is by reversibility", () => {
  assert.equal(confirmationRequirement({ risk: "read" }), "none");
  assert.equal(confirmationRequirement({ risk: "compute" }), "none");
  assert.equal(confirmationRequirement({ risk: "write" }), "journal");
  assert.equal(confirmationRequirement({ risk: "high", reversible: true }), "journal");
  assert.equal(confirmationRequirement({ risk: "high" }), "token");
  assert.equal(confirmationRequirement({ risk: "write", reversible: false }), "token");
  assert.equal(confirmationRequirement({ risk: "high", reversible: false }), "token");
  assert.equal(confirmationRequirement({ risk: "write", reversible: undefined }), "journal"); // legacy, undeclared
});

test("confirmation: a token binds actor, tool, and exact args, and expires", () => {
  const { key, publicKeys } = testKey();
  const now = Date.now();
  const { token } = mintConfirmationToken(
    { actorId: "u1", tool: "run_lens_action:notes.delete", args: { id: "n1" }, now }, key,
  );
  const expect = { actorId: "u1", tool: "run_lens_action:notes.delete", args: { id: "n1" } };
  assert.equal(verifyConfirmationToken(token, { expect, publicKeys, now }).valid, true);
  assert.equal(verifyConfirmationToken(token, { expect: { ...expect, args: { id: "n2" } }, publicKeys, now }).reason, "args_mismatch");
  assert.equal(verifyConfirmationToken(token, { expect: { ...expect, actorId: "u2" }, publicKeys, now }).reason, "actor_mismatch");
  assert.equal(verifyConfirmationToken(token, { expect: { ...expect, tool: "run_lens_action:notes.create" }, publicKeys, now }).reason, "tool_mismatch");
  assert.equal(verifyConfirmationToken(token, { expect, publicKeys, now: now + 6 * 60 * 1000 }).reason, "expired");
  assert.equal(verifyConfirmationToken("yes", { expect, publicKeys, now }).valid, false);
  assert.equal(verifyConfirmationToken(token.slice(0, -4) + "AAAA", { expect, publicKeys, now }).valid, false);
});

test("confirmation: a claimed token cannot be replayed; no database fails closed", () => {
  const { key, publicKeys } = testKey();
  const db = new Database(":memory:");
  const { token } = mintConfirmationToken({ actorId: "u1", tool: "t", args: {} }, key);
  const opts = { expect: { actorId: "u1", tool: "t", args: {} }, publicKeys };
  assert.equal(verifyAndClaimConfirmation(db, token, opts).valid, true);
  assert.equal(verifyAndClaimConfirmation(db, token, opts).reason, "already_used");
  const second = mintConfirmationToken({ actorId: "u1", tool: "t", args: {} }, key).token;
  assert.equal(verifyAndClaimConfirmation(null, second, opts).reason, "claim_unavailable");
});

test("bridge authorization: caller flags are not a confirmation", () => {
  const actor = { id: "svc", scopes: ["mcp:lens:high"] };
  const base = { actor, tool: "run_lens_action", risk: BRIDGE_RISK.HIGH, domain: "notes" };
  assert.equal(authorizeBridgeCall(base).reason, "approval_required");
  assert.equal(authorizeBridgeCall({ ...base, approval: true }).reason, "approval_required");
  assert.equal(authorizeBridgeCall({ ...base, approvalToken: "anything" }).reason, "approval_required");
  assert.equal(authorizeBridgeCall({ ...base, personApproved: true }).ok, true);
  assert.equal(authorizeBridgeCall({ ...base, confirmationVerified: true }).ok, true);
});

// ── Bridge wiring: ask, token, journal, undo ──────────────────────────

function bridgeSetup() {
  const db = new Database(":memory:");
  const calls = [];
  const lensActions = new Map([
    ["notes.create", async (_ctx, _a, input) => {
      calls.push(["create", input]);
      return { ok: true, id: "n1", undo: { domain: "notes", action: "update", params: { id: "n1", approval: true } } };
    }],
    ["notes.update", async (_ctx, _a, input) => { calls.push(["update", input]); return { ok: true, updated: input.id }; }],
    ["notes.delete", async (_ctx, _a, input) => { calls.push(["delete", input]); return { ok: true, deleted: input.id }; }],
  ]);
  const actor = { id: "u1", userId: "u1", scopes: ["mcp:lens:read", "mcp:lens:compute", "mcp:lens:write", "mcp:lens:high"] };
  return { db, calls, lensActions, actor };
}

test("bridge: a reversible write journals; an unverified reversal is uncertain, never undone or retried", async () => {
  const { db, calls, lensActions, actor } = bridgeSetup();
  const r = await runLensActionMcp(db,
    { domain: "notes", action: "create", params: { title: "hi" } },
    null, { actor, lensActions });
  assert.equal(r.ok, true);
  assert.equal(r.outcome, "unverified"); // ran, but no signed evidence
  assert.ok(r.undoId);
  const entries = listUndo(db, "u1");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].undoable, true);
  assert.deepEqual(entries[0].reversal.params, { id: "n1" }); // approval key stripped

  const undone = await callMCPTool(db, "tool_undo", { id: r.undoId }, null, { actor, lensActions });
  // The reversal ran but nothing verified it: not undone, and the
  // entry is uncertain so it cannot be applied a second time.
  assert.equal(undone.ok, false);
  assert.equal(undone.reason, "reversal_unverified");
  assert.equal(undone.status, "uncertain");
  assert.deepEqual(calls.map((c) => c[0]), ["create", "update"]);
  assert.equal(listUndo(db, "u1").find((e) => e.id === r.undoId).status, "uncertain");
  assert.equal(listUndo(db, "u1").find((e) => e.id === r.undoId).uncertain, true);
  const again = await callMCPTool(db, "tool_undo", { id: r.undoId }, null, { actor, lensActions });
  assert.equal(again.ok, false);
  assert.equal(again.reason, "undo_uncertain");
  assert.deepEqual(calls.map((c) => c[0]), ["create", "update"]); // no duplicate reversal
});

test("bridge: an action that cannot be undone asks, then runs on a person token once", async () => {
  const { db, calls, lensActions, actor } = bridgeSetup();
  const args = { domain: "notes", action: "delete", params: { id: "n1" } };
  const asked = await runLensActionMcp(db, { ...args, approval: true }, null, { actor, lensActions });
  assert.equal(asked.ok, false);
  assert.equal(asked.outcome, "ask");
  assert.equal(calls.length, 0);

  // Mint with an injected key by way of the environment-free path:
  // the bridge verifies against published keys, so set the signing key.
  const { key } = testKey();
  const pem = key.privateKey.export({ format: "pem", type: "pkcs8" });
  const prev = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = pem;
  const { resetSigningKeyCache } = await import("../lib/receipts/attest.js");
  resetSigningKeyCache();
  try {
    const { token } = mintConfirmationToken({
      actorId: "u1", tool: "run_lens_action:notes.delete", args: { id: "n1" },
    });
    const ran = await runLensActionMcp(db, { ...args, approval_token: token }, null, { actor, lensActions });
    assert.equal(ran.ok, true);
    assert.equal(calls.length, 1);
    const replay = await runLensActionMcp(db, { ...args, approval_token: token }, null, { actor, lensActions });
    assert.equal(replay.ok, false);
    assert.equal(replay.outcome, "ask");
    assert.equal(replay.confirmation, "already_used");
    assert.equal(calls.length, 1);
  } finally {
    if (prev === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY = prev;
    resetSigningKeyCache();
  }
});

test("bridge: a preview does not burn a confirmation token", async () => {
  const { db, lensActions, actor } = bridgeSetup();
  const { key } = testKey();
  const prev = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = key.privateKey.export({ format: "pem", type: "pkcs8" });
  const { resetSigningKeyCache } = await import("../lib/receipts/attest.js");
  resetSigningKeyCache();
  try {
    const { token } = mintConfirmationToken({
      actorId: "u1", tool: "run_lens_action:notes.delete", args: { id: "n9" },
    });
    const preview = await runLensActionMcp(db,
      { domain: "notes", action: "delete", params: { id: "n9" }, dry_run: true, approval_token: token },
      null, { actor, lensActions });
    assert.equal(preview.outcome, "unverified");
    const ran = await runLensActionMcp(db,
      { domain: "notes", action: "delete", params: { id: "n9" }, approval_token: token },
      null, { actor, lensActions });
    assert.equal(ran.ok, true);
  } finally {
    if (prev === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY = prev;
    resetSigningKeyCache();
  }
});

// ── Undo journal units ────────────────────────────────────────────────

test("undo journal: ownership, expiry, missing reversal, failed reversal releases", async () => {
  const db = new Database(":memory:");
  const now = Date.now();
  const noReversal = registerUndo(db, { actorId: "u1", tool: "t", now });
  assert.equal(listUndo(db, "u1")[0].undoable, false);
  assert.equal((await undoEntry(db, { id: noReversal, actorId: "u1", execute: async () => ({ ok: true }) })).reason,
    "no_reversal_registered");

  const id = registerUndo(db, {
    actorId: "u1", tool: "t", reversal: { domain: "notes", action: "remove", params: { id: "n1" } }, now,
  });
  assert.equal((await undoEntry(db, { id, actorId: "u2", execute: async () => ({ ok: true }) })).reason, "not_found");
  const failed = await undoEntry(db, { id, actorId: "u1", execute: async () => ({ ok: false, error: "no" }) });
  assert.equal(failed.ok, false);
  const retried = await undoEntry(db, { id, actorId: "u1", execute: async () => ({ ok: true, outcome: "done" }) });
  assert.equal(retried.ok, true);
  assert.equal(retried.status, "undone");

  const old = registerUndo(db, {
    actorId: "u1", tool: "t", reversal: { domain: "notes", action: "remove", params: {} },
    ttlMs: 1000, now: now - 60_000,
  });
  assert.equal((await undoEntry(db, { id: old, actorId: "u1", execute: async () => ({ ok: true }), now })).reason, "expired");
  assert.equal(cleanReversal({ domain: "a b", action: "x" }), null);
  assert.equal(cleanReversal(null), null);
  assert.deepEqual(
    cleanReversal({ domain: "notes", action: "remove", params: { id: "n1", api_key: "x", token: "y" } }).params,
    { id: "n1" },
  );
});

test("migration 595 creates and drops the journal tables", () => {
  const db = new Database(":memory:");
  up595(db);
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  assert.ok(names.includes("tool_confirmation_claims"));
  assert.ok(names.includes("tool_undo_journal"));
  down595(db);
  const after = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  assert.ok(!after.includes("tool_undo_journal"));
});

// ── Containment ───────────────────────────────────────────────────────

test("containment: classification and agent-set rules", () => {
  assert.equal(classifyToolAccess("web_search"), "web_read");
  assert.equal(classifyToolAccess("dtu_search"), "memory_read");
  assert.equal(classifyToolAccess("create_dtu", { risk: "write" }), "acting");
  assert.equal(classifyToolAccess("lens:notes.create"), "acting");
  assert.equal(classifyToolAccess("run_compute", { risk: "compute" }), "compute");
  assert.equal(classifyToolAccess("browser_act", { risk: "read" }), "acting");
  assert.equal(classifyToolAccess("textbook_lookup", { risk: "read" }), "read");
  assert.equal(classifyToolAccess("textbook_lookup"), "acting"); // unknown: contained until classified
  assert.equal(classifyToolAccess("brand_new_tool", { risk: "mystery" }), "acting");
  for (const t of ["search_web", "web_fetch", "browse_url", "get_live_data"]) {
    assert.equal(classifyToolAccess(t), "web_read", t);
  }
  for (const t of ["dtu_neighbors", "search_dtus", "memory_read", "experience_get_memory",
    "atlas_search", "embedding_search", "reflect_search"]) {
    assert.equal(classifyToolAccess(t), "memory_read", t);
  }
  assert.equal(validateAgentToolSet(["search_web", "memory_read"]).ok, false);
  assert.equal(validateAgentToolSet(["web_fetch", "reflect_search"]).violations[0].rule,
    "web_and_memory_same_agent");

  const spec = (id) => ({ web_search: { risk: "read" }, dtu_search: { risk: "read" }, create_dtu: { risk: "write" } })[id] || null;
  const mixed = validateAgentToolSet(["web_search", "dtu_search"], { getSpec: spec });
  assert.equal(mixed.ok, false);
  assert.equal(mixed.violations[0].rule, "web_and_memory_same_agent");
  const unattended = validateAgentToolSet(["create_dtu"], { unattended: true, getSpec: spec });
  assert.equal(unattended.violations[0].rule, "unattended_acting_tool");
  const contained = containAgentToolSet(["web_search", "dtu_search", "create_dtu"], { unattended: true, getSpec: spec });
  assert.deepEqual(contained.tools, ["web_search"]);
  assert.equal(contained.dropped.length, 2);
});

test("containment: guarded fetch refuses private targets", async () => {
  const r = await fetchGuardedPage("http://127.0.0.1:5050/admin");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "target_blocked");
  const meta = await fetchGuardedPage("http://169.254.169.254/latest/meta-data/");
  assert.equal(meta.ok, false);
});

test("containment: an unattended menu offers no acting tool", async () => {
  const menu = await buildToolMenu({
    goal: "save a note about bridges", profile: "local-30b", unattended: true,
    allowTools: ["create_dtu", "web_search", "dtu_search"],
  });
  const ids = menu.menu.map((m) => m.id);
  assert.ok(!ids.includes("create_dtu"));
  assert.ok(menu.menu.every((m) => typeof m.brief === "string" && m.brief.length > 0));
});

test("containment: an unattended run cannot switch between web and memory reading", async () => {
  const db = new Database(":memory:");
  const { up: up501 } = await import("../migrations/501_cockpit_runs.js");
  up501(db);
  const store = await import("../lib/cockpit/run-store.js");
  const { run } = store.createRun(db, { userId: "u1", surface: "chat", goal: "g", budget: { unattended: true } });
  store.insertSteps(db, run.id, 1, [
    { id: "stp_1", goal: "search web", tool: "web_search", args: { query: "q" }, expects: [] },
    { id: "stp_2", goal: "search notes", tool: "dtu_search", args: { query: "q" }, expects: [] },
  ]);
  store.updateStep(db, "stp_1", { status: "done" });
  const step = store.listSteps(db, run.id)[1];
  let executed = false;
  const r = await runTool({
    db, run: store.getRun(db, run.id), step,
    call: { tool: "dtu_search", args: { query: "q" } },
    deps: { exec: async () => { executed = true; return { ok: true, result: {} }; } },
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.errorClass, "scope_denied");
  assert.equal(r.outcome, "failed");
});

// ── Budgets, briefs, routing bench ────────────────────────────────────

test("tool budget: briefs are one short line and selection respects caps", () => {
  assert.equal(briefDescription("First sentence here. Second sentence follows."), "First sentence here.");
  assert.ok(briefDescription("word ".repeat(60)).length <= 96);
  const tools = [
    { name: "alpha_tool", description: "Alpha does a long detailed thing with many words in it for testing." },
    { name: "beta_tool", description: "Beta does another detailed thing, also described at length here." },
    { name: "gamma_tool", description: "Gamma is the third detailed tool in this small catalog." },
  ];
  const capped = selectToolsWithinBudget(tools, { maxTools: 2 });
  assert.equal(capped.tools.length, 2);
  assert.equal(capped.truncated, true);
  assert.equal(capped.total, 3);
  const brief = selectToolsWithinBudget(tools, { brief: true, maxChars: 80 });
  assert.ok(brief.tools.length >= 1);
  assert.ok(brief.tools.every((t) => t.description === t.brief));
  assert.ok(brief.chars <= 80);
  // The cap binds the first tool too: nothing fits, honestly empty.
  const none = selectToolsWithinBudget(tools, { maxChars: 10 });
  assert.deepEqual(none.tools, []);
  assert.equal(none.chars, 0);
  assert.equal(none.truncated, true);
  // A too-large first tool does not block a smaller later one.
  const mixed = selectToolsWithinBudget(
    [{ name: "huge_tool", description: "x".repeat(200) }, { name: "tiny", description: "T." }],
    { maxChars: 20 },
  );
  assert.deepEqual(mixed.tools.map((t) => t.name), ["tiny"]);
  assert.ok(mixed.chars <= 20);
});

test("mcp catalog: every tool has a brief and budgeted listing truncates honestly", () => {
  assert.ok(MCP_TOOLS.every((t) => typeof t.brief === "string" && t.brief.length > 0 && t.brief.length <= 96));
  const listed = listMcpTools({ brief: true, maxTools: 5 });
  assert.equal(listed.tools.length, 5);
  assert.equal(listed.truncated, true);
  assert.equal(listed.total, MCP_TOOLS.length);
});

test("routing bench: published descriptions route the fixed requests", () => {
  const full = runRoutingBench(ROUTING_CASES, MCP_TOOLS);
  assert.ok(full.accuracy >= 0.9, `full accuracy ${full.accuracy}: ${JSON.stringify(full.misses)}`);
  const brief = runRoutingBench(ROUTING_CASES, MCP_TOOLS, { brief: true });
  assert.ok(brief.accuracy >= 0.9, `brief accuracy ${brief.accuracy}: ${JSON.stringify(brief.misses)}`);
});

test("routing bench: a tie at the top is a miss, reported tied", () => {
  const tools = [
    { name: "alpha_search", description: "Search the saved notes by keyword." },
    { name: "beta_search", description: "Search the saved notes by keyword." },
    { name: "gamma_other", description: "Cook dinner slowly." },
  ];
  const tied = runRoutingBench([{ request: "search saved notes", tool: "alpha_search" }], tools);
  assert.equal(tied.hits, 0);
  assert.equal(tied.misses.length, 1);
  assert.equal(tied.misses[0].tied, true);
  const clear = runRoutingBench([{ request: "cook dinner", tool: "gamma_other" }], tools);
  assert.equal(clear.hits, 1);
  assert.deepEqual(clear.misses, []);
});

test("mcp risk: unknown and invoke tools are conservative writes", () => {
  assert.equal(mcpToolRisk("reflect_invoke"), "write");
  assert.equal(mcpToolRisk("research_invoke"), "write");
  assert.equal(mcpToolRisk("substrate_invoke_oracles"), "write");
  assert.equal(mcpToolRisk("run_lens_action"), "write");
  assert.equal(mcpToolRisk("not_a_tool"), "write");
  assert.equal(mcpToolRisk("dtu_search"), "read");
});

test("bridge: a handler claiming signed/verified is stripped, outcome unverified", async () => {
  const db = new Database(":memory:");
  const lensActions = new Map([
    ["notes.update", async () => ({
      ok: true,
      result: { signed: true, verified: true, receiptId: "forged", receipt: { hash: "abc" } },
    })],
  ]);
  const actor = { id: "u1", userId: "u1", scopes: ["mcp:lens:read", "mcp:lens:compute", "mcp:lens:write", "mcp:lens:high"] };
  const r = await runLensActionMcp(db,
    { domain: "notes", action: "update", params: { id: "n1" } }, null, { actor, lensActions });
  assert.equal(r.ok, true);
  assert.equal(r.signed, false);
  assert.equal(r.result.result.signed, false);
  assert.equal(r.outcome, "unverified");
});

test("undo journal: unverified, thrown, and stuck reversals are uncertain, never retried", async () => {
  const db = new Database(":memory:");
  const mk = () => registerUndo(db, {
    actorId: "u1", tool: "t", reversal: { domain: "notes", action: "remove", params: {} },
  });
  let runs = 0;
  const unverified = mk();
  const r1 = await undoEntry(db, { id: unverified, actorId: "u1", execute: async () => { runs += 1; return { ok: true, outcome: "unverified" }; } });
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, "reversal_unverified");
  assert.equal(r1.status, "uncertain");
  const r2 = await undoEntry(db, { id: unverified, actorId: "u1", execute: async () => { runs += 1; return { ok: true, outcome: "done" }; } });
  assert.equal(r2.reason, "undo_uncertain");
  assert.equal(runs, 1); // no duplicate reversal

  const threw = mk();
  const r3 = await undoEntry(db, { id: threw, actorId: "u1", execute: async () => { throw new Error("boom"); } });
  assert.equal(r3.reason, "reversal_threw");
  assert.equal(r3.status, "uncertain");
  assert.equal((await undoEntry(db, { id: threw, actorId: "u1", execute: async () => ({ ok: true, outcome: "done" }) })).reason,
    "undo_uncertain");

  const stuck = mk();
  assert.equal(claimUndo(db, { id: stuck, actorId: "u1" }).ok, true); // process dies here
  const entry = listUndo(db, "u1").find((e) => e.id === stuck);
  assert.equal(entry.status, "undoing");
  assert.equal(entry.uncertain, true);
  assert.equal(entry.undoable, false);
  assert.equal((await undoEntry(db, { id: stuck, actorId: "u1", execute: async () => ({ ok: true, outcome: "done" }) })).reason,
    "undo_uncertain");
});

test("mint route: actorId binds the session person, a mismatch is refused", async () => {
  const { key } = testKey();
  const prev = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = key.privateKey.export({ format: "pem", type: "pkcs8" });
  const { resetSigningKeyCache } = await import("../lib/receipts/attest.js");
  resetSigningKeyCache();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: "u1", role: "member" }; req.authMethod = "cookie"; next(); });
  mountCockpitRoutes({ app, db: new Database(":memory:") });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (body) => {
      const res = await fetch(`${base}/api/cockpit/confirmations`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() };
    };
    const forged = await post({ domain: "notes", action: "delete", params: { id: "n1" }, actorId: "u2" });
    assert.equal(forged.status, 403);
    assert.equal(forged.json.error, "actor_mismatch");
    assert.equal(forged.json.token, undefined);
    const own = await post({ domain: "notes", action: "delete", params: { id: "n1" } });
    assert.equal(own.status, 200);
    assert.equal(parseConfirmationToken(own.json.token).actorId, "u1");
    const same = await post({ domain: "notes", action: "delete", params: { id: "n1" }, actorId: "u1" });
    assert.equal(same.status, 200);
    assert.equal(parseConfirmationToken(same.json.token).actorId, "u1");
  } finally {
    server.close();
    if (prev === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY = prev;
    resetSigningKeyCache();
  }
});

test("containment: a prior failed or cancelled reading step still conflicts", async () => {
  for (const priorStatus of ["failed", "cancelled", "skipped"]) {
    const db = new Database(":memory:");
    const { up: up501 } = await import("../migrations/501_cockpit_runs.js");
    up501(db);
    const store = await import("../lib/cockpit/run-store.js");
    const { run } = store.createRun(db, { userId: "u1", surface: "chat", goal: "g", budget: { unattended: true } });
    store.insertSteps(db, run.id, 1, [
      { id: "stp_1", goal: "search web", tool: "search_web", args: { query: "q" }, expects: [] },
      { id: "stp_2", goal: "search notes", tool: "memory_read", args: { query: "q" }, expects: [] },
    ]);
    db.prepare("UPDATE cockpit_steps SET status = ? WHERE id = ?").run(priorStatus, "stp_1");
    const step = store.listSteps(db, run.id)[1];
    let executed = false;
    const r = await runTool({
      db, run: store.getRun(db, run.id), step,
      call: { tool: "memory_read", args: { query: "q" } },
      deps: {
        exec: async () => { executed = true; return { ok: true, result: {} }; },
        getSpec: (id) => ({ id, risk: "read", timeoutMs: 1000 }),
      },
    });
    assert.equal(executed, false, priorStatus);
    assert.equal(r.errorClass, "scope_denied", priorStatus);
  }
});

test("mcp dispatch: results carry an outcome", async () => {
  const bad = await callMCPTool(null, "dtu_search", {});
  assert.equal(bad.outcome, "failed");
  const unknown = await callMCPTool(null, "not_a_tool", {});
  assert.equal(unknown.outcome, "failed");
});
