// Device identity: Ed25519 keypair generated on-device.
//
// Private key + device token live in one secret bundle, stored in the OS
// credential store when reachable through its CLI, else an encrypted file.
// Adapters (secret on stdin, never argv):
//   macOS   Keychain   `security -i`                    -> 'macos-keychain'
//   Windows DPAPI      PowerShell ConvertFrom-SecureString (CurrentUser
//                      scope; ciphertext blob file)     -> 'windows-dpapi'
//   Linux   libsecret  `secret-tool store/lookup/clear` -> 'linux-libsecret'
//   fallback encrypted file (scrypt + AES-256-GCM; passphrase from
//                      CONCORD_LOCAL_PASSPHRASE, else generated 0600 keyfile)
//                      -> 'encrypted-file-*'
// `storageKind` labels which, everywhere reported — never pretend the
// encrypted-file fallback is an OS credential store. An OS store that is
// present but fails a write (locked, denied, no D-Bus session) falls back
// to the encrypted file, labelled as such.
// Force with CONCORD_LOCAL_KEY_STORAGE=file|keychain|dpapi|libsecret
// (tests/CI); a forced store that fails still falls back, labelled.
//
// The server only ever sees the raw 32-byte public key (base64).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureConfigDir, loadDevice, saveDevice } from './config.mjs';

const KEYCHAIN_SERVICE = 'com.concord.local.device';
const KEYCHAIN_ACCOUNT = 'concord-local';

export function keyPaths(configDir) {
  return {
    encFile: path.join(configDir, 'device-key.enc.json'),
    keyfile: path.join(configDir, 'device-key.pass'),
    dpapiFile: path.join(configDir, 'device-key.dpapi.txt'),
  };
}

function rawPublicKeyB64(publicKeyObject) {
  const spki = publicKeyObject.export({ format: 'der', type: 'spki' });
  return spki.subarray(spki.length - 32).toString('base64');
}

const stdoutText = (out) => (typeof out === 'string' ? out : out.toString('utf8'));

// --- macOS keychain via `security` -----------------------------------------
// Writes go through `security -i` (commands on stdin) so the secret never
// appears in argv / process listings.

function keychainAvailable(platform, runner) {
  if (platform !== 'darwin') return false;
  try {
    runner('security', ['help'], { stdio: 'ignore' });
    return true;
  } catch {
    try {
      runner('/usr/bin/security', ['list-keychains'], { stdio: 'ignore' });
      return true;
    } catch (err) {
      return Boolean(err) && err.code !== 'ENOENT';
    }
  }
}

function keychainWrite(secretJson, runner) {
  const escaped = secretJson.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const cmd = `add-generic-password -U -a "${KEYCHAIN_ACCOUNT}" -s "${KEYCHAIN_SERVICE}" -w "${escaped}"\n`;
  runner('security', ['-i'], { input: cmd, stdio: ['pipe', 'ignore', 'pipe'] });
}

function keychainRead(runner) {
  const out = runner('security', ['find-generic-password', '-a', KEYCHAIN_ACCOUNT, '-s', KEYCHAIN_SERVICE, '-w'], { encoding: 'utf8' });
  return stdoutText(out).trim();
}

function keychainDelete(runner) {
  try {
    runner('security', ['delete-generic-password', '-a', KEYCHAIN_ACCOUNT, '-s', KEYCHAIN_SERVICE], { stdio: 'ignore' });
  } catch { /* already gone */ }
}

// --- Linux libsecret via `secret-tool` --------------------------------------
// `secret-tool store` reads the secret from stdin; lookup prints it.

function libsecretAvailable(platform, runner) {
  if (platform !== 'linux') return false;
  try {
    runner('secret-tool', ['--help'], { stdio: 'ignore' });
    return true;
  } catch (err) {
    // Present-but-usage-exit still means the binary exists; the store attempt
    // fails loudly (and falls back, labelled) if no secret service runs.
    return Boolean(err) && err.code !== 'ENOENT';
  }
}

