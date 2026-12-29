// CC-MEM-02 pins: the seed scrub is a hard gate. A planted-secrets fixture must
// leave 0 survivors in both passes; pass 2 must catch what pass 1 would miss.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { scrubSeed, entropyFindings, makeScrubber, sampleForSignOff } from "../../../scripts/concord-code/seed-scrub.mjs";

const SCRIPT = fileURLToPath(new URL("../../../scripts/concord-code/seed-scrub.mjs", import.meta.url));

// Every planted value is fake and built at runtime so no scanner sees a real-looking key in git.
const k = (p, n, c = "A1b2C3d4") => p + c.repeat(Math.ceil(n / c.length)).slice(0, n);
const PLANTED = {
  openai: k("sk-proj-", 40), anthropic: k("sk-ant-", 40), csk: k("csk_", 30), github: k("ghp_", 36),
  google: k("AIza", 35), slack: k("xoxb-", 30), aws: "AKIA" + "Q".repeat(8) + "7".repeat(8), stripe: k("sk_live_", 24),
  jwt: "eyJ" + k("hbGci", 20) + "." + k("eyJzd", 30) + "." + k("SflKx", 30),
  pem: "-----BEGIN RSA PRIVATE KEY-----\n" + k("MIIE", 60) + "\n-----END RSA PRIVATE KEY-----",
  random: "q8Zr2LmX9vT4nB7kW3pY6sD1fH5jC0eA", email: "dutch.qa@zuko-lab.dev", ip: "10.12.4.7:6443",
  host: "build-box-3.internal.corp:8080", path1: "/Users/example/work/concord/server.js", path2: "/workspace/evidence/run-12.png",
  path3: "~/.zuko/seat-2/log.txt", path4: "~/.hermes/config.json", uuid: "3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c",
  qa: "qa-account-77", seat: "seat:west-4", tmux: "lane:2.1", evidence: "audit/fix-list/evidence/T-12/shot.png",
};

function plantedRecords() {
  const all = Object.values(PLANTED).join(" ");
  return [
    { ticket_id: "CC-FIX-12", lens: "code", severity: "high", status: "VERIFIED", title: `login fails for ${PLANTED.email}`,
      fix_note: `Rotated ${PLANTED.openai} and set password=hunter2secret; host ${PLANTED.host}; token: ${PLANTED.github}`,
      diff_summary: `server/routes/auth.js +12 -3; see ${PLANTED.path1} and ${PLANTED.evidence}`,
      pin_test_paths: ["server/tests/auth-login.test.js", PLANTED.path1, "../etc/passwd"], signature: "a".repeat(24), fixed_commit: "abc1234" },
    { ticket_id: "CC-FIX-13", lens: "world", severity: "medium", status: "VERIFIED", title: "everything", fix_note: all, diff_summary: all,
      pin_test_paths: [], signature: "0123456789abcdef01234567", root_cause_group: "Seat west-4 of " + PLANTED.qa },
    { ticket_id: "/Users/example/x", lens: "Bad Lens!", severity: "urgent", status: "maybe", secret_field: PLANTED.anthropic,
      fix_note: `Authorization: Bearer ${PLANTED.csk} cookie=${PLANTED.random}`, diff_summary: `postgres://admin:pw@db.prod.local:5432/app ${PLANTED.pem}` },
  ];
}

test("planted-secrets fixture: pass 2 reports 0 survivors and no planted value survives anywhere", () => {
  const r = scrubSeed(plantedRecords(), { denyNames: ["dutch", "west-4"] });
  assert.deepEqual(r.survivors, []);
  assert.equal(r.header.scrubbed, true);
  assert.equal(r.header.signedOff, false, "only Dutch's sample sign-off sets this, never the script");
  const text = JSON.stringify(r.records);
  for (const [name, v] of Object.entries(PLANTED)) {
    for (const part of v.split(/[\s\n]+/).filter((x) => x.length >= 8)) assert.ok(!text.includes(part), `${name} survived: ${part.slice(0, 10)}…`);
  }
  for (const word of ["dutch", "zuko", "hermes", "hunter2secret", "admin:pw", "/Users/", "/workspace/", "west-4"]) {
    assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `${word} survived`);
  }
});

test("only allow-listed fields come out; shaped fields are validated, not scrubbed", () => {
  const [a, , c] = scrubSeed(plantedRecords(), { denyNames: ["dutch"] }).records;
  assert.deepEqual(Object.keys(a).sort(), ["diff_summary", "fix_note", "fixed_commit", "held", "lens", "pin_test_paths", "root_cause_group", "severity", "signature", "status", "ticket_id", "title"]);
  assert.deepEqual(a.pin_test_paths, ["server/tests/auth-login.test.js"]);
  assert.ok(a.diff_summary.startsWith("server/routes/auth.js +12 -3"), "repo-relative file names are kept");
  assert.equal(c.ticket_id, "[id]");
  assert.equal(c.lens, null);
  assert.equal(c.severity, null);
  assert.equal(c.status, null);
  assert.ok(!("secret_field" in c));
});

