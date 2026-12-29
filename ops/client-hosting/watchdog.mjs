#!/usr/bin/env node
// 60s container watchdog: restart crashed/unhealthy client containers,
// alert on repeat crashes, write the status snapshot the server reads.
// DRY-RUN unless --apply is passed (status snapshot is still written:
// it is a read-only observation, and the uptime-check unit relies on
// it). Alert hook: POSTs JSON to $WATCHDOG_ALERT_WEBHOOK when set
// (never in dry-run).
// Usage: node watchdog.mjs --registry clients.json [--apply] [--once]
//        [--status-file state/status.json]
// Status path also from $CLIENT_HOSTING_STATUS_FILE. The snapshot
// holds client ids + health for the server to aggregate; the public
// status surface never serves identities (see client-status domain).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validateClientsRegistry } from "./client-registry.mjs";
const execFileP = promisify(execFile);

export const EXEC_TIMEOUT_MS = 10_000;
export const PROBE_TIMEOUT_MS = 3_000;
export const ALERT_SUPPRESS_MS = 10 * 60 * 1000;

/** Pure decision: given observed health + crash history, what to do. */
export function decideAction({ running, restarts = [], now = Date.now(),
  windowMs = 10 * 60 * 1000, maxRestarts = 3 }) {
  if (running) return { action: "none" };
  const recent = restarts.filter((t) => now - t < windowMs);
  if (recent.length >= maxRestarts) {
    return { action: "alert", reason: "repeat_crash", recentRestarts: recent.length };
  }
  return { action: "restart", recentRestarts: recent.length };
}

/** Snapshot the server aggregates: ids + enabled + health + checkedAt. */
export function buildStatusSnapshot(clients, results, now = Date.now()) {
  const healthById = {};
  for (const r of results) healthById[r.id] = r.health;
  return {
    checkedAt: new Date(now).toISOString(),
    clients: clients.map((c) => ({ id: c.id, enabled: c.enabled !== false })),
    healthById,
  };
}

