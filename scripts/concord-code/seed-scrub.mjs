#!/usr/bin/env node
// CC-MEM-02: the seed scrub. A HARD GATE between the offline seed extractor
// (CC-MEM-01, scripts/concord-code/seed-extract.mjs) and anything that loads
// the seed (CC-MEM-04). Nothing here is loaded by the server.
//
// Pass 1 (rules + allow-list): only allow-listed fields survive, each checked
// against its shape; free text is scrubbed for
//   secrets (provider keys, csk_, JWTs, PEM blocks, bearer/basic, key=value
//   credentials), high-entropy strings, IPs, internal hostnames, host:port,
//   absolute paths (/Users, /home, /workspace, /root, ~/.zuko, ~/.hermes, …),
//   emails, uuids and user/QA account ids, tmux / seat / pane names, evidence
//   paths, and any extra names listed in --deny-names.
// Pass 2 (independent, entropy only): re-scans every output string with a
// character-class entropy detector and a hard canary list. It redacts nothing;
// it only reports. The gate passes only if pass 2 reports 0.
//
// Even a passing gate writes scrubbed:true but signedOff:false. Dutch signs a
// random 50-record sample (--sample) before the seed may be loaded.
//
// Usage:
//   node scripts/concord-code/seed-scrub.mjs --in seed.jsonl --out scrubbed.jsonl
//        [--deny-names names.txt] [--sample 50 --sample-out sample.jsonl]
// Exit codes: 0 gate passed · 3 gate failed (survivors) · 2 usage / refused path.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const SCRUB_VERSION = "seed-scrub/1";

// ── pass 1: rules ───────────────────────────────────────────────────────────
const PUBLIC_HOSTS = new Set(["github.com", "gitlab.com", "npmjs.com", "www.npmjs.com", "pypi.org", "developer.mozilla.org", "nodejs.org", "python.org", "docs.python.org", "example.com", "example.org", "concord-os.org"]);
// Internal tool / host names and the owner's name (found in the real seed review, docs/concord-code/SEED-REVIEW.md).
const INTERNAL_NAMES_DEFAULT = ["zuko", "hermes", "haiku-lane", "runpod", "trycloudflare", "dutch"];

