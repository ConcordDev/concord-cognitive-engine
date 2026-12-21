// Shared test fixtures: temp dirs + a mock server implementing the pinned
// protocol exactly as the server lane is building it.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export function tempDir(prefix = 'concord-local-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeWorkspace(files = {}) {
  const root = tempDir('concord-local-ws-');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return fs.realpathSync(root);
}

export const KEY_OPTS = { platform: 'linux', env: { CONCORD_LOCAL_KEY_STORAGE: 'file' } };

export async function startMockServer() {
  const state = {
    pairingCode: '424242',
    device: null, // {deviceId, deviceToken, userId, publicKeyB64, deviceName, platform}
    heartbeats: [],
    polls: [],
    results: [],
    queue: [],
    revoked: false,
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const send = (status, obj) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.method === 'POST' && url.pathname === '/api/local/pair/claim') {
        if (body.code !== state.pairingCode) return send(400, { error: 'bad_code' });
        if (!body.publicKeyB64 || Buffer.from(body.publicKeyB64, 'base64').length !== 32) {
          return send(400, { error: 'bad_public_key' });
        }
        state.device = {
          deviceId: 'dev_test_1', deviceToken: 'tok_test_secret', userId: 'user_1',
          publicKeyB64: body.publicKeyB64, deviceName: body.deviceName, platform: body.platform,
        };
        return send(200, { deviceId: state.device.deviceId, deviceToken: state.device.deviceToken, userId: state.device.userId });
      }
      const authed = state.device
        && req.headers.authorization === `Bearer ${state.device.deviceToken}`
        && req.headers['x-device-id'] === state.device.deviceId;
      if (!authed || state.revoked) return send(401, { error: 'unauthorized' });
      if (req.method === 'POST' && url.pathname === '/api/local/device/heartbeat') {
        state.heartbeats.push(body);
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/api/local/device/poll') {
        state.polls.push({ wait: url.searchParams.get('wait'), watchEvents: url.searchParams.get('watchEvents') });
        const call = state.queue.shift() ?? null;
        return send(200, { call });
      }
      if (req.method === 'POST' && url.pathname === '/api/local/device/result') {
        state.results.push(body);
        return send(200, { ok: true });
      }
      return send(404, { error: 'not_found' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    state,
    url: `http://127.0.0.1:${port}`,
    queueCall(call) {
      state.queue.push({ expiresAt: new Date(Date.now() + 60_000).toISOString(), context: {}, ...call });
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

export async function waitFor(fn, { timeoutMs = 5000, pollMs = 50 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
