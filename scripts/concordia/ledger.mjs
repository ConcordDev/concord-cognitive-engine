#!/usr/bin/env node
// P0-08 — the union ledger (CONCORDIA_PLAN.md §13, row 917).
//
// Each builder appends to its OWN file, so two builders can never
// overwrite each other:
//   <ledgerDir>/ledger.<builder>.jsonl   one JSON event per line:
//   { ts, builder, ticket, event, sha?, evidence? }
// Event vocabulary (plan §13): claimed → pr_open → ci_green → merged,
// or blocked (with the reason in `evidence`). A builder that hits a
// blocker writes `blocked` and stops — no silent retries past 2.
//
// The union merge reads every builder file, de-duplicates on
// (ticket, event, ts), sorts by ts, and derives ticket state as the
// LATEST event. The union is written to union.jsonl — deliberately NOT
// named ledger.*.jsonl, so the reader never mistakes it for a builder.
//
// Usage:
//   ledger.mjs append --builder B --ticket T --event E [--sha S] [--evidence X]
//   ledger.mjs union [--out PATH]      (default out: <ledgerDir>/union.jsonl)
//   ledger.mjs state --ticket T
// Env: CONCORDIA_LEDGER_DIR (default ~/.zuko/concordia-ledger).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const EVENTS = ["claimed", "pr_open", "ci_green", "merged", "blocked"];

export function ledgerDir(env = process.env) {
  return env.CONCORDIA_LEDGER_DIR || path.join(os.homedir(), ".zuko", "concordia-ledger");
}
// Builder/ticket ids become file names / ledger keys: one safe token,
// never a path. Letters, digits, dot, dash, underscore; no leading dot.
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export function assertSafeId(kind, value) {
  if (!SAFE_ID.test(String(value ?? "")) || String(value).includes(".."))
    throw new Error(`${kind} id "${value}" is not a safe single token`);
  return value;
}
export const builderFile = (dir, builder) => path.join(dir, `ledger.${assertSafeId("builder", builder)}.jsonl`);

export function appendEvent({ builder, ticket, event, sha, evidence }, { dir, now = Date.now() } = {}) {
  if (!builder || !ticket || !event) throw new Error("appendEvent needs builder, ticket, event");
  assertSafeId("builder", builder); assertSafeId("ticket", ticket);
  if (!EVENTS.includes(event)) throw new Error(`unknown ledger event "${event}" (one of ${EVENTS.join(", ")})`);
  if (event === "blocked" && !evidence) throw new Error("a blocked event carries its reason in evidence (plan S13: die loudly)");
  const rec = { ts: new Date(now).toISOString(), builder, ticket, event };
  if (sha) rec.sha = sha;
  if (evidence) rec.evidence = evidence;
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(builderFile(dir, builder), JSON.stringify(rec) + "\n");
  return rec;
}

export function readEvents(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^ledger\..+\.jsonl$/.test(name)) continue;
    for (const line of fs.readFileSync(path.join(dir, name), "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch { /* a torn last line is skipped, never fatal */ }
    }
  }
  return out;
}

export function unionEvents(events) {
  const seen = new Set();
  const deduped = [];
  for (const e of events) {
    const key = `${e.ticket}\u0000${e.event}\u0000${e.ts}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(e);
  }
  return deduped.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

export const unionLedger = (dir) => unionEvents(readEvents(dir));

export function ticketState(events, ticket) {
  const mine = events.filter((e) => e.ticket === ticket)
    .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return mine.length ? mine[mine.length - 1] : null;
}

export function writeUnion(dir, outPath = path.join(dir, "union.jsonl")) {
  const events = unionLedger(dir);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, events.map((e) => JSON.stringify(e)).join("\n") + (events.length ? "\n" : ""));
  return events;
}

function arg(name, argv) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd, ...rest] = process.argv.slice(2);
  const dir = ledgerDir();
  try {
    if (cmd === "append") {
      const rec = appendEvent({
        builder: arg("builder", rest) || process.env.CONCORDIA_BUILDER || os.userInfo().username,
        ticket: arg("ticket", rest), event: arg("event", rest),
        sha: arg("sha", rest), evidence: arg("evidence", rest),
      }, { dir });
      console.log(`[LEDGER] ${rec.builder} ${rec.ticket} ${rec.event} @ ${rec.ts}`);
    } else if (cmd === "union") {
      const events = writeUnion(dir, arg("out", rest) || path.join(dir, "union.jsonl"));
      console.log(`[LEDGER] union: ${events.length} events`);
    } else if (cmd === "state") {
      const st = ticketState(unionLedger(dir), arg("ticket", rest));
      console.log(st ? `${st.ticket}: ${st.event} @ ${st.ts} by ${st.builder}${st.evidence ? ` — ${st.evidence}` : ""}` : "no events for that ticket");
    } else {
      console.error("usage: ledger.mjs append|union|state ...");
      process.exit(2);
    }
  } catch (e) {
    console.error(`[LEDGER] ${e.message}`);
    process.exit(1);
  }
}
