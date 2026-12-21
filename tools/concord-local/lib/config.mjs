// Local state layout for Concord Local.
//
// Everything lives under one config dir (default ~/.concord-local/, override
// with CONCORD_LOCAL_HOME or --config-dir):
//   config.json    grants + settings (no secrets)
//   device.json    pairing record: server, deviceId, public key (no secrets)
//   device-key.*   private key + device token, keychain or encrypted file
//   approvals/     pending/decided local approval records
//   snapshots/     pre-write snapshots for rollback
//   PAUSED         presence = paused/killed locally, works offline
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VERSION = '0.2.0';

export function resolveConfigDir(explicit) {
  if (explicit) return path.resolve(explicit);
  if (process.env.CONCORD_LOCAL_HOME) return path.resolve(process.env.CONCORD_LOCAL_HOME);
  return path.join(os.homedir(), '.concord-local');
}

export function ensureConfigDir(configDir) {
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(configDir, 0o700); } catch { /* best effort */ }
  return configDir;
}

export function configPaths(configDir) {
  return {
    dir: configDir,
    config: path.join(configDir, 'config.json'),
    device: path.join(configDir, 'device.json'),
    pausedFlag: path.join(configDir, 'PAUSED'),
    approvalsDir: path.join(configDir, 'approvals'),
    snapshotsDir: path.join(configDir, 'snapshots'),
  };
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Atomic JSON write (temp + rename), 0600. */
export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
}

export function loadConfig(configDir) {
  const cfg = readJson(configPaths(configDir).config, null);
  if (!cfg || typeof cfg !== 'object') return { version: 1, grants: [] };
  if (!Array.isArray(cfg.grants)) cfg.grants = [];
  return cfg;
}

export function saveConfig(configDir, cfg) {
  ensureConfigDir(configDir);
  writeJsonAtomic(configPaths(configDir).config, cfg);
  return cfg;
}

export function loadDevice(configDir) {
  return readJson(configPaths(configDir).device, null);
}

export function saveDevice(configDir, device) {
  ensureConfigDir(configDir);
  writeJsonAtomic(configPaths(configDir).device, device);
  return device;
}

/** Pause/kill is a plain local file flag: instant, offline, no server round-trip. */
export function isPaused(configDir) {
  return fs.existsSync(configPaths(configDir).pausedFlag);
}

export function setPaused(configDir, paused) {
  ensureConfigDir(configDir);
  const flag = configPaths(configDir).pausedFlag;
  if (paused) fs.writeFileSync(flag, `${new Date().toISOString()}\n`, { mode: 0o600 });
  else { try { fs.unlinkSync(flag); } catch { /* already resumed */ } }
  return paused;
}
