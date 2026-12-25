#!/usr/bin/env node
// P0-08 — builder heartbeats and the stall flag (CONCORDIA_PLAN.md §13,
// row 917: "die loudly").
//
// Every builder writes <ledgerDir>/hb/<builder>.json every 60 s. After
// 30 minutes without a heartbeat the bridge raises
// <ledgerDir>/FLAGS/<builder>.stalled and posts to Dutch's bridge
// channel. A fresh heartbeat clears the flag (recovery is reported too).
//
// The bridge channel is a host seam: CONCORDIA_LEDGER_BRIDGE names the
// bridge file to append the post to. When it is unset, checkStalls
// still raises flags and RETURNS the posts it would send — a stall is
// never silently swallowed just because the channel is unconfigured.
//
// Usage:
//   heartbeat.mjs beat [--builder B]
//   heartbeat.mjs check            (raise/clear flags; post via the seam)
// Env: CONCORDIA_LEDGER_DIR · CONCORDIA_LEDGER_BRIDGE · CONCORDIA_BUILDER.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ledgerDir, assertSafeId } from "./ledger.mjs";

export const QUIET_MS = 30 * 60 * 1000; // 30 minutes (plan S13)
export const hbFile = (dir, builder) => path.join(dir, "hb", `${assertSafeId("builder", builder)}.json`);
export const flagFile = (dir, builder) => path.join(dir, "FLAGS", `${assertSafeId("builder", builder)}.stalled`);

export function beat(builder, { dir, now = Date.now() } = {}) {
  const rec = { builder, ts: new Date(now).toISOString() };
  fs.mkdirSync(path.dirname(hbFile(dir, builder)), { recursive: true });
  fs.writeFileSync(hbFile(dir, builder), JSON.stringify(rec, null, 2) + "\n");
  return rec;
}

export function readHeartbeats(dir) {
  const hbDir = path.join(dir, "hb");
  if (!fs.existsSync(hbDir)) return [];
  const out = [];
  for (const name of fs.readdirSync(hbDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(hbDir, name), "utf8"));
      if (rec && rec.builder && rec.ts) { try { assertSafeId("builder", rec.builder); out.push(rec); } catch { /* unsafe builder id in hb file: ignored, never a path */ } }
    } catch { /* a torn write is treated as no heartbeat, which the stall check surfaces */ }
  }
  return out;
}

export function checkStalls({ dir, now = Date.now(), quietMs = QUIET_MS, bridgePath } = {}) {
  const raised = [], cleared = [], posts = [];
  for (const hb of readHeartbeats(dir)) {
    const age = now - Date.parse(hb.ts);
    const flag = flagFile(dir, hb.builder);
    if (age > quietMs && !fs.existsSync(flag)) {
      fs.mkdirSync(path.dirname(flag), { recursive: true });
      fs.writeFileSync(flag, `builder ${hb.builder} stalled: last heartbeat ${hb.ts} (${Math.round(age / 60000)} min ago), raised ${new Date(now).toISOString()}\n`);
      raised.push(hb.builder);
      posts.push(`[concordia-ledger] STALLED: ${hb.builder} — no heartbeat for ${Math.round(age / 60000)} min (last ${hb.ts}). Flag: FLAGS/${hb.builder}.stalled`);
    } else if (age <= quietMs && fs.existsSync(flag)) {
      fs.rmSync(flag);
      cleared.push(hb.builder);
      posts.push(`[concordia-ledger] RECOVERED: ${hb.builder} heartbeating again (last ${hb.ts}); stall flag cleared.`);
    }
  }
  if (bridgePath && posts.length) {
    fs.mkdirSync(path.dirname(bridgePath), { recursive: true });
    fs.appendFileSync(bridgePath, posts.join("\n") + "\n");
  }
  return { raised, cleared, posts };
}

function arg(name, argv) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd, ...rest] = process.argv.slice(2);
  const dir = ledgerDir();
  const builder = arg("builder", rest) || process.env.CONCORDIA_BUILDER || os.userInfo().username;
  if (cmd === "beat") {
    const rec = beat(builder, { dir });
    console.log(`[HB] ${rec.builder} @ ${rec.ts}`);
  } else if (cmd === "check") {
    const { raised, cleared, posts } = checkStalls({ dir, bridgePath: process.env.CONCORDIA_LEDGER_BRIDGE });
    for (const p of posts) console.log(p);
    console.log(`[HB] check: ${raised.length} stalled, ${cleared.length} recovered${process.env.CONCORDIA_LEDGER_BRIDGE ? "" : " (no bridge channel configured — posts printed only)"}`);
  } else {
    console.error("usage: heartbeat.mjs beat|check [--builder B]");
    process.exit(2);
  }
}
