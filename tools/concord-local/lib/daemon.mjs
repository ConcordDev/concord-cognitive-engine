// Outbound-only daemon: heartbeat + long-poll. No listening ports, ever.
//
// - Pause/kill is a local file flag, checked before every poll and before
//   executing a call, and again after any approval wait (in tools.mjs).
// - File watch: fs.watch per grant root, debounced; events ride the next
//   heartbeat body (and poll query / result body) as `watchEvents`.
//   Paths + kind only, never content; never-listed paths never reported.
// - Revoke: any 401 stops the loop and wipes the device token.
// - Every executed/refused call gets a device-signed receipt attached to
//   the result posted back.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isPaused, loadDevice, saveDevice, VERSION } from './config.mjs';
import { deviceApi, handleRevoked, HttpError } from './client.mjs';
import { isNeverPath, heartbeatGrant, listGrants } from './grants.mjs';
import { ensureDeviceKey } from './keys.mjs';
import { createReceipt } from './receipts.mjs';
import { executePrinterTool, heartbeatPrinter, listPrinters, PRINT_APPROVAL_TIMEOUT_MS, PRINTER_TOOLS } from './printers.mjs';
import { executeTool } from './tools.mjs';

// The phone queue's deadline starts with the call; slicing comes before the question.
const SLICE_ALLOWANCE_MS = 10 * 60_000;