function libsecretWrite(secretJson, runner) {
  runner('secret-tool', [
    'store', '--label=Concord Local device key',
    'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT,
  ], { input: secretJson, stdio: ['pipe', 'ignore', 'pipe'] });
}

function libsecretRead(runner) {
  const out = runner('secret-tool', [
    'lookup', 'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT,
  ], { encoding: 'utf8' });
  const text = stdoutText(out).trim();
  if (!text) throw new Error('no secret in libsecret store');
  return text;
}

function libsecretDelete(runner) {
  try {
    runner('secret-tool', ['clear', 'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT], { stdio: 'ignore' });
  } catch { /* already gone / no service */ }
}

// --- Windows DPAPI via PowerShell -------------------------------------------
// ConvertFrom-SecureString without -Key uses DPAPI (CurrentUser scope): only
// the same Windows user on this machine can decrypt. Ciphertext blob lives in
// device-key.dpapi.txt; the secret travels on stdin. The script goes via
// -EncodedCommand (contains only the blob path, never the secret).

function dpapiScript(action, blobFile) {
  const quoted = `'${blobFile.replace(/'/g, "''")}'`;
  if (action === 'protect') {
    return [
      "$ErrorActionPreference = 'Stop'",
      '$plain = [Console]::In.ReadToEnd()',
      '$secure = ConvertTo-SecureString -String $plain -AsPlainText -Force',
      '$blob = ConvertFrom-SecureString -SecureString $secure',
      `Set-Content -LiteralPath ${quoted} -Value $blob -NoNewline -Encoding ASCII`,
    ].join('; ');
  }
  return [
    "$ErrorActionPreference = 'Stop'",
    `$blob = Get-Content -LiteralPath ${quoted} -Raw`,
    '$secure = ConvertTo-SecureString -String $blob.Trim()',
    '$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)',
    'try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)) }',
    'finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }',
  ].join('; ');
}

function runPowerShell(script, runner, { input } = {}) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return runner('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', encoded,
  ], { encoding: 'utf8', ...(input === undefined ? {} : { input }) });
}

function dpapiAvailable(platform, runner) {
  if (platform !== 'win32') return false;
  try {
    runPowerShell("[Console]::Out.Write('ok')", runner);
    return true;
  } catch {
    return false;
  }
}

function dpapiWrite(configDir, secretJson, runner) {
  ensureConfigDir(configDir);
  runPowerShell(dpapiScript('protect', keyPaths(configDir).dpapiFile), runner, { input: secretJson });
  if (!fs.existsSync(keyPaths(configDir).dpapiFile)) {
    throw new Error('DPAPI protect produced no blob file');
  }
}

function dpapiRead(configDir, runner) {
  if (!fs.existsSync(keyPaths(configDir).dpapiFile)) throw new Error('no DPAPI blob file');
  const text = stdoutText(runPowerShell(dpapiScript('unprotect', keyPaths(configDir).dpapiFile), runner)).trim();
  if (!text) throw new Error('DPAPI unprotect returned nothing');
  return text;
}

function dpapiDelete(configDir) {
  try { fs.unlinkSync(keyPaths(configDir).dpapiFile); } catch { /* absent */ }
}

// --- encrypted file fallback ------------------------------------------------

function passphraseFor(configDir, env, { create }) {
  if (env.CONCORD_LOCAL_PASSPHRASE) {
    return { passphrase: env.CONCORD_LOCAL_PASSPHRASE, storageKind: 'encrypted-file-env-passphrase' };
  }
  const { keyfile } = keyPaths(configDir);
  if (fs.existsSync(keyfile)) {
    return { passphrase: fs.readFileSync(keyfile, 'utf8').trim(), storageKind: 'encrypted-file-keyfile' };
  }
  if (!create) return null;
  ensureConfigDir(configDir);
  const passphrase = crypto.randomBytes(32).toString('base64');
  fs.writeFileSync(keyfile, `${passphrase}\n`, { mode: 0o600, flag: 'wx' });
  return { passphrase, storageKind: 'encrypted-file-keyfile' };
}

