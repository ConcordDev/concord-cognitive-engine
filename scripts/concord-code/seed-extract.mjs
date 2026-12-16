#!/usr/bin/env node
/**
 * Concord Code seed extractor (CC-MEM-01). OFFLINE ONLY.
 *
 * Turns Concord's own fix ledger (audit/fix-list/fix_tickets.jsonl +
 * audit/fix-list/records/*.jsonl, folded "later lines override" per id) plus
 * the diff summary of each fix commit into CANDIDATE seed records:
 *   { ticket_id, title, lens, severity, status, held, root_cause_group,
 *     fix_note, fixed_commit, diff_summary, pin_test_paths, signature }
 *
 * What this is NOT:
 *   - not scrubbed. fix notes carry hostnames, home paths, seat names and the
 *     like; the scrub pass (CC-MEM-02) plus Dutch's sample sign-off is the hard
 *     gate before anything here is readable by anyone. Every output carries
 *     `scrubbed: false` and the header says so.
 *   - not loaded. Nothing imports this; it writes a file you name and stops.
 *     The seed loader (CC-MEM-04) and retrieval are later tickets.
 *
 * Usage:
 *   node scripts/concord-code/seed-extract.mjs --out <file.jsonl> [--fix-list audit/fix-list] [--no-git]
 * `--out` is required and must sit outside the repository checkout, so
 * unscrubbed output cannot be committed by accident. Git is read with
 * execFileSync (no shell) for `git show --stat` of each fixed_commit; with
 * --no-git, or when a commit is not in the local clone, diff_summary is null
 * and says why.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { codeFailureSignature } from "../../server/lib/runtime/execution-ledger.js";

export const SEED_HEADER = { kind: "concord-code-seed-candidates", version: 1, scrubbed: false, note: "UNSCRUBBED. Do not load, share or expose until CC-MEM-02 passes and Dutch signs a sample." };

/** Parse JSONL, skipping blank and malformed lines (counted, not hidden). */
export function readJsonl(text) {
  const rows = [];
  let bad = 0;
  for (const line of String(text || "").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    try { const o = JSON.parse(l); if (o && typeof o === "object" && o.id) rows.push(o); else bad += 1; } catch { bad += 1; }
  }
  return { rows, bad };
}

/** Fold rows by id; later rows override earlier fields (the fix-list rule). */
export function foldById(rows) {
  const out = new Map();
  for (const r of rows) out.set(r.id, { ...(out.get(r.id) || {}), ...r });
  return out;
}

const PIN_PATH = /(?:^|[\s`'"(])((?:[\w.@-]+\/)*(?:__tests__\/[\w.-]+\.(?:m?[jt]sx?|cjs)|[\w.-]+\.(?:test|spec|pin)\.(?:m?[jt]sx?|cjs)|test_[\w-]+\.py|[\w-]+_test\.py))/g;

/** Pin/test file paths named in a fix note (repo-relative as written). */
export function pinPathsFrom(note) {
  const found = new Set();
  for (const m of String(note || "").matchAll(PIN_PATH)) found.add(m[1]);
  return [...found];
}

const ERROR_LIKE = /\b([A-Z][\w]*(?:Error|Exception))\b\s*:?/;

/**
 * Build candidate records from folded tickets + records.
 * @param {{ tickets: Map<string,object>, records: Map<string,object>, diffSummary?: (sha:string)=>({summary:string}|{summary:null,why:string}) }} a
 */
export function extractSeed({ tickets, records, diffSummary = null }) {
  const ids = new Set([...tickets.keys(), ...records.keys()]);
  const out = [];
  const skipped = { no_fix: 0, open: 0 };
  for (const id of [...ids].sort()) {
    const t = { ...(tickets.get(id) || {}), ...(records.get(id) || {}) };
    const status = String(t.status || "").toUpperCase();
    if (!t.fix_note && !t.fixed_commit) { skipped.no_fix += 1; continue; }
    if (status === "OPEN" || status === "REOPENED") { skipped.open += 1; continue; }
    const sha = t.fixed_commit ? String(t.fixed_commit).trim() : null;
    let diff = { summary: null, why: sha ? "git_not_read" : "no_fixed_commit" };
    if (sha && typeof diffSummary === "function") diff = diffSummary(sha);
    const actual = String(t.actual || "");
    out.push({
      ticket_id: id,
      title: t.title ?? null,
      lens: t.lens ?? null,
      severity: t.severity ? String(t.severity).toLowerCase() : null,
      status: status || null,
      held: status === "VERIFIED",
      root_cause_group: t.root_cause_group ?? null,
      fix_note: t.fix_note ?? null,
      fixed_commit: sha,
      diff_summary: diff.summary,
      ...(diff.summary ? {} : { diff_summary_missing: diff.why }),
      pin_test_paths: pinPathsFrom(t.fix_note),
      // Only when the ticket actually records a code error; UI-only findings get no signature.
      signature: ERROR_LIKE.test(actual) ? codeFailureSignature({ message: actual }) : null,
      scrubbed: false,
    });
  }
  return { records: out, skipped };
}

/** `git show --stat` for one commit, no shell. */
export function gitDiffSummary(repoDir) {
  return (sha) => {
    if (!/^[0-9a-f]{7,40}$/i.test(sha)) return { summary: null, why: "not_a_commit_id" };
    try {
      const s = execFileSync("git", ["-C", repoDir, "show", "--stat", "--format=", "--no-color", sha], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 });
      return { summary: s.trim().split("\n").slice(-25).join("\n") || null, why: "empty" };
    } catch {
      return { summary: null, why: "commit_not_in_clone" };
    }
  };
}

export function loadFixList(dir) {
  const ticketsFile = path.join(dir, "fix_tickets.jsonl");
  const t = readJsonl(fs.existsSync(ticketsFile) ? fs.readFileSync(ticketsFile, "utf8") : "");
  const recDir = path.join(dir, "records");
  const recRows = [];
  let recBad = 0;
  if (fs.existsSync(recDir)) {
    for (const f of fs.readdirSync(recDir).filter((n) => n.endsWith(".jsonl")).sort()) {
      const r = readJsonl(fs.readFileSync(path.join(recDir, f), "utf8"));
      recRows.push(...r.rows); recBad += r.bad;
    }
  }
  return { tickets: foldById(t.rows), records: foldById(recRows), malformed: t.bad + recBad };
}

function parseArgs(argv) {
  const a = { out: null, fixList: "audit/fix-list", git: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") a.out = argv[++i];
    else if (argv[i] === "--fix-list") a.fixList = argv[++i];
    else if (argv[i] === "--no-git") a.git = false;
  }
  return a;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) { console.error("seed-extract: --out <file.jsonl> is required (output is UNSCRUBBED)."); process.exit(2); }
  const out = path.resolve(args.out);
  const rel = path.relative(root, out);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    console.error(`seed-extract: refusing to write unscrubbed output inside the repo tree (${rel}). Pick a path outside it.`);
    process.exit(2);
  }
  const { tickets, records, malformed } = loadFixList(path.resolve(root, args.fixList));
  const { records: rows, skipped } = extractSeed({ tickets, records, diffSummary: args.git ? gitDiffSummary(root) : null });
  fs.writeFileSync(out, [JSON.stringify({ ...SEED_HEADER, generated_at: new Date().toISOString(), count: rows.length, skipped, malformed }), ...rows.map((r) => JSON.stringify(r))].join("\n") + "\n");
  console.log(`seed-extract: ${rows.length} candidate records -> ${out} (skipped ${JSON.stringify(skipped)}, malformed lines ${malformed}). UNSCRUBBED.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
