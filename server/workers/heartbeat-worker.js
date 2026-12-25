// server/workers/heartbeat-worker.js
//
// The heartbeat, on another machine. It groups thoughts into MEGAs and HYPERs there
// and sends the live server small batches to apply, so the live server only does the
// writing. It never opens the database: it reads and writes through
// /api/internal/heartbeat (routes/heartbeat-worker.js).
//
//   node server/workers/heartbeat-worker.js
//
//   CONCORD_HEARTBEAT_WRITER_URL     the live server, e.g. http://127.0.0.1:5050  (required)
//   CONCORD_HEARTBEAT_READ_URL       a read router or replica; default: the writer
//   CONCORD_HEARTBEAT_WORKER_TOKEN   the same token the server has  (required)
//   CONCORD_HEARTBEAT_WORKER_AUTOGEN, _DREAM, _EVOLUTION, _SYNTH = 1
//                                    also write new thoughts. All off by default. Each also
//                                    needs its switch on in Concord, and someone using it.
//   CONCORD_HEARTBEAT_WORKER_THINK_MINUTES   the least time between two of a kind; default 60
//
// How to install it: deploy/dell/README.md.

import crypto from "node:crypto";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { runConsolidationCycle } from "../lib/consolidation-cycle.js";
import { clusterDtus } from "../lib/dtu-cluster.js";

const RENEW_MS = 30_000;
const RELOAD_MS = 6 * 3600_000; // a full reread now and then drops what was deleted
const SEND_CLUSTERS = 4;
const THINKERS = ["autogen", "dream", "evolution", "synth"];

class Later extends Error {}