test("pass 2 is independent: it catches a high-entropy token the rules would not see", () => {
  // Simulate a pass-1 miss by handing pass 2 a raw record.
  const leaked = [{ ticket_id: "CC-FIX-1", fix_note: "value 7fJq2Lx9Rm4Tv8Wn3Kp6Zs1Yb5Hc0Ga left in" }];
  assert.equal(entropyFindings(leaked).length, 1);
  // And it does not flag ordinary engineering text.
  const clean = [{ ticket_id: "CC-FIX-2", fix_note: "useMemo in CartPanel.tsx re-ran on every render; added deps array. server/tests/cart-panel.test.js pins it.", diff_summary: "components/cart/CartPanel.tsx +4 -2" }];
  assert.equal(entropyFindings(clean).length, 0);
});

test("pass 2 lets slug identifiers through but still catches key-shaped tokens", () => {
  // Shapes taken from the real seed run: every pass-2 hit there was one of these.
  const slugs = [{ ticket_id: "FIX-world-creator-012", root_cause_group: "gb1538-lens-run-genus", fix_note: "hv60-residual-landed-evolved, lighthouse-a11y-bundle, nat64-embedded-address-never-classified, script_1.js/untitled.js" }];
  assert.equal(entropyFindings(slugs).length, 0);
  // Still caught: interleaved letters+digits, mixed case, long hex/base64 runs, even when dashed.
  for (const v of ["a8f3k2-x9q7m4-z2c6v1-p0w5", "FIX-7fJq2Lx9Rm4Tv8Wn3Kp6", "deadbeef0123456789abcdef0123", "k3y-9f8e7d6c5b4a39281706f5e4"]) {
    assert.equal(entropyFindings([{ fix_note: `left ${v} in` }]).length, 1, v);
  }
});

test("worker names and the owner's name are scrubbed, and pass 2 catches them if pass 1 misses", () => {
  const scrub = makeScrubber();
  assert.equal(scrub("built by muse-b7, landed by muse-b11; Dutch/office only"), "built by [name], landed by [name]; [name]/office only");
  assert.equal(entropyFindings([{ fix_note: "built by muse-b7" }]).length, 1);
  assert.equal(entropyFindings([{ fix_note: "ask Dutch" }]).length, 1);
});

test("pass 2 canaries fire on known shapes even when short", () => {
  assert.equal(entropyFindings([{ x: "key sk-abc" }]).length, 1);
  assert.equal(entropyFindings([{ x: "see ~/.zuko" }]).length, 1);
  assert.equal(entropyFindings([{ x: "mail a@b.io" }]).length, 1);
});

test("ordinary fix text keeps its meaning", () => {
  const s = makeScrubber()("Null check in lib/cart.ts:42 — fixed off-by-one in pagination (see docs on developer.mozilla.org).");
  assert.equal(s, "Null check in lib/cart.ts:42 — fixed off-by-one in pagination (see docs on developer.mozilla.org).");
});

test("the sign-off sample is deterministic, sized, and indexed", () => {
  const recs = Array.from({ length: 120 }, (_, i) => ({ ticket_id: `CC-FIX-${i}` }));
  const a = sampleForSignOff(recs, 50);
  assert.equal(a.length, 50);
  assert.deepEqual(a, sampleForSignOff(recs, 50));
  assert.equal(new Set(a.map((x) => x.index)).size, 50);
  assert.equal(sampleForSignOff(recs.slice(0, 10), 50).length, 10);
});

test("CLI: refuses to write inside the repo; writes outside; fails closed on survivors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seed-scrub-"));
  try {
    const inp = path.join(dir, "seed.jsonl");
    fs.writeFileSync(inp, [JSON.stringify({ kind: "header" }), ...plantedRecords().map((r) => JSON.stringify(r))].join("\n"));
    const repoOut = fileURLToPath(new URL("../../../scrubbed.jsonl", import.meta.url));
    const refused = spawnSync(process.execPath, [SCRIPT, "--in", inp, "--out", repoOut], { encoding: "utf8" });
    assert.equal(refused.status, 2);
    assert.ok(!fs.existsSync(repoOut));
    const out = path.join(dir, "out.jsonl");
    const ok = spawnSync(process.execPath, [SCRIPT, "--in", inp, "--out", out, "--sample", "2", "--sample-out", path.join(dir, "s.jsonl")], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const lines = fs.readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines[0].scrubbed, true);
    assert.equal(lines[0].signedOff, false);
    assert.equal(lines.length, 4);
    assert.equal(fs.readFileSync(path.join(dir, "s.jsonl"), "utf8").trim().split("\n").length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