/** Atomic write (tmp + rename) so the server never reads a torn file. */
export function writeStatusSnapshot(statusPath, snapshot) {
  mkdirSync(dirname(statusPath), { recursive: true });
  const tmp = `${statusPath}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
  renameSync(tmp, statusPath);
}

export const CHECK_CONCURRENCY = 8;

export async function checkOnce({ clients, apply = false, now = null,
  clock = null, concurrency = CHECK_CONCURRENCY,
  history = new Map(), alerts = new Map(), run = execFileP, fetchFn = fetch,
  webhook = process.env.WATCHDOG_ALERT_WEBHOOK, log = console.log,
  statusPath = null, execTimeoutMs = EXEC_TIMEOUT_MS,
  probeTimeoutMs = PROBE_TIMEOUT_MS }) {
  // `now` pins the tick start (tests); otherwise the live clock drives
  // both decisions and the completion stamp. A pinned now freezes the
  // clock unless the caller also injects one.
  const tickClock = clock || (now == null ? Date.now : () => now);
  const tickStart = now == null ? tickClock() : now;
  const at = () => Math.max(tickStart, tickClock());
  const enabled = clients.filter((c) => c.enabled);
  const results = new Array(enabled.length);
  // Bounded concurrency: a sequential tick over many clients, each with
  // a 10s exec timeout, would overrun the 60s cadence and publish an
  // already-ageing snapshot; unbounded would stampede the docker daemon.
  const width = Number.isInteger(concurrency) && concurrency > 0
    ? Math.min(concurrency, 64) : CHECK_CONCURRENCY;
  let next = 0;
  const worker = async () => {
    while (next < enabled.length) {
      const i = next++;
      const client = enabled[i];
      // Per-client isolation: one client's docker/webhook failure is
      // recorded on its result and never stops the rest of the tick.
      try {
        results[i] = await checkClient(client);
      } catch (e) {
        results[i] = { id: client.id, running: false, health: "unknown",
          action: "error", error: String(e?.message || e), dryRun: !apply };
        log(`[watchdog] ${client.id} check failed: ${e?.message || e}`);
      }
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(width, enabled.length) }, worker));
  if (statusPath) {
    try {
      // Stamp at COMPLETION: checkedAt is when this health picture was
      // finished, not when the tick started.
      writeStatusSnapshot(statusPath, buildStatusSnapshot(clients, results, at()));
    } catch (e) {
      log(`[watchdog] status snapshot write failed: ${e?.message || e}`);
    }
  }
  return results;

  async function sendAlert(client, result, recentRestarts, reason) {
    if (!webhook || at() - (alerts.get(client.id) || 0) <= ALERT_SUPPRESS_MS) return;
    try {
      const res = await fetchFn(webhook, { method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(probeTimeoutMs),
        body: JSON.stringify({ type: "repeat_crash", clientId: client.id,
          reason, recentRestarts }) });
      if (res && res.ok === false) throw new Error(`webhook HTTP ${res.status}`);
      // Suppression starts only once the alert actually delivered.
      alerts.set(client.id, at());
      result.alerted = true;
      log(`[watchdog] ALERT repeat crash ${client.id}`);
    } catch (e) {
      result.error = result.error
        ? `${result.error}; alert_failed: ${e?.message || e}`
        : `alert_failed: ${e?.message || e}`;
      log(`[watchdog] alert ${client.id} failed: ${e?.message || e}`);
    }
  }

  async function checkClient(client) {
    let running;
    try {
      const { stdout } = await run("docker",
        ["inspect", "-f", "{{.State.Running}}", client.container],
        { timeout: execTimeoutMs });
      running = String(stdout).trim() === "true";
    } catch (e) {
      // Inspect failing (daemon down, container gone, timeout) is NOT
      // evidence the client crashed: health unknown, no restart, no
      // alert, no crash-history entry.
      log(`[watchdog] ${client.id} inspect failed: ${e?.message || e}`);
      return { id: client.id, running: false, health: "unknown",
        action: "error", error: "inspect_failed", dryRun: !apply };
    }
    let health = running ? "up" : "down";
    if (running && client.port) {
      health = await probe(client) ? "up" : "down";
    }
    const decision = decideAction({ running: health === "up",
      restarts: history.get(client.id) || [], now: at() });
    const result = { id: client.id, running, health, ...decision, dryRun: !apply };
    if (!apply || decision.action === "none") {
      log(`[watchdog] ${client.id} running=${running} health=${health} action=${decision.action}${apply ? "" : " (dry-run)"}`);
      return result;
    }
    if (decision.action === "restart") {
      try {
        await run("docker", ["restart", client.container], { timeout: execTimeoutMs });
        history.set(client.id, [...(history.get(client.id) || []), at()]);
        log(`[watchdog] restarted ${client.id}`);
      } catch (e) {
        // A failed restart is crash evidence, not a free retry: it
        // enters the same history as a successful restart, so repeat
        // failures reach the alert threshold instead of retrying every
        // tick forever. Crossing the threshold alerts this same tick.
        const entries = [...(history.get(client.id) || []), at()];
        history.set(client.id, entries);
        result.error = `restart_failed: ${e?.message || e}`;
        log(`[watchdog] restart ${client.id} failed: ${e?.message || e}`);
        const recent = entries.filter((t) => at() - t < 10 * 60 * 1000).length;
        result.recentRestarts = recent;
        if (recent >= 3) await sendAlert(client, result, recent, "restart_failed");
      }
    } else if (decision.action === "alert") {
      await sendAlert(client, result, decision.recentRestarts, decision.reason);
    }
    return result;
  }

  async function probe(client) {
    try {
      const res = await fetchFn(
        `http://127.0.0.1:${client.port}${client.healthPath || "/health"}`,
        { signal: AbortSignal.timeout(probeTimeoutMs) });
      return Boolean(res?.ok);
    } catch {
      return false; // running container, dead app: down (restartable)
    }
  }
}

export function parseWatchdogArgs(args, env = process.env) {
  const value = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  return {
    registryPath: value("--registry") || "clients.json",
    apply: args.includes("--apply"),
    once: args.includes("--once"),
    statusPath: value("--status-file") || env.CLIENT_HOSTING_STATUS_FILE || null,
  };
}

async function main() {
  const { registryPath, apply, once, statusPath } =
    parseWatchdogArgs(process.argv.slice(2));
  const load = () => {
    const parsed = validateClientsRegistry(
      JSON.parse(readFileSync(registryPath, "utf8")));
    if (!parsed.ok) throw new Error(`invalid registry: ${parsed.errors.join(", ")}`);
    return parsed.clients;
  };
  let clients;
  try { clients = load(); }
  catch (e) { console.error("[watchdog]", e.message); process.exit(2); }
  // History AND alert suppression live across ticks; a fresh map per
  // tick would re-alert every minute.
  const history = new Map();
  const alerts = new Map();
  let inFlight = false;
  const tick = async () => {
    if (inFlight) return; // a hung tick must not stack up behind itself
    inFlight = true;
    try {
      try { clients = load(); } // registry edits land without a restart
      catch (e) { console.error("[watchdog] registry reload failed, keeping last good:", e.message); }
      await checkOnce({ clients, apply, history, alerts, statusPath });
    } catch (e) {
      console.error("[watchdog] tick failed:", e.message);
    } finally { inFlight = false; }
  };
  await tick();
  if (!once) setInterval(tick, 60_000);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
