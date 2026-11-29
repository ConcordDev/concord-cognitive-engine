#!/usr/bin/env node
/**
 * heap-snapshot-diff — which kinds of objects did a tab gain between two heap snapshots?
 *
 *   node scripts/heap-snapshot-diff.mjs before.heapsnapshot after.heapsnapshot [--top 30]
 *
 * Groups every node of each V8 heap snapshot by type and constructor name, sums count
 * and self size, and prints the groups that grew the most, plus the detached DOM count
 * (nodes named "Detached …": DOM removed from the page but still referenced). Self size
 * only — enough to name what accumulates; open both files in DevTools for retainer paths.
 */
import fs from "node:fs";

const [a, b] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const top = Number(process.argv[process.argv.indexOf("--top") + 1]) || 30;
if (!a || !b) { console.error("usage: heap-snapshot-diff.mjs before.heapsnapshot after.heapsnapshot [--top 30]"); process.exit(2); }

function summarize(file) {
  const snap = JSON.parse(fs.readFileSync(file, "utf8"));
  const meta = snap.snapshot.meta;
  const F = meta.node_fields; const n = F.length;
  const iType = F.indexOf("type"), iName = F.indexOf("name"), iSize = F.indexOf("self_size");
  const types = meta.node_types[iType];
  const groups = new Map(); let total = 0, detached = 0, detachedSize = 0;
  for (let i = 0; i < snap.nodes.length; i += n) {
    const type = types[snap.nodes[i + iType]];
    const name = snap.strings[snap.nodes[i + iName]] || "";
    const size = snap.nodes[i + iSize];
    total += size;
    if (name.startsWith("Detached ")) { detached++; detachedSize += size; }
    // Strings and numbers are grouped by type; objects by constructor.
    const key = type === "object" || type === "native" || type === "closure" ? `${type}:${name.slice(0, 60)}` : type;
    const g = groups.get(key) || { count: 0, size: 0 };
    g.count++; g.size += size; groups.set(key, g);
  }
  return { groups, total, detached, detachedSize };
}

const A = summarize(a), B = summarize(b);
const mb = (x) => (x / 1048576).toFixed(2);
console.log(`total self size: ${mb(A.total)} MB -> ${mb(B.total)} MB (${mb(B.total - A.total)} MB)`);
console.log(`detached DOM: ${A.detached} nodes (${mb(A.detachedSize)} MB) -> ${B.detached} nodes (${mb(B.detachedSize)} MB)`);
const rows = [];
for (const [k, g] of B.groups) {
  const p = A.groups.get(k) || { count: 0, size: 0 };
  rows.push({ k, dSize: g.size - p.size, dCount: g.count - p.count, size: g.size, count: g.count });
}
rows.sort((x, y) => y.dSize - x.dSize);
console.log(`\ngrew most (self size):`);
for (const r of rows.slice(0, top)) console.log(`${(r.dSize >= 0 ? "+" : "") + mb(r.dSize)} MB`.padStart(12), `${(r.dCount >= 0 ? "+" : "") + r.dCount}`.padStart(9), " ", r.k);
