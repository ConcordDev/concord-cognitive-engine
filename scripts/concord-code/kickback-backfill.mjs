#!/usr/bin/env node
// CC-MEM-09: structured `kickback` field + offline backfill.
//
// The schema (one optional field on a fix-list record, audit/fix-list/records/*.jsonl):
//   kickback: { ticket: "FIX-…", by: "<lane or seat>", to: "<lane asked for>" | null,
//               reason: "<one line>", at: "<ISO-8601>" }
// A kickback means a lane handed a ticket back unfixed. The ticket stays OPEN.
//
// Today kickbacks live only as prose: in record fix_notes ("Kicked back to
// Sonnet-level: …") and in the fleet's markdown bridge. This script extracts them.
// Two sources:
//   --records <file.jsonl …>  fix-list records (the in-repo source)
//   --bridge <file.md>        bridge lines (fleet-only; the bridge is not in the repo)
// It prints the backfill as JSONL on stdout ({ id, status, kickback, ts } per line,
// later lines override, the fix-list's own rule). It never edits a file.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KICK = /\bkick(?:ed)?[ -]?back\b/i;
const TICKET = /\b(FIX-[a-z0-9]+(?:-[a-z0-9]+)*-\d{3,})\b/i;
const ISO = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z)\b/;

function oneLine(s, n = 300) { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; }

/** "Kicked back to Sonnet-level: reason" / "Kicked back: reason" → { to, reason } */
export function parseKickbackNote(note) {
  const s = String(note || "");
  const m = s.match(/\bkick(?:ed)?[ -]?back\b(?:\s+to\s+([^:;.\n]{1,60}?))?\s*(?:[:.;]|\s-\s)\s*([\s\S]*)$/i);
  if (!m) return KICK.test(s) ? { to: null, reason: oneLine(s) } : null;
  return { to: m[1] ? oneLine(m[1], 60) : null, reason: oneLine(m[2] || s) };
}

/** A fix-list record → a kickback, or null. Only OPEN records can carry one. */
export function kickbackFromRecord(rec) {
  if (!rec || typeof rec !== "object" || rec.status !== "OPEN") return null;
  if (rec.kickback && typeof rec.kickback === "object") return rec.kickback;
  const k = parseKickbackNote(rec.fix_note);
  if (!k || !rec.id) return null;
  return { ticket: rec.id, by: rec.fixed_by || null, to: k.to, reason: k.reason, at: rec.ts || null };
}

/**
 * Bridge lines. Accepted shapes (any order of the parts):
 *   - 2026-11-13T20:32:20Z sonnet-haiku KICKBACK FIX-cri-003 → sonnet: reason
 *   - [haiku-lane] kicked back FIX-cri-003 to Sonnet-level: reason (2026-11-13T20:32Z)
 *   - FIX-cri-003 kicked back by b7: reason
 * A line needs a kickback word AND a ticket id; anything else is ignored.
 */
export function parseBridgeLine(line) {
  const s = String(line || "").replace(/^\s*[-*]\s*/, "");
  if (!KICK.test(s)) return null;
  const t = s.match(TICKET);
  if (!t) return null;
  const at = s.match(ISO)?.[1] || null;
  const by = s.match(/\bby\s+([\w.-]+)/i)?.[1] || s.match(/^\s*\[([\w.-]+)\]/)?.[1] || s.match(/Z\s+([\w.-]+)\s+kick/i)?.[1] || null;
  const to = s.match(/(?:→|->|\bto)\s+([\w .-]{1,40}?)\s*:/i)?.[1]?.trim() || null;
  const reason = oneLine((s.split(/:\s+/).slice(1).join(": ") || "").replace(/\(\s*\d{4}-\d{2}-\d{2}T[^)]*\)\s*$/, ""));
  return { ticket: t[1], by, to, reason: reason || null, at };
}

export function backfill({ records = [], bridgeLines = [] }) {
  const out = new Map();
  for (const r of records) {
    const k = kickbackFromRecord(r);
    if (k) out.set(k.ticket, { id: k.ticket, status: "OPEN", kickback: k, ts: k.at });
    else if (r?.id && out.has(r.id) && r.status && r.status !== "OPEN") out.delete(r.id); // later lines override
  }
  for (const l of bridgeLines) {
    const k = parseBridgeLine(l);
    if (k && !out.has(k.ticket)) out.set(k.ticket, { id: k.ticket, status: "OPEN", kickback: k, ts: k.at });
  }
  return [...out.values()];
}

function args(flag) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return [];
  const v = [];
  for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) v.push(process.argv[j]);
  return v;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const recFiles = args("--records"), bridge = args("--bridge");
  if (!recFiles.length && !bridge.length) { console.error("usage: kickback-backfill.mjs --records <a.jsonl …> [--bridge <bridge.md>]"); process.exit(2); }
  const records = [];
  for (const f of recFiles) for (const l of fs.readFileSync(f, "utf8").split("\n")) { try { if (l.trim()) records.push(JSON.parse(l)); } catch { /* skip */ } }
  records.sort((a, b) => String(a.ts || "").localeCompare(String(b.ts || "")));
  const bridgeLines = bridge.flatMap((f) => fs.readFileSync(f, "utf8").split("\n"));
  const rows = backfill({ records, bridgeLines });
  for (const r of rows) process.stdout.write(JSON.stringify(r) + "\n");
  console.error(`${rows.length} kickback(s) from ${records.length} record line(s) and ${bridgeLines.length} bridge line(s).`);
}
