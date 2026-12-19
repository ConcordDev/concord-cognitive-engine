#!/usr/bin/env node
/**
 * mac-capacity — how many users can this Concord server hold?
 *
 *   node scripts/load/mac-capacity.mjs --base http://127.0.0.1:5050 [--steps 10,25,50,100,200] \
 *        [--step-seconds 60] [--pid <server pid>] [--out result.json] [--accounts <n, default: largest step>]
 *
 * Ramps simulated people and reports, per step, how long a page takes, how
 * long background polls take, how many requests failed, and the server's RSS
 * and CPU (from /proc on Linux or `ps` on macOS when --pid is given).
 *
 * A simulated person (seeded, so runs are comparable):
 *   - signed in (80 %) or a visitor (20 %);
 *   - opens a page: the requests a lens page makes on load, in parallel —
 *     /api/auth/me, two read macros through /api/lens/run, the DTU list, the
 *     Web Vitals beacon. "Page time" is until all of them have answered;
 *   - reads it for 4–12 s, then opens another;
 *   - while signed in, polls notifications and guidance every 15 s, as the shell does.
 *
 * A step "holds" when page p95 ≤ --page-p95-ms (1500) and failures ≤ --max-fail (1 %);
 * capacity is the last step that held. Failures are 5xx (including 503 shed), 429
 * and timeouts (--timeout-ms, 10 s). Accounts are created on the server under test
 * (CONCORD_RATE_LIMIT_BYPASS=1 helps on a test box); never point this at production.
 *
 * Read macros come from --macros <file> ("domain name" per line); by default, a
 * small built-in set of real list/summary macros.
 *
 * Each simulated person sends their own CF-Connecting-IP (10.77.x.y), as the Mac's
 * Cloudflare tunnel does for real visitors; the server honours it only from loopback
 * (lib/trusted-client-ip.js). Without it every simulated person shares 127.0.0.1 and the
 * per-IP limiter throttles them as if they were one visitor. --no-cf-ip turns it off
 * (a server reached directly, not through a tunnel).
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg("base", "http://127.0.0.1:5050");
const STEPS = arg("steps", "10,25,50,100,200").split(",").map(Number);
const STEP_S = Number(arg("step-seconds", 60));
const PID = arg("pid", null);
const OUT = arg("out", null);
// One account per simulated person by default: per-user rate limits are real, and
// sharing an account between simulated people trips them in a way real users don't.
const ACCOUNTS = Number(arg("accounts", Math.max(...STEPS)));
const PAGE_P95 = Number(arg("page-p95-ms", 1500));
const MAX_FAIL = Number(arg("max-fail", 0.01));
const TIMEOUT = Number(arg("timeout-ms", 10_000));
const CF_IP = !process.argv.includes("--no-cf-ip");
const ipFor = (i) => `10.77.${(i >> 8) & 255}.${(i & 255) || 1}`;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const DEFAULT_MACROS = [
  ["finance", "accounts-list"], ["realestate", "listings-list"], ["insurance", "policy-list"], ["accounting", "invoice-list"],
  ["crypto", "watchlist-list"], ["calendar", "feed"], ["music", "feed"], ["creative", "list"], ["hypothesis", "list"],
  ["goals", "list"], ["dtu", "stats"], ["lens", "list"], ["fitness", "feed"], ["retail", "feed"], ["education", "feed"],
];
const MACROS = arg("macros", null) ? fs.readFileSync(arg("macros"), "utf8").trim().split("\n").map((l) => l.trim().split(/\s+/)) : DEFAULT_MACROS;

let seed = 20261129;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(path, { method = "GET", headers = {}, body } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), TIMEOUT);
  const t0 = performance.now();
  try {
    const r = await fetch(BASE + path, { method, headers: { "user-agent": UA, ...headers }, body, signal: ctl.signal });
    await r.arrayBuffer();
    return { ms: performance.now() - t0, status: r.status, fail: r.status >= 500 || r.status === 429 };
  } catch { return { ms: performance.now() - t0, status: "timeout", fail: true }; } finally { clearTimeout(t); }
}

async function makeAccounts(n) {
  const out = [];
  const tag = Date.now().toString(36);
  for (let i = 0; i < n; i++) {
    const u = `cap${tag}${i}`;
    const r = await fetch(`${BASE}/api/auth/register`, { method: "POST", headers: { "user-agent": UA, "content-type": "application/json", ...(CF_IP ? { "cf-connecting-ip": ipFor(i + 1) } : {}) },
      body: JSON.stringify({ username: u, email: `${u}@example.test`, password: "Capacity-pass-2026!", dateOfBirth: "1990-01-01" }) });
    const j = await r.json().catch(() => ({}));
    const tok = j.token || j.accessToken;
    if (tok) out.push({ authorization: `Bearer ${tok}` });
    // Never carry on with fewer accounts than asked: people would share them and trip per-user limits.
    else throw new Error(`could not create test account ${i + 1} of ${n}: HTTP ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  }
  return out;
}

function sampleProc(pid) {
  try {
    if (process.platform === "linux") {
      const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
      const rss = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024;
      return { cpuTicks: Number(st[11]) + Number(st[12]), rssMb: Math.round(rss), at: Date.now() };
    }
    const [cpu, rss] = execFileSync("ps", ["-o", "%cpu=,rss=", "-p", String(pid)], { encoding: "utf8" }).trim().split(/\s+/).map(Number);
    return { cpuPct: cpu, rssMb: Math.round(rss / 1024), at: Date.now() };
  } catch { return null; }
}

async function runStep(users, accounts) {
  const page = [], poll = [], codes = {}; let fails = 0, total = 0;
  const note = (r) => { total++; codes[r.status] = (codes[r.status] || 0) + 1; if (r.fail) fails++; };
  const until = Date.now() + STEP_S * 1000;
  const person = async (i) => {
    const auth = rnd() < 0.8 ? accounts[i % accounts.length] : null;
    const H = { ...(auth || {}), ...(CF_IP ? { "cf-connecting-ip": ipFor(i + 1) } : {}) };
    await sleep(rnd() * 3000); // arrivals spread over the first 3 s
    const poller = auth ? (async () => {
      while (Date.now() < until) {
        await sleep(15_000 * (0.8 + rnd() * 0.4));
        if (Date.now() >= until) break;
        const rs = await Promise.all([req("/api/notifications/count", { headers: H }), req("/api/guidance/suggestions", { headers: H })]);
        for (const r of rs) { note(r); poll.push(r.ms); }
      }
    })() : null;
    while (Date.now() < until) {
      const [d1, m1] = MACROS[Math.floor(rnd() * MACROS.length)];
      const [d2, m2] = MACROS[Math.floor(rnd() * MACROS.length)];
      const t0 = performance.now();
      const calls = [
        req(`/api/dtus?limit=20&offset=${Math.floor(rnd() * 40) * 20}`, { headers: H }),
        req("/api/metrics/vitals", { method: "POST", headers: { ...(CF_IP ? { "cf-connecting-ip": ipFor(i + 1) } : {}), "content-type": "application/json" }, body: JSON.stringify({ name: "LCP", value: 1800, rating: "good", path: `/lenses/${d1}` }) }),
      ];
      if (auth) {
        calls.push(req("/api/auth/me", { headers: H }));
        for (const [d, m] of [[d1, m1], [d2, m2]]) calls.push(req("/api/lens/run", { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ domain: d, name: m, input: {} }) }));
      }
      const rs = await Promise.all(calls);
      for (const r of rs) note(r);
      page.push(performance.now() - t0);
      await sleep(4000 + rnd() * 8000);
    }
    await poller;
  };
  const before = PID ? sampleProc(PID) : null;
  const samples = [];
  const sampler = PID ? setInterval(() => { const s = sampleProc(PID); if (s) samples.push(s); }, 2000) : null;
  await Promise.all(Array.from({ length: users }, (_, i) => person(i)));
  if (sampler) clearInterval(sampler);
  const after = PID ? sampleProc(PID) : null;
  let cpuPct = null;
  if (before && after && before.cpuTicks != null) cpuPct = Math.round((100 * (after.cpuTicks - before.cpuTicks) / 100) / ((after.at - before.at) / 1000));
  else if (samples.length && samples[0].cpuPct != null) cpuPct = Math.round(samples.reduce((s, x) => s + x.cpuPct, 0) / samples.length);
  const failRate = total ? fails / total : 0;
  const pageP95 = pct(page, 0.95);
  return {
    users, seconds: STEP_S, requests: total, rps: +(total / STEP_S).toFixed(1), pages: page.length,
    page: { p50: pct(page, 0.5), p95: pageP95, max: pct(page, 1) }, poll: { p50: pct(poll, 0.5), p95: pct(poll, 0.95), max: pct(poll, 1) },
    failRate: +(failRate * 100).toFixed(2), codes,
    server: PID ? { cpuPct, rssMbMax: samples.length ? Math.max(...samples.map((s) => s.rssMb)) : after?.rssMb ?? null } : null,
    held: pageP95 != null && pageP95 <= PAGE_P95 && failRate <= MAX_FAIL,
  };
}

const accounts = await makeAccounts(ACCOUNTS);
console.error(`accounts: ${accounts.length}; steps ${STEPS.join(", ")} × ${STEP_S}s against ${BASE}`);
const results = [];
for (const users of STEPS) {
  const r = await runStep(users, accounts);
  results.push(r);
  console.error(`${String(users).padStart(4)} users | page p50 ${r.page.p50} p95 ${r.page.p95} ms | poll p95 ${r.poll.p95} ms | ${r.rps} req/s | fail ${r.failRate}% | ${r.server ? `cpu ${r.server.cpuPct}% rss ${r.server.rssMbMax} MB | ` : ""}${r.held ? "holds" : "DOES NOT HOLD"}`);
  await sleep(5000);
}
// The last step of the unbroken run of steps that held (a later lucky step doesn't count).
let capacity = 0;
for (const r of results) { if (!r.held) break; capacity = r.users; }
const out = { base: BASE, criteria: { pageP95Ms: PAGE_P95, maxFailRate: MAX_FAIL }, capacityUsers: capacity, steps: results };
if (OUT) fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ capacityUsers: capacity, steps: results.map((r) => ({ users: r.users, pageP95: r.page.p95, pollP95: r.poll.p95, failRate: r.failRate, held: r.held, cpuPct: r.server?.cpuPct, rssMb: r.server?.rssMbMax })) }));
