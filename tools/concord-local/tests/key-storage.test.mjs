// OS credential-store adapters via fake CLI runners: Windows DPAPI
// (PowerShell) and Linux libsecret (secret-tool), plus labelled fallback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  deleteDeviceKey, ensureDeviceKey, getDeviceToken, updateDeviceSecret,
} from '../lib/keys.mjs';
import { makeWorkspace, tempDir } from './helpers.mjs';

function fakeLibsecret({ storeFails = false } = {}) {
  const store = new Map();
  const calls = [];
  const runner = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, input: opts.input ?? null });
    assert.equal(cmd, 'secret-tool');
    if (args[0] === '--help') return '';
    if (args[0] === 'store') {
      if (storeFails) { const e = new Error('no secret service'); e.code = 1; throw e; }
      store.set('secret', opts.input);
      return '';
    }
    if (args[0] === 'lookup') {
      if (!store.has('secret')) { const e = new Error('not found'); e.code = 1; throw e; }
      return store.get('secret');
    }
    if (args[0] === 'clear') { store.delete('secret'); return ''; }
    throw new Error(`unexpected secret-tool call ${args.join(' ')}`);
  };
  return { runner, store, calls };
}

test('libsecret: store/lookup/clear via secret-tool, secret on stdin never argv', () => {
  const configDir = tempDir();
  const fake = fakeLibsecret();
  const opts = { platform: 'linux', env: {}, runner: fake.runner };
  const key = ensureDeviceKey(configDir, opts);
  assert.equal(key.storageKind, 'linux-libsecret');
  assert.ok(!fs.existsSync(path.join(configDir, 'device-key.enc.json')), 'no encrypted file when libsecret works');
  updateDeviceSecret(configDir, { deviceToken: 'tok_linux' }, opts);
  assert.equal(getDeviceToken(configDir, opts), 'tok_linux');
  assert.equal(ensureDeviceKey(configDir, opts).publicKeyB64, key.publicKeyB64, 'same key on reload');
  for (const call of fake.calls) {
    assert.ok(!call.args.join(' ').includes('privateKeyPkcs8B64'), 'secret never in argv');
    assert.ok(!call.args.join(' ').includes('tok_linux'), 'token never in argv');
  }
  deleteDeviceKey(configDir, opts);
  assert.equal(fake.store.size, 0, 'clear removes the libsecret entry');
});

test('libsecret: secret-tool absent -> labelled encrypted-file fallback', () => {
  const configDir = tempDir();
  const runner = () => { const e = new Error('spawn secret-tool ENOENT'); e.code = 'ENOENT'; throw e; };
  const opts = { platform: 'linux', env: {}, runner };
  const key = ensureDeviceKey(configDir, opts);
  assert.match(key.storageKind, /^encrypted-file-/);
  assert.equal(ensureDeviceKey(configDir, opts).publicKeyB64, key.publicKeyB64);
});

test('libsecret: present but store fails (no session) -> labelled fallback, key kept', () => {
  const configDir = tempDir();
  const fake = fakeLibsecret({ storeFails: true });
  const opts = { platform: 'linux', env: {}, runner: fake.runner };
  const key = ensureDeviceKey(configDir, opts);
  assert.match(key.storageKind, /^encrypted-file-/, 'fallback is labelled, not dressed as libsecret');
  updateDeviceSecret(configDir, { deviceToken: 'tok_fb' }, opts);
  assert.equal(getDeviceToken(configDir, opts), 'tok_fb');
  assert.equal(ensureDeviceKey(configDir, opts).publicKeyB64, key.publicKeyB64);
});

// Fake PowerShell: decodes -EncodedCommand, simulates DPAPI protect/unprotect
// with a clearly-fake reversible blob in the file the script names.
function fakePowerShell() {
  const calls = [];
  const scripts = [];
  const runner = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, input: opts.input ?? null });
    assert.equal(cmd, 'powershell.exe');
    const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
    scripts.push(script);
    if (script.includes("'ok'")) return 'ok';
    const blobPath = /-LiteralPath '([^']+)'/.exec(script)[1].replace(/''/g, "'");
    if (script.includes('ConvertFrom-SecureString')) {
      fs.writeFileSync(blobPath, `FAKE-DPAPI:${Buffer.from(opts.input, 'utf8').toString('base64')}`);
      return '';
    }
    if (script.includes('ConvertTo-SecureString')) {
      const blob = fs.readFileSync(blobPath, 'utf8');
      return Buffer.from(blob.replace('FAKE-DPAPI:', ''), 'base64').toString('utf8');
    }
    throw new Error(`unexpected powershell script: ${script}`);
  };
  return { runner, calls, scripts };
}

test('dpapi: protect/unprotect via PowerShell, blob file only, secret never in argv/script', () => {
  const configDir = tempDir();
  const fake = fakePowerShell();
  const opts = { platform: 'win32', env: {}, runner: fake.runner };
  const key = ensureDeviceKey(configDir, opts);
  assert.equal(key.storageKind, 'windows-dpapi');
  assert.ok(fs.existsSync(path.join(configDir, 'device-key.dpapi.txt')), 'DPAPI blob file written');
  assert.ok(!fs.existsSync(path.join(configDir, 'device-key.enc.json')), 'no encrypted file when DPAPI works');
  const blob = fs.readFileSync(path.join(configDir, 'device-key.dpapi.txt'), 'utf8');
  assert.ok(!blob.includes('privateKeyPkcs8B64'), 'blob is ciphertext-shaped, not plaintext JSON');
  updateDeviceSecret(configDir, { deviceToken: 'tok_win' }, opts);
  assert.equal(getDeviceToken(configDir, opts), 'tok_win');
  assert.equal(ensureDeviceKey(configDir, opts).publicKeyB64, key.publicKeyB64, 'same key on reload');
  for (const call of fake.calls) {
    assert.ok(!call.args.join(' ').includes('privateKeyPkcs8B64'), 'secret never in argv');
    assert.ok(!call.args.join(' ').includes('tok_win'), 'token never in argv');
  }
  for (const script of fake.scripts) {
    assert.ok(!script.includes('privateKeyPkcs8B64') && !script.includes('tok_win'),
      'secret travels on stdin, not in the script');
  }
  deleteDeviceKey(configDir, opts);
  assert.ok(!fs.existsSync(path.join(configDir, 'device-key.dpapi.txt')), 'delete removes blob');
});

test('dpapi: PowerShell absent -> labelled encrypted-file fallback', () => {
  const configDir = tempDir();
  const runner = () => { const e = new Error('spawn powershell.exe ENOENT'); e.code = 'ENOENT'; throw e; };
  const opts = { platform: 'win32', env: {}, runner };
  const key = ensureDeviceKey(configDir, opts);
  assert.match(key.storageKind, /^encrypted-file-/);
  assert.equal(ensureDeviceKey(configDir, opts).publicKeyB64, key.publicKeyB64);
});

test('forced storage env selects adapter; workspace fixture sanity', () => {
  const configDir = tempDir();
  makeWorkspace({ 'a.txt': 'x' }); // fixture exists for parity with other suites
  const fake = fakeLibsecret();
  const key = ensureDeviceKey(configDir, {
    platform: 'linux', env: { CONCORD_LOCAL_KEY_STORAGE: 'libsecret' }, runner: fake.runner,
  });
  assert.equal(key.storageKind, 'linux-libsecret');
});