export function createHeartbeatWorker({
  writerUrl, readUrl = writerUrl, token, owner = `${os.hostname()}:${process.pid}`, think = {}, thinkEveryMs = 3600_000,
  fetch = globalThis.fetch, now = Date.now, generate = askSubconscious, log = () => {},
}) {
  const dtus = new Map();
  const place = new Map();
  const lastThought = {};
  const status = { lastCycleAt: 0, errors: 0, lastError: null };
  let feedAt = 0, loadedAt = 0, waitUntil = 0, misses = 0, unsent = null;
  const thinks = THINKERS.filter((k) => think[k]);

  /** Wait as long as asked, and longer each time in a row. */
  function backOff(seconds, reason) {
    misses++;
    waitUntil = now() + Math.max(seconds * 1000, Math.min(300_000, 5000 * 2 ** (misses - 1)));
    throw new Later(reason);
  }

  async function call(base, path, body, { patient = true } = {}) {
    let res;
    try {
      res = await fetch(`${base.replace(/\/+$/, "")}/api/internal/heartbeat${path}`, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      if (!patient) throw e;
      return backOff(0, `unreachable: ${e?.message}`);
    }
    if (patient && (res.status === 429 || res.status >= 500)) return backOff(Number(res.headers.get("retry-after")) || 0, `asked_to_wait_${res.status}`);
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${path} ${res.status} ${out.error || ""}`.trim());
    if (patient) misses = 0;
    return out;
  }

  /** Never waits its turn: a server that is busy still needs to know we are here. */
  const checkIn = () => call(writerUrl, "/lease", { owner, status }, { patient: false });

  async function refresh() {
    if (!loadedAt || now() - loadedAt > RELOAD_MS) { dtus.clear(); feedAt = 0; loadedAt = now(); }
    for (let more = true; more;) {
      const page = await call(readUrl, `/dtus?after=${feedAt}&limit=500${thinks.length ? "&full=1" : ""}`);
      for (const d of page.dtus) dtus.set(d.id, d);
      ({ next: feedAt, more } = page);
    }
  }

  /** The batch keeps its id until the server has it, so sending it twice applies it once. */
  async function send(ops) {
    if (ops) unsent = { batchId: crypto.randomUUID(), owner, ops };
    if (!unsent) return [];
    let results;
    try { ({ results } = await call(writerUrl, "/apply", unsent)); }
    catch (e) { if (!(e instanceof Later)) unsent = null; throw e; }
    unsent = null;
    for (const r of results) for (const id of r.gone || []) dtus.delete(id);
    return results;
  }

  async function consolidate(plan) {
    const group = (fromTier) => clusterDtus([...dtus.values()], { fromTier, maxItems: plan.maxItems, budgetMs: plan.clusterBudgetMs }, { cursor: place });
    let stopped = null;
    const out = await runConsolidationCycle({
      budgetMs: Infinity,
      clusterRegular: () => group("regular"),
      clusterMega: () => group("mega"),
      promoteBatch: async (clusters, tier) => {
        const { min, max } = plan[tier];
        // The server skips groups it has already made or refused, so offer a few spare.
        const worth = clusters.filter((c) => c.ids.length >= min).slice(0, max * 4).map((c) => c.ids.slice(0, 500));
        let made = 0;
        for (let i = 0; i < worth.length && made < max; i += SEND_CLUSTERS) {
          const [r] = await send([{ op: "promote", tier, clusters: worth.slice(i, i + SEND_CLUSTERS) }]);
          made += r?.items || 0;
        }
        if (made) await refresh();
        return made;
      },
      megaPopulation: () => [...dtus.values()].filter((d) => d.tier === "mega").length,
      hyperMinPopulation: plan.hyperMinPopulation,
      onError: (e) => { stopped = stopped || e; },
    });
    if (stopped) throw stopped;
    await send([{ op: "consolidated", at: now() }]);
    log("consolidated", out);
    return out;
  }

  async function thinkOnce(kind) {
    lastThought[kind] = now();
    const [{ runPipeline }, { evaluateAutogenCandidate }] = await Promise.all([import("../emergent/autogen-pipeline.js"), import("../lib/dtu-write-guard.js")]);
    const r = await runPipeline({ dtus, shadowDtus: new Map() }, { ...(kind === "autogen" ? {} : { variant: kind }), callOllama: generate });
    if (!r?.ok || !r.candidate) return log("no_thought", { kind, reason: r?.error });
    const fit = kind === "autogen" ? evaluateAutogenCandidate(r, r.candidate) : { ok: true };
    if (!fit.ok) return log("no_thought", { kind, reason: fit.error });
    return send([{ op: "create", kind, dtu: r.candidate }]);
  }

  /** One look at the world: check in, then do what is due. */
  async function cycle() {
    try {
      const plan = await checkIn();
      if (now() < waitUntil) return { did: "waiting", until: waitUntil };
      if (unsent) await send();
      if (!plan.enabled) return { did: "switched_off" };
      let did = "nothing_due";
      if (plan.consolidation.due) { await refresh(); await consolidate(plan.consolidation); did = "consolidated"; }
      const kind = thinks.find((k) => plan.think?.[k] && now() - (lastThought[k] || 0) >= thinkEveryMs);
      if (kind) { await refresh(); await thinkOnce(kind); did = kind; }
      status.lastCycleAt = now();
      return { did };
    } catch (e) {
      if (e instanceof Later) return { did: "waiting", until: waitUntil, reason: e.message };
      status.errors++;
      status.lastError = String(e?.message || e).slice(0, 200);
      log("cycle_failed", { error: status.lastError });
      return { did: "failed", error: status.lastError };
    }
  }

  let timer = null, renewer = null, stopping = false;
  return {
    cycle, status, owner,
    async run() {
      // Renewed on its own clock, so a long cycle doesn't lose the lease.
      renewer = setInterval(() => { checkIn().catch(() => {}); }, RENEW_MS);
      while (!stopping) {
        await cycle();
        if (!stopping) await new Promise((r) => { timer = { r, t: setTimeout(r, RENEW_MS) }; });
      }
    },
    stop() { stopping = true; clearInterval(renewer); if (timer) { clearTimeout(timer.t); timer.r(); } },
  };
}

/** The same background model, address and request rules the server uses. */
async function askSubconscious(prompt, { system, temperature = 0.7, maxTokens = 500 } = {}) {
  const [{ BRAIN_CONFIG }, { installOllamaRequestGuard }] = await Promise.all([import("../lib/brain-config.js"), import("../lib/ollama-request-guard.js")]);
  installOllamaRequestGuard(BRAIN_CONFIG);
  const { url, model } = BRAIN_CONFIG.subconscious;
  const res = await globalThis.fetch(`${url}/api/chat`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({ model, stream: false, messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }], options: { temperature, num_predict: maxTokens } }),
  });
  if (!res.ok) return { ok: false, error: `model_${res.status}` };
  const content = (await res.json())?.message?.content || "";
  return content ? { ok: true, content } : { ok: false, error: "empty_answer" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const missing = ["CONCORD_HEARTBEAT_WRITER_URL", "CONCORD_HEARTBEAT_WORKER_TOKEN"].filter((k) => !env[k]);
  if (missing.length) { console.error(`Set ${missing.join(" and ")}.`); process.exit(1); }
  const worker = createHeartbeatWorker({
    writerUrl: env.CONCORD_HEARTBEAT_WRITER_URL,
    readUrl: env.CONCORD_HEARTBEAT_READ_URL || env.CONCORD_HEARTBEAT_WRITER_URL,
    token: env.CONCORD_HEARTBEAT_WORKER_TOKEN,
    owner: env.CONCORD_HEARTBEAT_WORKER_NAME || undefined,
    think: Object.fromEntries(THINKERS.map((k) => [k, env[`CONCORD_HEARTBEAT_WORKER_${k.toUpperCase()}`] === "1"])),
    thinkEveryMs: Math.max(1, Number(env.CONCORD_HEARTBEAT_WORKER_THINK_MINUTES) || 60) * 60_000,
    log: (event, detail = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event: `heartbeat_worker_${event}`, ...detail })),
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => worker.stop());
  worker.run().then(() => process.exit(0));
}
