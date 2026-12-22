import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ensureDeviceKey, getDeviceToken, updateDeviceSecret, wipeDeviceToken } from '../lib/keys.mjs';
import { addGrant, isNeverPath, listGrants, removeGrant, resolveGrant, resolveInGrant } from '../lib/grants.mjs';
import { executeTool, fileRead, fileWritePropose } from '../lib/tools.mjs';
import { KEY_OPTS, makeWorkspace, tempDir } from './helpers.mjs';

test('device key: generated once, encrypted-file storage labelled, token patch + wipe', () => {
  const configDir = tempDir();
  const key1 = ensureDeviceKey(configDir, KEY_OPTS);
  assert.equal(Buffer.from(key1.publicKeyB64, 'base64').length, 32);
  assert.match(key1.storageKind, /^encrypted-file-/);
  const key2 = ensureDeviceKey(configDir, KEY_OPTS);
  assert.equal(key2.publicKeyB64, key1.publicKeyB64, 'same key on reload');
  // secret material is not sitting in plaintext config
  const enc = fs.readFileSync(path.join(configDir, 'device-key.enc.json'), 'utf8');
  assert.ok(!enc.includes('privateKeyPkcs8B64'));
  assert.equal(fs.statSync(path.join(configDir, 'device-key.pass')).mode & 0o777, 0o600);

  updateDeviceSecret(configDir, { deviceToken: 'tok_abc' }, KEY_OPTS);
  assert.equal(getDeviceToken(configDir, KEY_OPTS), 'tok_abc');
  wipeDeviceToken(configDir, KEY_OPTS);
  assert.equal(getDeviceToken(configDir, KEY_OPTS), null);
  assert.equal(ensureDeviceKey(configDir, KEY_OPTS).publicKeyB64, key1.publicKeyB64, 'key survives token wipe');
});

test('device key: env passphrase storage kind is labelled distinctly', () => {
  const configDir = tempDir();
  const key = ensureDeviceKey(configDir, { platform: 'linux', env: { CONCORD_LOCAL_KEY_STORAGE: 'file', CONCORD_LOCAL_PASSPHRASE: 'correct horse' } });
  assert.equal(key.storageKind, 'encrypted-file-env-passphrase');
  assert.ok(!fs.existsSync(path.join(configDir, 'device-key.pass')), 'no keyfile when passphrase supplied');
});

test('device key: macOS keychain path via security CLI (fake runner), secret never in argv', () => {
  const configDir = tempDir();
  const store = new Map();
  const calls = [];
  const runner = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, input: opts.input ?? null });
    if (args[0] === 'help' || args[0] === 'list-keychains') return '';
    if (args[0] === '-i') {
      const match = /-w "((?:\\.|[^"\\])*)"/.exec(opts.input);
      store.set('secret', match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
      return '';
    }
    if (args[0] === 'find-generic-password') {
      if (!store.has('secret')) { const e = new Error('not found'); e.code = 44; throw e; }
      return `${store.get('secret')}\n`;
    }
    if (args[0] === 'delete-generic-password') { store.delete('secret'); return ''; }
    throw new Error(`unexpected security call ${args.join(' ')}`);
  };
  const macOpts = { platform: 'darwin', env: {}, runner };
  const key = ensureDeviceKey(configDir, macOpts);
  assert.equal(key.storageKind, 'macos-keychain');
  assert.ok(!fs.existsSync(path.join(configDir, 'device-key.enc.json')), 'no encrypted file when keychain works');
  updateDeviceSecret(configDir, { deviceToken: 'tok_mac' }, macOpts);
  assert.equal(getDeviceToken(configDir, macOpts), 'tok_mac');
  assert.equal(ensureDeviceKey(configDir, macOpts).publicKeyB64, key.publicKeyB64);
  for (const call of calls) {
    assert.ok(!call.args.join(' ').includes('privateKeyPkcs8B64'), 'secret never in argv');
    assert.ok(!call.args.join(' ').includes('tok_mac'), 'token never in argv');
  }
});

test('grants: default mode read+propose, exec separate, CRUD + resolution', () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'hello' });
  const grant = addGrant(configDir, { path: ws });
  assert.equal(grant.mode, 'read+propose');
  assert.equal(grant.exec, false);
  assert.equal(listGrants(configDir).length, 1);
  assert.equal(resolveGrant(listGrants(configDir), undefined).id, grant.id);
  assert.equal(resolveGrant(listGrants(configDir), grant.name).id, grant.id);
  assert.throws(() => resolveGrant(listGrants(configDir), 'nope'), /unknown workspace/);
  assert.throws(() => resolveGrant([], undefined), /no workspace granted/);
  const ws2 = makeWorkspace({});
  addGrant(configDir, { path: ws2, mode: 'read' });
  assert.throws(() => resolveGrant(listGrants(configDir), undefined), /multiple workspaces/);
  removeGrant(configDir, grant.id);
  assert.equal(listGrants(configDir).length, 1);
});