const RULES = [
  ["pem", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "[secret]"],
  ["auth-header", /\b(?:Bearer|Basic|Token)\s+[A-Za-z0-9\-._~+/]{8,}=*/gi, "[secret]"],
  ["jwt", /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]*/g, "[secret]"],
  ["provider-key", /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{12,}|csk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[abprs]-[A-Za-z0-9-]{8,}|ya29\.[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|rk_(?:live|test)_[A-Za-z0-9]{10,}|(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}|hf_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,})/g, "[secret]"],
  ["kv-credential", /\b([A-Za-z_]*(?:password|passwd|secret|token|api[_-]?key|apikey|private[_-]?key|access[_-]?key|client[_-]?secret|cookie|session)[A-Za-z_]*)\s*[:=]\s*("[^"\n]*"|'[^'\n]*'|[^\s,;)}\]]+)/gi, "$1=[secret]"],
  ["url-userinfo", /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, "$1[secret]@"],
  ["email", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email]"],
  ["home-path", /(?:~|\$HOME)\/[^\s'"`)\]]*/g, "[path]"],
  ["abs-path", /(?<![\w.])(?:\/(?:Users|home|workspace|root|tmp|private|var|opt|srv|mnt|data|etc|Volumes|run)\b[^\s'"`)\]]*|[A-Za-z]:\\[^\s'"`)\]]*)/g, "[path]"],
  ["evidence", /\b(?:audit\/fix-list\/evidence|evidence|screenshots?|recordings?|traces?)\/[^\s'"`)\]]+/gi, "[evidence]"],
  ["uuid", /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]"],
  ["ipv4", /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, "[host]"],
  ["ipv6", /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/gi, "[host]"],
  ["localhost", /\blocalhost(?::\d{1,5})?\b/gi, "[host]"],
  ["account-id", /\b(?:user|usr|u|acct|account|member|qa|tester|seat|pane|tmux|session|sess|worker|agent)[-_:][A-Za-z0-9][A-Za-z0-9._-]*/gi, "[id]"],
  // Build-lane worker names (muse-b7, muse-b11): internal process identities, found in the real seed review.
  ["worker", /\bmuse-[a-z]?\d+\b/gi, "[name]"],
  ["tmux-target", /\b[\w-]+:\d+\.\d+\b|%\d{1,4}\b/g, "[seat]"],
];

const HOST_RE = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{1,5})?\b/gi;
const CODE_EXT = /\.(?:m?[jt]sx?|cjs|py|go|rs|java|kt|rb|php|css|scss|html|json|md|ya?ml|toml|sh|sql|txt|lock|d\.ts|test|spec|pin)$/i;

function scrubHosts(s) {
  return s.replace(HOST_RE, (m) => {
    const host = m.toLowerCase().replace(/:\d+$/, "");
    if (CODE_EXT.test(host)) return m; // a file name like cart.test.ts, not a host
    if (/^\d/.test(host)) return m;
    if (PUBLIC_HOSTS.has(host) && !/:\d+$/.test(m)) return m;
    return "[host]";
  });
}

function shannon(s) {
  const f = new Map();
  for (const c of s) f.set(c, (f.get(c) || 0) + 1);
  let h = 0;
  for (const n of f.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}

// Pass 1's entropy rule (looser than pass 2's detector, so pass 2 is a real check).
const P1_TOKEN = /[A-Za-z0-9_\-+/=]{16,}/g;
function scrubEntropy(s) {
  return s.replace(P1_TOKEN, (t) => (/[A-Za-z]/.test(t) && /\d/.test(t) && shannon(t) >= 3.0 ? "[secret]" : t));
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

export function makeScrubber({ denyNames = [] } = {}) {
  const names = [...INTERNAL_NAMES_DEFAULT, ...denyNames].map((n) => String(n).trim()).filter((n) => n.length >= 2);
  const nameRe = names.length ? new RegExp(`\\b(?:${names.map(escapeRe).join("|")})\\b`, "gi") : null;
  return function scrubText(input) {
    if (typeof input !== "string") return null;
    let s = input.normalize("NFKC");
    for (const [, re, rep] of RULES) s = s.replace(re, rep);
    s = scrubHosts(s);
    if (nameRe) s = s.replace(nameRe, "[name]");
    s = scrubEntropy(s);
    return s.slice(0, 4000);
  };
}

// ── allow-list ──────────────────────────────────────────────────────────────
const SEVERITIES = new Set(["critical", "high", "medium", "low", "info"]);
const STATUSES = new Set(["OPEN", "FIXED_PENDING_VERIFY", "VERIFIED", "REOPENED", "NEEDS_HUMAN"]);
const REL_PATH = /^(?!\/)(?!.*\.\.)(?!~)[\w@.+-]+(?:\/[\w@.+-]+)*$/;

export function scrubRecord(rec, scrubText) {
  const out = {};
  const s = (v) => (typeof v === "string" ? scrubText(v) : null);
  out.ticket_id = typeof rec.ticket_id === "string" && /^[A-Z][A-Z0-9]*(?:-[A-Za-z0-9]+)+$/.test(rec.ticket_id) && rec.ticket_id.length <= 64 ? rec.ticket_id : "[id]";
  out.lens = typeof rec.lens === "string" && /^[a-z0-9-]{1,40}$/.test(rec.lens) ? rec.lens : null;
  out.severity = SEVERITIES.has(String(rec.severity).toLowerCase()) ? String(rec.severity).toLowerCase() : null;
  out.status = STATUSES.has(rec.status) ? rec.status : null;
  out.held = rec.held === true;
  out.root_cause_group = typeof rec.root_cause_group === "string" && /^[a-z0-9][a-z0-9-]{0,60}$/.test(rec.root_cause_group) ? rec.root_cause_group : (typeof rec.root_cause_group === "string" ? s(rec.root_cause_group) : null);
  out.title = s(rec.title);
  out.fix_note = s(rec.fix_note);
  out.diff_summary = s(rec.diff_summary);
  out.pin_test_paths = Array.isArray(rec.pin_test_paths) ? rec.pin_test_paths.filter((p) => typeof p === "string" && REL_PATH.test(p) && p.length <= 200 && scrubText(p) === p) : [];
  out.signature = typeof rec.signature === "string" && /^[0-9a-f]{24}$/.test(rec.signature) ? rec.signature : null;
  out.fixed_commit = typeof rec.fixed_commit === "string" && /^[0-9a-f]{7,40}$/.test(rec.fixed_commit) ? rec.fixed_commit : null;
  return out;
}

// ── pass 2: independent entropy-only detector + canaries ───────────────────
const P2_TOKEN_CHARS = /[A-Za-z0-9_\-+/=.]/;
const P2_SKIP_FIELDS = new Set(["signature", "fixed_commit"]); // validated hex by the allow-list
// A slug: every piece between - _ . / is a lowercase word, a short number, or a short
// code like gb1538 / hv03 / a11y. Ticket ids (FIX-world-creator-012), group names
// (gb1538-lens-run-genus) and file names (script_1.js) have this shape; keys and
// tokens do not (they mix case or interleave letters and digits in long runs).
// Found on the real seed: 320 of 320 pass-2 hits were slugs like these.
const SLUG_PIECE = /^(?:[a-z]+|\d{1,6}|[a-z]{1,4}\d{1,4}[a-z]{0,2})$/;
function isSlug(core) {
  const pieces = core.toLowerCase() === core || /^[A-Z]{2,5}-/.test(core) ? core.replace(/^[A-Z]{2,5}-/, "").split(/[-_./]+/) : null;
  return !!pieces && pieces.length > 1 && pieces.every((x) => x === "" || SLUG_PIECE.test(x));
}
const CANARIES = [/BEGIN [A-Z ]*PRIVATE KEY/, /\b(?:sk-|csk_|ghp_|github_pat_|AKIA|xox[abprs]-|AIza)/, /\/Users\/|\/workspace\/|~\/\.zuko|~\/\.hermes/, /@[A-Za-z0-9-]+\.[A-Za-z]{2,}/, /\bmuse-[a-z]?\d+\b/i, /\bDutch\b/i];

function tokensOf(s) {
  const out = [];
  let cur = "";
  for (const c of s) {
    if (P2_TOKEN_CHARS.test(c)) cur += c;
    else { if (cur) out.push(cur); cur = ""; }
  }
  if (cur) out.push(cur);
  return out;
}

export function entropyFindings(records) {
  const found = [];
  records.forEach((r, i) => {
    for (const [k, v] of Object.entries(r)) {
      if (P2_SKIP_FIELDS.has(k)) continue;
      const strings = Array.isArray(v) ? v.filter((x) => typeof x === "string") : typeof v === "string" ? [v] : [];
      for (const str of strings) {
        for (const re of CANARIES) if (re.test(str)) found.push({ record: i, field: k, kind: "canary", sample: str.slice(0, 12) + "…" });
        for (const t of tokensOf(str)) {
          const core = t.replace(/^[.\-/]+|[.\-/]+$/g, "");
          let classes = 0;
          if (/[a-z]/.test(core)) classes++;
          if (/[A-Z]/.test(core)) classes++;
          if (/\d/.test(core)) classes++;
          if (core.length >= 20 && classes >= 2 && !isSlug(core) && /\d/.test(core) && shannon(core) >= 3.3) {
            found.push({ record: i, field: k, kind: "entropy", sample: core.slice(0, 6) + "…" });
          }
        }
      }
    }
  });
  return found;
}

/** Scrub a batch; returns records and a gate report. */
export function scrubSeed(records, opts = {}) {
  const scrubText = makeScrubber(opts);
  const out = records.map((r) => scrubRecord(r, scrubText));
  const survivors = entropyFindings(out);
  const gatePassed = survivors.length === 0;
  return {
    header: { kind: "concord-code-seed", scrubVersion: SCRUB_VERSION, scrubbed: gatePassed, signedOff: false, count: out.length, pass2Survivors: survivors.length },
    records: out,
    survivors,
  };
}

/** Deterministic random sample for the human sign-off (seeded by the content hash). */
export function sampleForSignOff(records, n = 50) {
  const seed = crypto.createHash("sha256").update(JSON.stringify(records)).digest();
  const idx = records.map((_, i) => i);
  let k = 0;
  for (let i = idx.length - 1; i > 0; i--) {
    const j = seed.readUInt32BE((k++ % 7) * 4) % (i + 1);
    seed[(k % 32)] ^= i & 0xff;
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, Math.min(n, idx.length)).sort((a, b) => a - b).map((i) => ({ index: i, ...records[i] }));
}

// ── CLI ─────────────────────────────────────────────────────────────────────
function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const input = arg("--in");
  const out = arg("--out");
  if (!input || !out) { console.error("usage: seed-scrub.mjs --in <seed.jsonl> --out <scrubbed.jsonl> [--deny-names <file>] [--sample N --sample-out <file>]"); process.exit(2); }
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  for (const p of [out, arg("--sample-out")].filter(Boolean)) {
    const abs = path.resolve(p);
    if (abs === repo || abs.startsWith(repo + path.sep)) { console.error(`refused: ${p} is inside the repository; seed output never goes in git`); process.exit(2); }
  }
  const lines = fs.readFileSync(input, "utf8").split("\n").filter(Boolean);
  const rows = [];
  for (const l of lines) { try { const o = JSON.parse(l); if (o && o.ticket_id !== undefined) rows.push(o); } catch { /* header or bad line */ } }
  const denyNames = arg("--deny-names") ? fs.readFileSync(arg("--deny-names"), "utf8").split("\n") : [];
  const r = scrubSeed(rows, { denyNames });
  if (!r.header.scrubbed) {
    console.error(`GATE FAILED: pass 2 found ${r.survivors.length} survivor(s); nothing written.`);
    for (const s of r.survivors.slice(0, 20)) console.error(`  record ${s.record} ${s.field}: ${s.kind} ${s.sample}`);
    process.exit(3);
  }
  fs.writeFileSync(out, [JSON.stringify(r.header), ...r.records.map((x) => JSON.stringify(x))].join("\n") + "\n");
  console.log(`gate passed: ${r.records.length} records, pass 2 survivors 0. signedOff=false until Dutch signs the sample.`);
  const n = Number(arg("--sample") || 0);
  if (n > 0 && arg("--sample-out")) {
    fs.writeFileSync(arg("--sample-out"), sampleForSignOff(r.records, n).map((x) => JSON.stringify(x)).join("\n") + "\n");
    console.log(`wrote a ${Math.min(n, r.records.length)}-record sample for sign-off.`);
  }
}
