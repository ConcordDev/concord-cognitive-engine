// PF-01 measured baselines harness: parses [PerfProbe] log lines (the
// PerfProbe.cs format) from a measurement run and renders the baseline
// table. It invents nothing: no input lines -> an honest NOT MEASURED
// report; "na" fields stay na; a surface with no sample is listed as
// not measured, never filled from another surface or from estimates.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

export const REQUIRED_SURFACES = ["chrome-m2", "chrome-windows", "desktop-player"];
const FIELDS = ["fps", "renderers", "skinned", "lights", "drawCalls", "heapBytes"];

export function parseProbeLine(line) {
  if (!line.includes("[PerfProbe]")) return null;
  const kv = {};
  for (const m of line.matchAll(/(\w+)=([^\s]+)/g)) kv[m[1]] = m[2];
  if (!kv.surface) return null;
  const sample = { surface: kv.surface, profile: kv.profile ?? "na", build: kv.build ?? "na" };
  for (const f of FIELDS) {
    const raw = kv[f];
    sample[f] = raw == null || raw === "na" ? null : Number(raw);
    if (sample[f] != null && Number.isNaN(sample[f])) sample[f] = null;
  }
  return sample;
}

export function parseLog(text) {
  return text.split("\n").map(parseProbeLine).filter(Boolean);
}

/** Median per surface+profile across samples (a baseline is a median of
 * a run, not one frame). Surfaces without samples: notMeasured. */
export function summarize(samples) {
  const groups = new Map();
  for (const s of samples) {
    const key = `${s.surface}|${s.profile}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const rows = [...groups.entries()].sort().map(([key, list]) => {
    const [surface, profile] = key.split("|");
    const row = { surface, profile, samples: list.length,
      builds: [...new Set(list.map((s) => s.build))] };
    for (const f of FIELDS) {
      const vals = list.map((s) => s[f]).filter((v) => v != null).sort((a, b) => a - b);
      row[f] = vals.length ? vals[Math.floor(vals.length / 2)] : null;
    }
    return row;
  });
  const measured = new Set(rows.map((r) => r.surface));
  return { rows, notMeasured: REQUIRED_SURFACES.filter((s) => !measured.has(s)) };
}

export function renderReport(summary) {
  const lines = ["| Surface | Profile | Samples | fps | Renderers | Skinned | Lights | Draw calls | Heap bytes |",
    "|---|---|---|---|---|---|---|---|---|"];
  for (const r of summary.rows)
    lines.push(`| ${r.surface} | ${r.profile} | ${r.samples} | ` +
      FIELDS.map((f) => r[f] == null ? "na" : r[f]).join(" | ") + " |");
  for (const s of summary.notMeasured)
    lines.push(`| ${s} | — | 0 | NOT MEASURED | | | | | |`);
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const text = file ? fs.readFileSync(file, "utf8") : "";
  const summary = summarize(parseLog(text));
  console.log(renderReport(summary));
  if (summary.notMeasured.length)
    console.log(`\nNOT MEASURED: ${summary.notMeasured.join(", ")} — run PerfProbe (cf.perf.probe) on that surface; do not fill from estimates.`);
}