export function createDaemon({
  configDir,
  fetchImpl = fetch,
  keyOpts,
  pollWaitMs = 20_000,
  heartbeatIntervalMs = 30_000,
  approvalTimeoutMs,
  printerFetch = fetch,
  watch = true,
  logger = () => {},
} = {}) {
  let stopped = false;
  let revoked = false;
  let watchers = new Map(); // root -> FSWatcher
  let watchQueue = [];
  let watchTimer = null;
  const pendingWatch = new Map(); // workspaceId:path -> event

  const drainWatchEvents = () => {
    const events = watchQueue;
    watchQueue = [];
    return events;
  };

  function queueWatchEvent(grant, filename, eventType) {
    if (!filename) return;
    const rel = String(filename).split(path.sep).join('/');
    if (isNeverPath(rel)) return;
    // Traversal-shaped watch names are spoofing, not events.
    if (rel.startsWith('/') || rel.split('/').includes('..')) return;
    // Kind is derived from disk truth, not the raw fs.watch verb:
    // exists -> changed (or created), gone -> deleted. Hash rides
    // along for files up to the text cap so lenses can tell a real
    // content change from a touch; content itself never rides.
    let kind = 'changed';
    let hash = null;
    try {
      const abs = path.join(grant.root, rel);
      // Symlink containment: a link inside the grant pointing out
      // must not leak even the outside file's hash.
      const lst = fs.lstatSync(abs);
      const realRoot = fs.realpathSync(grant.root);
      const realAbs = fs.realpathSync(abs);
      const contained = realAbs === realRoot || realAbs.startsWith(realRoot + path.sep);
      const st = fs.statSync(abs);
      if (contained && !lst.isSymbolicLink() && st.isFile() && st.size <= 1024 * 1024) {
        hash = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
      }
      kind = eventType === 'rename' ? 'created-or-moved' : 'changed';
    } catch {
      kind = 'deleted';
    }
    pendingWatch.set(`${grant.id}:${rel}`, {
      workspaceId: grant.id, path: rel, kind, hash, at: new Date().toISOString(),
    });
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      watchQueue.push(...pendingWatch.values());
      pendingWatch.clear();
      if (watchQueue.length > 200) watchQueue = watchQueue.slice(-200);
    }, 300);
    watchTimer.unref?.();
  }

  function refreshWatchers(grants) {
    if (!watch) return;
    const wanted = new Map(grants.map((g) => [g.root, g]));
    for (const [root, watcher] of watchers) {
      if (!wanted.has(root)) { try { watcher.close(); } catch { /* closed */ } watchers.delete(root); }
    }
    for (const [root, grant] of wanted) {
      if (watchers.has(root)) continue;
      try {
        const watcher = fs.watch(root, { recursive: true }, (eventType, filename) => queueWatchEvent(grant, filename, eventType));
        watcher.on('error', () => {});
        watchers.set(root, watcher);
      } catch (err) {
        logger(`watch failed for ${grant.name}: ${err.message}`);
      }
    }
  }

  function closeWatchers() {
    for (const watcher of watchers.values()) { try { watcher.close(); } catch { /* closed */ } }
    watchers = new Map();
    if (watchTimer) clearTimeout(watchTimer);
  }

  async function heartbeat() {
    const grants = listGrants(configDir);
    refreshWatchers(grants);
    const api = deviceApi({ configDir, fetchImpl, keyOpts });
    const payload = {
      grants: grants.map((g) => heartbeatGrant(g, loadDevice(configDir)?.policy)),
      printers: listPrinters(configDir).map(heartbeatPrinter),
      paused: isPaused(configDir),
      version: VERSION,
      watchEvents: drainWatchEvents(),
    };
    try {
      const hb = await api.heartbeat(payload);
      // Refresh pinned approver keys + institution policy from heartbeat.
      // Pins are learned here/pairing only — never fetched at approval time.
      if (hb && typeof hb === 'object') {
        const device = loadDevice(configDir);
        if (device) {
          const patch = {};
          if (typeof hb.approvalPublicKeyB64 === 'string') patch.approvalPublicKeyB64 = hb.approvalPublicKeyB64;
          if (hb.serverPublicKeys && typeof hb.serverPublicKeys === 'object') patch.serverPublicKeys = hb.serverPublicKeys;
          if (hb.policy && typeof hb.policy === 'object') patch.policy = hb.policy;
          if (Object.keys(patch).length) saveDevice(configDir, { ...device, ...patch });
        }
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) return onRevoked();
      throw err;
    }
    return { ok: true, paused: payload.paused, grants: payload.grants };
  }

  function onRevoked() {
    revoked = true;
    stopped = true;
    handleRevoked(configDir, keyOpts);
    closeWatchers();
    logger('device revoked by server (401); token wiped, daemon stopping');
    return { ok: false, revoked: true };
  }

  /**
   * Phone approval queue handler for requestApproval: post the pending
   * approval to the server, long-poll for the phone/web decision, return
   * { token, serverApprovalId } | { rejected } | { policyForbidden } |
   * { unavailable }. Local CLI approval races this in approvals.mjs.
   */
  function remoteApprovalQueue(api, deadlineMs) {
    const queue = async (record) => {
      const detail = { ...record.detail };
      if (typeof detail.diff === 'string' && detail.diff.length > 32_768) {
        detail.diff = `${detail.diff.slice(0, 32_768)}\n… diff truncated for phone card`;
      }
      let created;
      try {
        created = await api.createApproval({
          kind: record.kind,
          workspaceId: record.workspaceId,
          workspaceName: record.workspaceName,
          summary: record.summary,
          detail,
          argsHash: record.argsHash,
          ttlMs: Math.max(1000, Date.parse(record.expiresAt) - Date.now()),
        });
      } catch (err) {
        // Only an institution-policy refusal decides against the
        // action; other 403s (unknown workspace, hardlink local-ack)
        // mean the phone queue is unavailable and local approval
        // must still be able to decide.
        if (err instanceof HttpError && err.status === 403 && (err.body?.code === 'policy_forbidden' || err.body?.error === 'policy_forbidden')) {
          return { policyForbidden: true };
        }
        return { unavailable: `approval queue: ${err.message}` };
      }
      const serverApprovalId = created?.id ?? created?.approvalId ?? created?.approval?.id;
      if (!serverApprovalId) return { unavailable: 'approval queue: no approval id returned' };
      queue.serverApprovalId = serverApprovalId;
      while (Date.now() < deadlineMs) {
        const wait = Math.min(20_000, Math.max(250, deadlineMs - Date.now()));
        let polled;
        try {
          polled = await api.pollApproval(serverApprovalId, wait);
        } catch (err) {
          return { unavailable: `approval poll: ${err.message}` };
        }
        const status = polled?.status ?? polled?.approval?.status;
        if (status === 'approved') {
          if (polled.token) return { token: polled.token, serverApprovalId };
          return { unavailable: polled.tokenNote ?? 'approved_without_token' };
        }
        if (status === 'rejected') return { rejected: true, serverApprovalId };
        if (status === 'expired' || status === 'consumed') {
          return { unavailable: `approval_${status}` };
        }
      }
      return { unavailable: 'approval_queue_timeout' };
    };
    queue.consume = (serverApprovalId) => {
      if (serverApprovalId) api.consumeApproval(serverApprovalId).catch(() => {});
    };
    return queue;
  }

  /**
   * One poll cycle: fetch at most one call, execute it, post the result.
   * With `background`, a printer call is left running and the cycle returns:
   * slicing and waiting for a yes take minutes, and a person has to be able to
   * stop the printer, and see this device online, in the meantime.
   */
  async function pollOnce({ background = false } = {}) {
    if (revoked) return { ok: false, revoked: true };
    if (isPaused(configDir)) return { ok: true, paused: true, call: null };
    const api = deviceApi({ configDir, fetchImpl, keyOpts });
    let polled;
    try {
      polled = await api.poll(pollWaitMs, drainWatchEvents());
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) return onRevoked();
      throw err;
    }
    const call = polled?.call ?? null;
    if (!call) return { ok: true, call: null };
    if (background && PRINTER_TOOLS.has(call.tool)) {
      runCall(api, call).catch((err) => logger(`daemon error: ${err.message}`));
      return { ok: true, call, background: true };
    }
    return runCall(api, call);
  }

  async function runCall(api, call) {
    const key = ensureDeviceKey(configDir, keyOpts);
    let result;
    let grant = null;
    if (isPaused(configDir)) {
      result = { ok: false, errorCode: 'paused', message: 'Concord Local is paused on this device' };
    } else if (call.expiresAt && Date.parse(call.expiresAt) <= Date.now()) {
      result = { ok: false, errorCode: 'call_expired', message: 'call expired before execution' };
    } else if (PRINTER_TOOLS.has(call.tool)) {
      ({ result } = await executePrinterTool({
        configDir, tool: call.tool, input: call.input ?? {}, approvalTimeoutMs, keyOpts,
        fetchImpl: printerFetch, policy: loadDevice(configDir)?.policy ?? null,
        remoteApprovalQueue: remoteApprovalQueue(api, Date.now() + (approvalTimeoutMs ?? PRINT_APPROVAL_TIMEOUT_MS) + SLICE_ALLOWANCE_MS),
      }));
    } else {
      // Approval-shaped fields in input are stripped inside executeTool.
      // The one approval-bearing thing the server may attach is a phone
      // approval token in call.context; the daemon verifies it on-device
      // (pinned approver key, exact args, single-use, expiring) and it can
      // only satisfy the gate — never widen grants/never-list/allowlist.
      ({ result, grant } = await executeTool({
        configDir,
        grants: listGrants(configDir),
        tool: call.tool,
        input: call.input ?? {},
        approvalTimeoutMs,
        remoteApprovalToken: typeof call.context?.approvalToken === 'string'
          ? call.context.approvalToken : null,
        remoteApprovalQueue: remoteApprovalQueue(api,
          Date.now() + (approvalTimeoutMs ?? 120_000)),
        // Institution caps pinned at pairing/heartbeat, enforced
        // on-device even if this call was queued before they tightened.
        policy: loadDevice(configDir)?.policy ?? null,
        // Device signer for local.challenge's signed statement; the
        // key handle never enters tool input.
        signer: key.sign,
        publicKeyB64: key.publicKeyB64,
        deviceId: api.device.deviceId,
        callId: call.id,
      }));
    }
    // local.challenge already carries its signed receipt (rootHash +
    // nonce bound in the signed body); keep it rather than re-issuing.
    const receipt = result.receipt ?? createReceipt({
      deviceId: api.device.deviceId,
      callId: call.id,
      tool: call.tool,
      input: call.input ?? {},
      workspaceId: result.workspaceId ?? grant?.id ?? null,
      result,
      signer: key.sign,
      publicKeyB64: key.publicKeyB64,
    });
    const finalResult = { ...result, receipt };
    try {
      await api.result(call.id, finalResult, drainWatchEvents());
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) return onRevoked();
      throw err;
    }
    return { ok: true, call, result: finalResult };
  }

  /** Long-running loop with backoff. Resolves when stopped/revoked. */
  async function start() {
    stopped = false;
    let backoffMs = 1000;
    let lastHeartbeat = 0;
    logger(`concord-local daemon ${VERSION} starting (outbound-only)`);
    while (!stopped) {
      try {
        if (Date.now() - lastHeartbeat >= heartbeatIntervalMs) {
          const hb = await heartbeat();
          lastHeartbeat = Date.now();
          if (hb.revoked) break;
        }
        if (isPaused(configDir)) {
          await sleep(500);
          continue;
        }
        const pollStarted = Date.now();
        await pollOnce({ background: true });
        backoffMs = 1000;
        // A real server holds the long-poll; never spin if it answers fast.
        const elapsed = Date.now() - pollStarted;
        if (elapsed < 250) await sleep(250 - elapsed);
      } catch (err) {
        if (revoked) break;
        logger(`daemon error: ${err.message}; retrying in ${backoffMs}ms`);
        await sleep(backoffMs);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
    closeWatchers();
    return { revoked };
  }

  function stop() {
    stopped = true;
    closeWatchers();
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    heartbeat,
    pollOnce,
    start,
    stop,
    drainWatchEvents,
    get revoked() { return revoked; },
    get stopped() { return stopped; },
  };
}