test('grant modes enforced: read cannot propose, read+propose cannot apply', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'hello\n' });
  const readGrant = addGrant(configDir, { path: ws, mode: 'read' });
  assert.throws(() => fileWritePropose(readGrant, { op: 'propose', path: 'a.txt', content: 'x' }), /read-only/);

  const proposeGrant = addGrant(configDir, { path: ws, mode: 'read+propose' });
  const proposed = fileWritePropose(proposeGrant, { op: 'propose', path: 'a.txt', content: 'changed\n' });
  assert.equal(proposed.ok, true);
  assert.match(proposed.diff, /-hello/);
  assert.match(proposed.diff, /\+changed/);
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'hello\n', 'propose never touches disk');

  const applied = await executeTool({
    configDir, grants: [proposeGrant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'changed\n', approval: true, approvedBy: 'model' },
  });
  assert.equal(applied.result.ok, false);
  assert.equal(applied.result.errorCode, 'mode_no_write');
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'hello\n');
});

test('containment: ../ escape, absolute outside, symlink escape all refused', () => {
  const configDir = tempDir();
  const outside = makeWorkspace({ 'secret.txt': 'outside' });
  const ws = makeWorkspace({ 'a.txt': 'inside' });
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(ws, 'link.txt'));
  fs.symlinkSync(outside, path.join(ws, 'linkdir'));
  const grant = addGrant(configDir, { path: ws });

  assert.throws(() => resolveInGrant(grant, '../secret.txt'), (e) => e.code === 'path_outside_workspace');
  assert.throws(() => resolveInGrant(grant, path.join(outside, 'secret.txt')), (e) => e.code === 'path_outside_workspace');
  assert.throws(() => fileRead(grant, { op: 'read', path: 'link.txt' }), (e) => e.code === 'path_outside_workspace');
  assert.throws(() => fileRead(grant, { op: 'read', path: 'linkdir/secret.txt' }), (e) => e.code === 'path_outside_workspace');
  const listing = fileRead(grant, { op: 'list', path: '.' });
  assert.deepEqual(listing.entries.map((e) => e.name), ['a.txt'], 'escaping symlinks invisible in list');
});

test('never-list: existence not leaked in read/list/search', () => {
  const configDir = tempDir();
  const ws = makeWorkspace({
    'a.txt': 'findme here\n',
    '.env': 'findme secret\n',
    '.env.local': 'x',
    'key.pem': 'x',
    'id_ed25519': 'x',
    '.ssh/config': 'findme\n',
    '.git/config': 'findme\n',
    'secrets/token.txt': 'findme\n',
    'credentials.json': 'findme\n',
    'sub/b.txt': 'findme too\n',
  });
  const grant = addGrant(configDir, { path: ws });
  for (const p of ['.env', '.env.local', 'key.pem', 'id_ed25519', '.ssh/config', '.git/config', 'secrets/token.txt', 'credentials.json', 'does-not-exist.txt']) {
    assert.throws(() => fileRead(grant, { op: 'read', path: p }), (e) => e.code === 'not_found' && e.message === 'not found', p);
  }
  const listing = fileRead(grant, { op: 'list', path: '.' });
  assert.deepEqual(listing.entries.map((e) => e.name).sort(), ['a.txt', 'sub']);
  const found = fileRead(grant, { op: 'search', query: 'findme' });
  assert.deepEqual(found.matches.map((m) => m.path).sort(), ['a.txt', 'sub/b.txt']);
  assert.equal(isNeverPath('.env'), true);
  assert.equal(isNeverPath('src/environment.ts'), false);
  assert.equal(isNeverPath('docs/secretary-notes.md'), false);
});

test('file_read: read/search/list shapes, binary and size guards', () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'one\ntwo TODO\nthree\n', 'sub/c.txt': 'todo lower\n' });
  fs.writeFileSync(path.join(ws, 'bin.dat'), Buffer.from([0x89, 0x00, 0x01, 0x02]));
  fs.writeFileSync(path.join(ws, 'big.txt'), 'x'.repeat(1024 * 1024 + 1));
  const grant = addGrant(configDir, { path: ws });
  const read = fileRead(grant, { op: 'read', path: 'a.txt' });
  assert.equal(read.content, 'one\ntwo TODO\nthree\n');
  assert.match(read.sha256, /^[0-9a-f]{64}$/);
  const search = fileRead(grant, { op: 'search', query: 'todo' });
  assert.equal(search.matches.length, 2);
  assert.throws(() => fileRead(grant, { op: 'read', path: 'bin.dat' }), (e) => e.code === 'binary_file');
  assert.throws(() => fileRead(grant, { op: 'read', path: 'big.txt' }), (e) => e.code === 'too_large');
  assert.throws(() => fileRead(grant, { op: 'bogus' }), (e) => e.code === 'bad_input');
});
