// Pinned protocol client (server lane builds to the same contract):
//   POST {server}/api/local/pair/claim {code,deviceName,platform,publicKeyB64}
//        -> {deviceId,deviceToken,userId}
//   Daemon auth: Authorization: Bearer <deviceToken> + x-device-id header.
//   POST /api/local/device/heartbeat {grants:[{id,name,mode,exec}],paused,version}
//   GET  /api/local/device/poll?wait=20000 -> {call:null|{id,tool,input,context,expiresAt}}
//   POST /api/local/device/result {callId,result}
import os from 'node:os';
import { loadDevice, saveDevice, VERSION } from './config.mjs';
import { ensureDeviceKey, getDeviceToken, updateDeviceSecret, wipeDeviceToken } from './keys.mjs';
import { ToolError } from './grants.mjs';

export { VERSION };

export class HttpError extends Error {
  constructor(status, message, body = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function normalizeServer(server) {
  if (!server || typeof server !== 'string') throw new ToolError('bad_server', 'server URL required');
  let url;
  try { url = new URL(server); } catch { throw new ToolError('bad_server', `bad server URL: ${server}`); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new ToolError('bad_server', 'server must be http(s)');
  return server.replace(/\/+$/, '');
}

async function request(fetchImpl, url, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  if (!res.ok) {
    throw new HttpError(res.status, parsed?.error ?? parsed?.message ?? `HTTP ${res.status}`, parsed);
  }
  return parsed;
}

/** Claim a pairing code. Generates the device key first if needed. */
export async function pairDevice({ configDir, server, code, deviceName, platform = process.platform, fetchImpl = fetch, keyOpts }) {
  const base = normalizeServer(server);
  if (!code) throw new ToolError('bad_pairing', 'pairing code required');
  const key = ensureDeviceKey(configDir, keyOpts);
  const name = deviceName ?? os.hostname();
  const claimed = await request(fetchImpl, `${base}/api/local/pair/claim`, {
    method: 'POST',
    body: { code, deviceName: name, platform, publicKeyB64: key.publicKeyB64 },
  });
  if (!claimed?.deviceId || !claimed?.deviceToken) {
    throw new ToolError('bad_pairing', 'pairing response missing deviceId/deviceToken');
  }
  const storageKind = updateDeviceSecret(configDir, { deviceToken: claimed.deviceToken }, keyOpts);
  const device = saveDevice(configDir, {
    ...(loadDevice(configDir) ?? {}),
    server: base,
    deviceId: claimed.deviceId,
    userId: claimed.userId ?? null,
    deviceName: name,
    platform,
    publicKeyB64: key.publicKeyB64,
    storageKind,
    // Approver key for phone approval tokens, pinned locally at pairing when
    // the server provides one; absent = remote approval refused (fail closed).
    ...(typeof claimed.approvalPublicKeyB64 === 'string'
      ? { approvalPublicKeyB64: claimed.approvalPublicKeyB64 } : {}),
    ...(claimed.serverPublicKeys && typeof claimed.serverPublicKeys === 'object'
      ? { serverPublicKeys: claimed.serverPublicKeys } : {}),
    ...(claimed.policy && typeof claimed.policy === 'object' ? { policy: claimed.policy } : {}),
    pairedAt: new Date().toISOString(),
    revokedAt: null,
  });
  return device;
}

/** Authenticated device API. Throws HttpError(401) on revoke. */
export function deviceApi({ configDir, fetchImpl = fetch, keyOpts }) {
  const device = loadDevice(configDir);
  if (!device?.server || !device?.deviceId) {
    throw new ToolError('not_paired', 'not paired; run: concord-local pair <code> --server <url>');
  }
  const token = getDeviceToken(configDir, keyOpts);
  if (!token) {
    throw new ToolError('not_paired', 'device token missing (revoked or wiped); pair again');
  }
  const headers = { authorization: `Bearer ${token}`, 'x-device-id': device.deviceId };
  return {
    device,
    heartbeat: (payload) => request(fetchImpl, `${device.server}/api/local/device/heartbeat`, { method: 'POST', headers, body: payload }),
    poll: (waitMs, watchEvents) => {
      const params = new URLSearchParams({ wait: String(waitMs) });
      if (watchEvents?.length) params.set('watchEvents', JSON.stringify(watchEvents));
      return request(fetchImpl, `${device.server}/api/local/device/poll?${params}`, { headers });
    },
    result: (callId, result, watchEvents) => request(fetchImpl, `${device.server}/api/local/device/result`, {
      method: 'POST', headers,
      body: { callId, result, ...(watchEvents?.length ? { watchEvents } : {}) },
    }),
    // Phone approval queue (server PHONE-APPROVALS-AND-POLICY.md contract).
    createApproval: (body) => request(fetchImpl, `${device.server}/api/local/device/approvals`, {
      method: 'POST', headers, body,
    }),
    pollApproval: (id, waitMs) => request(fetchImpl,
      `${device.server}/api/local/device/approvals/${encodeURIComponent(id)}?wait=${waitMs}`,
      { headers }),
    consumeApproval: (id) => request(fetchImpl,
      `${device.server}/api/local/device/approvals/${encodeURIComponent(id)}/consume`,
      { method: 'POST', headers, body: {} }),
  };
}

/** 401 from the server = revoked: stop and wipe the token locally. */
export function handleRevoked(configDir, keyOpts) {
  wipeDeviceToken(configDir, keyOpts);
  const device = loadDevice(configDir);
  if (device) saveDevice(configDir, { ...device, revokedAt: new Date().toISOString() });
}
