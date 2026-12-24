#!/usr/bin/env node
// Chat + MCP harness. Usage:
//   node scripts/chat-harness/run.mjs [--base http://localhost:5050] [--profile light|full]
//        [--account ~/.zuko/verify/verify-account.json] [--out DIR] [--max-minutes 25] [--delay-ms 1500]
//        [--only substr] [--list]
// Read-only against a live site: concurrency 1, polite delay, hard caps, no secrets in the log.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { login, httpJson, chatStream, sleep, classify, redact, renderSummary, UA, listLensTools, builtinSucceeded, benchmark } from "./lib.mjs";
import { DIRECT, CHAT, MCP_READ_ONLY, MCP_NEVER_CALL } from "./cases.mjs";

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (k) => argv.includes(`--${k}`);
const base = opt("base", "http://localhost:5050").replace(/\/$/, "");
const profile = opt("profile", "light");
const account = opt("account", path.join(os.homedir(), ".zuko/verify/verify-account.json"));
const maxMs = Number(opt("max-minutes", profile === "light" ? 25 : 90)) * 60000;
const delayMs = Number(opt("delay-ms", 1500));
const only = opt("only", "");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = opt("out", path.join(os.homedir(), ".zuko/quality/chat-tests", stamp));

if (flag("list")) {
  for (const c of DIRECT) console.log(`${c.light ? "L" : " "} ${c.id}`);
  for (const c of CHAT) console.log(`${c.light ? "L" : " "} ${c.id}`);
  process.exit(0);
}

const wanted = (c) => (profile === "full" || c.light) && (!only || c.id.includes(only));
const rows = [];
const started = Date.now();
fs.mkdirSync(outDir, { recursive: true });
const jsonl = fs.createWriteStream(path.join(outDir, "results.jsonl"));
const record = (row) => { rows.push(row); jsonl.write(redact(row) + "\n"); console.log(`${row.verdict.padEnd(9)} ${row.id}${row.reason ? ` (${row.reason})` : ""}`); };
const overBudget = () => Date.now() - started > maxMs;

