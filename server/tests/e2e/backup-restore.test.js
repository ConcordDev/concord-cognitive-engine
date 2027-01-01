/**
 * E2E: a downloaded backup really goes back in through the running server,
 * and restoring can only add private records to the person's own account.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { armOrphanGuard } from '../lib/e2e-orphan-guard.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_JS = join(__dirname, '../../server.js');
const SERVER_CWD = join(__dirname, '../..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function spawnServer(port, dataDir, extraEnv, timeoutMs) {
  timeoutMs = timeoutMs || 90000;
  extraEnv = extraEnv || {};
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, {
      PORT: String(port),
      NODE_ENV: 'e2e-test',
      CONCORD_NO_LISTEN: 'false',
      // See animation-share-routes.test.js for why this is disabled for e2e
      // spawns: the front-door lag shedder trips under full-suite parallelism
      // and these tests exist to test real behaviour, not admission control.
      CONCORD_LOAD_SHED_ENABLED: '0',
      DATA_DIR: dataDir,
      LOG_LEVEL: 'info',
      LOG_FORMAT: 'json',
      OPENAI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
    }, extraEnv);

    delete env.DB_PATH;
    delete env.STATE_PATH;

    const child = spawn(process.execPath, [SERVER_JS], {
      env: env,
      cwd: SERVER_CWD,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    armOrphanGuard(child, dataDir);

    let resolved = false;
    const timer = setTimeout(function () {
      if (!resolved) {
        child.kill('SIGKILL');
        reject(new Error('Server on port ' + port + ' did not become ready within ' + timeoutMs + 'ms'));
      }
    }, timeoutMs);

    function checkLine(line) {
      if (
        line.indexOf('server_listening') !== -1 ||
        line.indexOf('http://localhost:' + port) !== -1 ||
        line.indexOf('"url":"http://localhost:' + port + '"') !== -1 ||
        line.indexOf('Listening on port ' + port) !== -1 ||
        line.indexOf('listening on') !== -1
      ) {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve(child);
        }
      }
    }

    let stdoutBuf = '';
    child.stdout.on('data', function (chunk) {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop();
      lines.forEach(checkLine);
    });

    let stderrBuf = '';
    child.stderr.on('data', function (chunk) {
      stderrBuf += chunk.toString();
      const lines = stderrBuf.split('\n');
      stderrBuf = lines.pop();
      lines.forEach(checkLine);
    });

    child.on('exit', function (code, signal) {
      if (!resolved) {
        clearTimeout(timer);
        reject(new Error('Server exited early (code=' + code + ' signal=' + signal + ')'));
      }
    });

    child.on('error', function (err) {
      if (!resolved) {
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

function stopServer(child) {
  if (!child || child.killed) return Promise.resolve();
  return new Promise(function (resolve) {
    child.kill('SIGTERM');
    const t = setTimeout(function () { child.kill('SIGKILL'); resolve(); }, 5000);
    child.on('exit', function () { clearTimeout(t); resolve(); });
  });
}

async function apiFetch(base, path, options) {
  options = options || {};
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 8000);
  try {
    const res = await fetch(base + path, Object.assign({}, options, { signal: controller.signal }));
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function getJSON(base, path, headers) {
  const res = await apiFetch(base, path, { headers: headers || {} });
  let body = null;
  try { body = await res.json(); } catch (_e) { body = null; }
  return { status: res.status, body: body };
}

async function postJSON(base, path, payload, headers) {
  payload = payload || {};
  const res = await apiFetch(base, path, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
    body: JSON.stringify(payload),
  });
  let body = null;
  try { body = await res.json(); } catch (_e) { body = null; }
  return { status: res.status, body: body };
}

async function registerUser(base, label) {
  const uniq = label + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const reg = await postJSON(base, '/api/auth/register', {
    username: uniq,
    email: uniq + '@example.com',
    password: 'CorrectHorseBattery9!',
    dateOfBirth: '1990-01-01',
    _t: Date.now() - 5000,
  });
  if (reg.status !== 201 || !reg.body || !reg.body.token) {
    throw new Error('Setup failed: could not register user ' + label + ': ' + JSON.stringify(reg));
  }
  return { Authorization: 'Bearer ' + reg.body.token };
}

describe('E2E — back up and restore my records', { timeout: 120000 }, function () {
  let base, serverProc, dataDir, ada, bo;

  const download = async (who) => {
    const res = await apiFetch(base, '/api/substrate/export', { headers: who });
    assert.equal(res.status, 200);
    return JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));
  };
  const upload = async (who, bytes, check) => {
    const res = await apiFetch(base, '/api/substrate/import' + (check ? '?check=1' : ''), {
      method: 'POST', headers: { ...who, 'Content-Type': 'application/gzip' }, body: bytes,
    });
    return { status: res.status, body: await res.json() };
  };
  const gz = (value) => gzipSync(Buffer.from(JSON.stringify(value)));

  before(async function () {
    const port = await getFreePort();
    dataDir = mkdtempSync(join(tmpdir(), 'concord-e2e-restore-'));
    base = 'http://127.0.0.1:' + port;
    serverProc = await spawnServer(port, dataDir, { AUTH_MODE: 'hybrid' }, 90000);
    ada = await registerUser(base, 'ada');
    bo = await registerUser(base, 'bo');
    for (const title of ['Sourdough starter ratios for a cold kitchen', 'Tide times and safe landing spots at the north cove']) {
      const made = await postJSON(base, '/api/lens/run', { domain: 'dtu', action: 'create', input: { title, human: { summary: title } } }, ada);
      assert.equal(made.status, 200, JSON.stringify(made.body));
    }
  });
  after(async function () {
    await stopServer(serverProc);
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('puts back only what is missing, after a check that writes nothing', async function () {
    const saved = await download(ada);
    assert.ok(saved.dtus.length >= 2, `backup held ${saved.dtus.length} records`);
    const same = await upload(ada, gz(saved));
    assert.deepEqual([same.body.imported, same.body.skipped], [0, saved.dtus.length]);

    const lost = { ...saved.dtus[0], id: 'dtu_lost_1', title: 'The lost one', domain: 'cooking', content: 'Feed it twice a day.' };
    const file = gz({ ...saved, dtus: [...saved.dtus, lost] });
    const looked = await upload(ada, file, true);
    assert.deepEqual([looked.status, looked.body.imported, looked.body.skipped], [200, 1, saved.dtus.length]);
    assert.equal((await download(ada)).dtus.length, saved.dtus.length, 'a check writes nothing');

    assert.equal((await upload(ada, file)).body.imported, 1);
    const back = (await download(ada)).dtus.find((d) => d.id === 'dtu_lost_1');
    assert.equal(back.title, 'The lost one');
    assert.equal(back.content, 'Feed it twice a day.');
    assert.equal(back.domain, 'cooking');
    assert.equal((await upload(ada, file)).body.imported, 0, 'a second restore adds nothing');
  });

  it('never touches another person\'s records or trusts the file about ownership', async function () {
    const before = await download(ada);
    const theirs = before.dtus[0];
    const r = await upload(bo, gz({ dtus: [
      { ...theirs, title: 'Taken over' },
      { id: 'dtu_spoof_1', title: 'Spoof', ownerId: 'someone-else', visibility: 'public', scope: 'global', tier: 'hyper', price: 5, artifact: { diskPath: '/etc/hostname' } },
    ] }));
    assert.deepEqual([r.body.imported, r.body.skipped], [1, 1]);
    assert.equal((await download(ada)).dtus.find((d) => d.id === theirs.id).title, theirs.title);
    const mine = (await download(bo)).dtus.find((d) => d.id === 'dtu_spoof_1');
    assert.deepEqual([mine.visibility, mine.scope, mine.tier, mine.price, mine.artifact], ['private', 'local', 'regular', undefined, undefined]);
  });

  it('refuses a file that is not a backup, and anyone signed out', async function () {
    const bad = await upload(ada, Buffer.from('not a backup'));
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /gzip/);
    assert.ok([401, 403].includes((await upload({}, gz({ dtus: [] }))).status));
  });
});