function encryptSecret(configDir, env, secretJson) {
  const { passphrase, storageKind } = passphraseFor(configDir, env, { create: true });
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(secretJson, 'utf8'), cipher.final()]);
  const blob = {
    version: 1, storageKind, kdf: 'scrypt', N: 16384, r: 8, p: 1,
    salt: salt.toString('base64'), iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'),
  };
  ensureConfigDir(configDir);
  fs.writeFileSync(keyPaths(configDir).encFile, `${JSON.stringify(blob, null, 2)}\n`, { mode: 0o600 });
  return storageKind;
}

function decryptSecret(configDir, env) {
  const blob = JSON.parse(fs.readFileSync(keyPaths(configDir).encFile, 'utf8'));
  const found = passphraseFor(configDir, env, { create: false });
  if (!found) throw new Error('device key passphrase unavailable (set CONCORD_LOCAL_PASSPHRASE or restore keyfile)');
  const key = crypto.scryptSync(found.passphrase, Buffer.from(blob.salt, 'base64'), 32, { N: blob.N, r: blob.r, p: blob.p });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
}

// --- secret bundle ----------------------------------------------------------

const OS_STORES = {
  'macos-keychain': {
    forcedName: 'keychain',
    available: keychainAvailable,
    write: (configDir, secretJson, o) => keychainWrite(secretJson, o.runner),
    read: (configDir, o) => keychainRead(o.runner),
    delete: (configDir, o) => keychainDelete(o.runner),
  },
  'windows-dpapi': {
    forcedName: 'dpapi',
    available: dpapiAvailable,
    write: (configDir, secretJson, o) => dpapiWrite(configDir, secretJson, o.runner),
    read: (configDir, o) => dpapiRead(configDir, o.runner),
    delete: (configDir) => dpapiDelete(configDir),
  },
  'linux-libsecret': {
    forcedName: 'libsecret',
    available: libsecretAvailable,
    write: (configDir, secretJson, o) => libsecretWrite(secretJson, o.runner),
    read: (configDir, o) => libsecretRead(o.runner),
    delete: (configDir, o) => libsecretDelete(o.runner),
  },
};

const PLATFORM_STORE = { darwin: 'macos-keychain', win32: 'windows-dpapi', linux: 'linux-libsecret' };

function chooseStorage(opts) {
  const forced = opts.env.CONCORD_LOCAL_KEY_STORAGE; // file|keychain|dpapi|libsecret
  if (forced === 'file') return 'file';
  if (forced) {
    const kind = Object.keys(OS_STORES).find((k) => OS_STORES[k].forcedName === forced);
    if (kind) return kind;
  }
  const kind = PLATFORM_STORE[opts.platform];
  if (kind && OS_STORES[kind].available(opts.platform, opts.runner)) return kind;
  return 'file';
}

function writeSecret(configDir, secret, opts) {
  const secretJson = JSON.stringify(secret);
  const where = chooseStorage(opts);
  if (where !== 'file') {
    try {
      OS_STORES[where].write(configDir, secretJson, opts);
      return where;
    } catch {
      // OS store present but write failed (locked, denied, no session bus):
      // fall back loudly via storageKind rather than losing the key.
      return encryptSecret(configDir, opts.env, secretJson);
    }
  }
  return encryptSecret(configDir, opts.env, secretJson);
}

function readSecret(configDir, opts) {
  const device = loadDevice(configDir);
  const kind = device?.storageKind;
  if (kind && OS_STORES[kind]) return JSON.parse(OS_STORES[kind].read(configDir, opts));
  if (kind && kind.startsWith('encrypted-file')) return JSON.parse(decryptSecret(configDir, opts.env));
  // No label yet: probe what exists on disk, then the platform store.
  if (fs.existsSync(keyPaths(configDir).encFile)) return JSON.parse(decryptSecret(configDir, opts.env));
  if (fs.existsSync(keyPaths(configDir).dpapiFile)) return JSON.parse(dpapiRead(configDir, opts.runner));
  const platformKind = PLATFORM_STORE[opts.platform];
  if (platformKind) return JSON.parse(OS_STORES[platformKind].read(configDir, opts));
  throw new Error('no device secret stored');
}