async function main() {
  if (!["light", "full"].includes(profile) || !Number.isFinite(maxMs) || maxMs <= 0 || !Number.isFinite(delayMs) || delayMs < 0) throw new Error("invalid harness options");
  const { H, role } = await login(base, account);
  const anon = { "content-type": "application/json", accept: "application/json", "user-agent": UA };

  // 1. Chat tool enumeration vs the declared surface.
  const surface = await import("../../server/lib/chat-tool-surface.js");
  const rep = await httpJson(base, "GET", "/api/chat/tools", H);
  if (rep.status !== 200 || !Array.isArray(rep.json?.tools)) throw new Error(`Invalid chat catalog (HTTP ${rep.status})`);
  for (const [pathId, declared, reported] of [
    ["chat", surface.CHAT_RESPOND_TOOLS, rep.json.tools],
    ["agent", surface.AGENT_LOOP_TOOLS, rep.json.paths?.agent?.tools],
  ]) {
    if (!Array.isArray(reported)) throw new Error(`Missing ${pathId} tool catalog`);
    const live = new Map(reported.map((t) => [t.name, t]));
    const names = new Set([...live.keys(), ...declared.map((t) => t.name)]);
    for (const name of [...names].sort()) {
      const d = declared.find((t) => t.name === name);
      const l = live.get(name);
      const gated = !l && d?.operatorOnly;
      const ok = gated || l?.available === true;
      record({ id: `${pathId}-tool:${name}`, group: "tool-reach", verdict: ok ? "PASS" : "FAIL",
        reason: ok ? null : "tool_error", why: gated ? "operator only" : ok ? "advertised" : "missing or unavailable",
        status_label: gated ? "AUTH-GATED-AS-EXPECTED" : ok ? "ADVERTISED" : "UNREACHABLE" });
    }
  }

  // 2. MCP enumeration, read-only calls, and the auth gates.
  const lensTools = await listLensTools(async (cursor) => {
    if (overBudget()) throw new Error("Budget exhausted during MCP discovery");
    if (cursor) await sleep(delayMs);
    return httpJson(base, "POST", "/api/mcp/tools/list", H, { cursor });
  });
  const catalog = await httpJson(base, "GET", "/mcp/tools", H);
  const sdk = await httpJson(base, "GET", "/mcp/catalog", H);
  const listed = (id) => record({ id, group: "tool-reach", verdict: "SKIP", why: "listed only", status_label: "LISTED" });
  for (const name of lensTools) if (!only || name.includes(only)) listed(`lens:${name}`);
  for (const response of [catalog, sdk]) {
    if (response.status !== 200 || !Array.isArray(response.json?.tools) || !response.json.tools.length) {
      throw new Error(`Invalid MCP catalog (HTTP ${response.status})`);
    }
  }
  for (const t of sdk.json.tools) if (!only || t.name.includes(only)) listed(`sdk:${t.name}`);
  const mcpTools = new Set(catalog.json.tools.map((t) => t.name));
  for (const name of [...new Set([...mcpTools, ...Object.keys(MCP_READ_ONLY)])].sort()) {
    if (only && !name.includes(only)) continue;
    if (!mcpTools.has(name)) {
      record({ id: `mcp:${name}`, group: "tool-reach", verdict: "FAIL", reason: "tool_error", why: "missing from catalog", status_label: "UNREACHABLE" });
      continue;
    }
    if (!Object.hasOwn(MCP_READ_ONLY, name) || MCP_NEVER_CALL.has(name)) { listed(`mcp:${name}`); continue; }
    if (overBudget()) throw new Error("Budget exhausted before MCP probes completed");
    await sleep(delayMs);
    const r = await httpJson(base, "POST", "/mcp/call", H, { tool: name, args: MCP_READ_ONLY[name] }, 30000);
    const ok = builtinSucceeded(name, r);
    record({ id: `mcp:${name}`, group: "tool-reach", verdict: ok ? "PASS" : "FAIL", reason: ok ? null : r.timedOut ? "timeout" : "tool_error",
      why: ok ? "ok" : `HTTP ${r.status} ${redact(r.json?.error || r.json?.result?.error || r.json?.reason_code || "invalid result").slice(0, 120)}`, status_label: ok ? "REACHABLE" : "UNREACHABLE" });
  }
  for (const [id, headers, tool, expectGate] of [
    ["mcp-gate:anonymous-call", anon, "dtu_list", true],
    ["mcp-gate:non-admin-admin-tool", H, "admin.noop", role === "owner" || role === "admin" || role === "founder" ? false : true],
  ]) {
    if (!expectGate) { record({ id, group: "tool-reach", verdict: "SKIP", why: "requires non-admin account", status_label: "SKIPPED" }); continue; }
    await sleep(delayMs);
    const r = await httpJson(base, "POST", "/api/mcp/tools/call", headers, { name: tool, arguments: {} });
    const c = classify({ expect: { authGated: true } }, { status: r.status });
    record({ id, group: "tool-reach", ...c, status_label: c.verdict === "PASS" ? "AUTH-GATED-AS-EXPECTED" : "UNREACHABLE" });
  }

  // 3. Direct known-answer calls.
  for (const c of DIRECT.filter(wanted)) {
    if (overBudget()) throw new Error("Budget exhausted before direct probes completed");
    await sleep(delayMs);
    const r = await httpJson(base, "POST", "/api/compute/run", H, { module: c.module, fn: c.fn, args: c.args });
    const res = r.json.result;
    const v = r.status === 200 ? c.check(res) : false;
    const skip = v === "skip";
    record({ id: c.id, group: "direct", verdict: skip ? "SKIP" : v ? "PASS" : "FAIL", reason: skip || v ? null : r.status === 200 ? "bad_args" : "tool_error",
      why: skip ? "result shape differs on this build; not graded" : v ? `ok (${c.source})` : `HTTP ${r.status} result ${redact(res).slice(0, 120)}` });
  }

  // 4. Chat-driven cases.
  for (const c of CHAT.filter(wanted)) {
    if (overBudget()) { record({ id: c.id, group: c.group, expectedTool: c.expect.tool, verdict: "CONFUSED", reason: "timeout", why: "harness time budget reached before this case" }); continue; }
    await sleep(delayMs);
    const r = await chatStream(base, H, c.prompt, { timeoutMs: c.timeoutMs || 120000 });
    const cl = classify(c, r);
    const dispatchOk = r.calls?.some((t) => t?.tool === c.expect.tool && t.ok === true && t.passed !== false) || false;
    record({ id: c.id, group: c.group, ...cl, expectedTool: c.expect.tool, dispatchOk, elapsedMs: r.elapsedMs, tools: r.tools, stages: r.stages?.length || 0, note: c.note || null, replyPreview: redact(String(r.reply).slice(0, 600)) });
  }
}

main().catch((e) => { record({ id: "harness", group: "harness", verdict: "FAIL", reason: "other", why: redact(String(e?.message || e)) }); })
  .finally(() => {
    const summary = renderSummary(rows, { startedAt: new Date(started).toISOString(), base, profile, account: `verify (role from login; credentials not logged)` });
    fs.writeFileSync(path.join(outDir, "summary.txt"), summary);
    fs.writeFileSync(path.join(outDir, "benchmark.json"), JSON.stringify(benchmark(rows), null, 2));
    jsonl.end();
    console.log("\n" + summary + `Output: ${outDir}`);
    process.exitCode = rows.some((r) => r.group === "harness") ? 2 : rows.some((r) => ["FAIL", "CONFUSED"].includes(r.verdict)) ? 1 : 0;
  });
