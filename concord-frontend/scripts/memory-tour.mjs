#!/usr/bin/env node
/**
 * memory-tour — what does one browser tab keep as you move through Concord?
 *
 *   node scripts/memory-tour.mjs --base http://localhost:3000 --lenses chat,world,graph,... \
 *        [--rounds 2] [--dwell-ms 8000] [--out tour.json] [--snapshots dir]
 *
 * A long session in one tab, not one lens held open (tests/e2e/leak-soak.spec.ts does
 * that): signed in (CONCORD_WALK_MEMBER_USER / _PASS), the tab visits each lens in
 * turn, client-side where the shell allows it, for --rounds passes. After every lens it
 * forces two GCs over CDP and records the post-GC JS heap, DOM nodes, listeners and
 * documents. A lens that leaks shows up as a heap that steps up when you leave it and
 * never comes back down. --snapshots writes a heap snapshot after the first and the last
 * round, for a retainer diff (scripts/heap-snapshot-diff.mjs).
 *
 * Chromium measures V8's heap; Safari's JavaScriptCore and WebKit differ in detail, but
 * what a page retains — detached DOM, listeners, caches, timers holding closures — is the
 * page's own doing and is retained in both.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg("base", "http://localhost:3000");
const LENSES = arg("lenses", "chat,world,graph,feed,music,studio,code,healthcare,finance,calendar").split(",");
const ROUNDS = Number(arg("rounds", 2));
const DWELL = Number(arg("dwell-ms", 8000));
const OUT = arg("out", null);
const SNAP = arg("snapshots", null);
const user = process.env.CONCORD_WALK_MEMBER_USER, pass = process.env.CONCORD_WALK_MEMBER_PASS;
if (!user || !pass) { console.error("set CONCORD_WALK_MEMBER_USER and CONCORD_WALK_MEMBER_PASS"); process.exit(2); }

const browser = await chromium.launch({ executablePath: process.env.CONCORD_WALK_CHROMIUM || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(() => { try { localStorage.setItem("concord_cookie_consent", "accepted"); } catch { /* storage blocked */ } });
const login = await ctx.request.post(`${BASE}/api/auth/login`, { data: { ...(user.includes("@") ? { email: user } : { username: user }), password: pass }, failOnStatusCode: false });
if (login.status() >= 400) { console.error(`sign-in failed: HTTP ${login.status()}`); process.exit(1); }
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("HeapProfiler.enable");
await cdp.send("Performance.enable");

// The JS heap is only part of a tab: decoded images, canvases, WebGL buffers, media and
// the compositor live outside it. On Linux, also total the resident memory of Chromium's
// renderer and GPU processes (the closest stand-in for what Activity Monitor shows for a
// Safari tab). Elsewhere these are null.
function procMB() {
  if (process.platform !== "linux") return { rendererMB: null, gpuMB: null };
  let renderer = 0, gpu = 0;
  for (const pid of fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (!/chrom/i.test(cmd)) continue;
      const rss = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] || 0) / 1024;
      if (cmd.includes("--type=renderer")) renderer += rss; else if (cmd.includes("--type=gpu-process")) gpu += rss;
    } catch { /* process exited */ }
  }
  return { rendererMB: Math.round(renderer), gpuMB: Math.round(gpu) };
}

async function measure() {
  for (let i = 0; i < 2; i++) await cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  return { heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), nodes: m.Nodes, listeners: m.JSEventListeners, documents: m.Documents, frames: m.Frames, ...procMB() };
}

async function snapshot(file) {
  const chunks = [];
  const onChunk = (e) => chunks.push(e.chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, chunks.join(""));
}

// Navigate the way a person does: through the app's own router when it is mounted
// (Next.js client navigation keeps the same document, which is where retention builds
// up), and with a full load only the first time.
async function go(lens) {
  const url = `/lenses/${lens}`;
  const viaRouter = await page.evaluate((u) => {
    const r = window.next?.router;
    if (r && typeof r.push === "function") { r.push(u); return true; }
    return false;
  }, url).catch(() => false);
  if (!viaRouter) await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForURL((u) => u.pathname.startsWith(url), { timeout: 30000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(DWELL);
  return viaRouter ? "router" : "load";
}

await page.goto(`${BASE}/lenses/${LENSES[0]}`, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
const samples = [{ round: 0, lens: "(start)", how: "load", ...(await measure()) }];
console.error(`start ${JSON.stringify(samples[0])}`);
for (let round = 1; round <= ROUNDS; round++) {
  for (const lens of LENSES) {
    const how = await go(lens);
    const s = { round, lens, how, ...(await measure()) };
    samples.push(s);
    console.error(`r${round} ${lens.padEnd(16)} ${how.padEnd(6)} heap ${String(s.heapMB).padStart(7)} MB  nodes ${String(s.nodes).padStart(7)}  listeners ${String(s.listeners).padStart(6)}  docs ${s.documents}  renderer ${s.rendererMB ?? "-"} MB  gpu ${s.gpuMB ?? "-"} MB`);
  }
  if (SNAP && (round === 1 || round === ROUNDS)) await snapshot(path.join(SNAP, `round-${round}.heapsnapshot`));
}
// Per lens: how much the heap rose across the visit, and whether round 2 gave it back.
const perLens = LENSES.map((lens) => {
  const idx = samples.findIndex((x) => x.lens === lens && x.round === 1);
  const r1 = samples[idx], prev = samples[idx - 1];
  const rN = samples.filter((x) => x.lens === lens).at(-1);
  return { lens, stepMB: +(r1.heapMB - prev.heapMB).toFixed(1), round1MB: r1.heapMB, lastRoundMB: rN.heapMB, nodes: r1.nodes, listeners: r1.listeners, rendererMB: r1.rendererMB, lastRendererMB: rN.rendererMB };
});
const out = { base: BASE, rounds: ROUNDS, dwellMs: DWELL, samples, perLens, growthMB: +(samples.at(-1).heapMB - samples[1].heapMB).toFixed(1) };
if (OUT) fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ growthMB: out.growthMB, end: samples.at(-1), perLens }));
await browser.close();