function normalizeOpts(opts = {}) {
  return {
    platform: opts.platform ?? process.platform,
    env: opts.env ?? process.env,
    runner: opts.runner ?? execFileSync,
  };
}

/**
 * Load the device key, generating + storing one on first use.
 * Returns { publicKeyB64, storageKind, sign(data)->Buffer, hasToken }.
 * The private key object never leaves this module.
 */
export function ensureDeviceKey(configDir, opts = {}) {
  const o = normalizeOpts(opts);
  ensureConfigDir(configDir);
  let secret = null;
  try { secret = readSecret(configDir, o); } catch { secret = null; }
  if (!secret?.privateKeyPkcs8B64) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    secret = {
      privateKeyPkcs8B64: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      publicKeyB64: rawPublicKeyB64(publicKey),
      deviceToken: null,
      createdAt: new Date().toISOString(),
    };
    const storageKind = writeSecret(configDir, secret, o);
    const device = loadDevice(configDir) ?? {};
    saveDevice(configDir, { ...device, publicKeyB64: secret.publicKeyB64, storageKind });
    return keyHandle(configDir, secret, storageKind, o);
  }
  const storageKind = loadDevice(configDir)?.storageKind ?? 'unknown';
  return keyHandle(configDir, secret, storageKind, o);
}

function keyHandle(configDir, secret, storageKind, o) {
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(secret.privateKeyPkcs8B64, 'base64'), format: 'der', type: 'pkcs8',
  });
  return {
    publicKeyB64: secret.publicKeyB64,
    storageKind,
    hasToken: Boolean(secret.deviceToken),
    sign: (data) => crypto.sign(null, data, privateKey),
    _configDir: configDir,
    _opts: o,
  };
}

/** Patch fields of the secret bundle (e.g. deviceToken after pairing). */
export function updateDeviceSecret(configDir, patch, opts = {}) {
  const o = normalizeOpts(opts);
  const secret = readSecret(configDir, o);
  const next = { ...secret, ...patch };
  const storageKind = writeSecret(configDir, next, o);
  const device = loadDevice(configDir) ?? {};
  saveDevice(configDir, { ...device, publicKeyB64: next.publicKeyB64, storageKind });
  return storageKind;
}

export function getDeviceToken(configDir, opts = {}) {
  const o = normalizeOpts(opts);
  try { return readSecret(configDir, o)?.deviceToken ?? null; } catch { return null; }
}

/** A printer's access code, kept with the device key in the same store. null forgets it. */
export function setPrinterCode(configDir, printerId, code, opts = {}) {
  ensureDeviceKey(configDir, opts);
  const { [printerId]: _old, ...rest } = readSecret(configDir, normalizeOpts(opts))?.printerCodes ?? {};
  return updateDeviceSecret(configDir, { printerCodes: code ? { ...rest, [printerId]: code } : rest }, opts);
}

export function getPrinterCode(configDir, printerId, opts = {}) {
  try { return readSecret(configDir, normalizeOpts(opts))?.printerCodes?.[printerId] ?? null; } catch { return null; }
}

/** Revoke handling: wipe the token, keep the key (re-pairing reuses identity). */
export function wipeDeviceToken(configDir, opts = {}) {
  try { updateDeviceSecret(configDir, { deviceToken: null }, opts); } catch { /* nothing stored */ }
}

/** Full local wipe of key material (uninstall). Best-effort per store. */
export function deleteDeviceKey(configDir, opts = {}) {
  const o = normalizeOpts(opts);
  for (const store of Object.values(OS_STORES)) {
    try { store.delete(configDir, o); } catch { /* absent */ }
  }
  for (const f of Object.values(keyPaths(configDir))) {
    try { fs.unlinkSync(f); } catch { /* absent */ }
  }
}
