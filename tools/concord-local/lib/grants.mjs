// Workspace grants, enforced on-device.
//
// A grant is a named folder with a mode:
//   read           list/read/search only
//   read+propose   + diffs, never applies (default)
//   read+write     + apply, still behind local approval every time
// plus a separate `exec` boolean (commands are their own grant).
//
// Containment is realpath-based: symlinks that escape the grant root are
// refused. The never-list is refused indistinguishably from "not found" —
// existence of credential material is never leaked, in listings either.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig } from './config.mjs';

export const MODES = ['read', 'read+propose', 'read+write'];
export const DEFAULT_MODE = 'read+propose';

/** Default per-workspace exec allowlist: argv prefixes, no shell ever. */
export function defaultExecAllowlist() {
  return [
    ['git', 'status'],
    ['git', 'diff'],
    ['git', 'log'],
    ['npm', 'test'],
    ['node'],
  ];
}

export class ToolError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

// --- never-list --------------------------------------------------------------

// Parity with Tier 1 (concord-frontend/lib/local-fs/paths.ts): the daemon
// must never be the weaker tier. Segment = directory names that are
// credential stores wherever they appear; basename = credential files.
const NEVER_SEGMENTS = new Set([
  '.ssh', '.aws', '.gnupg', '.git', '.docker', '.kube', '.azure',
  'secrets', 'secret', '.secrets', 'credentials', 'credential',
]);
const NEVER_BASENAME = [
  /^\.env($|\..*)$/i,
  /^\.envrc$/i,
  /\.(pem|key|p12|pfx|jks|keystore|asc|gpg)$/i,
  /^credentials?($|\..*)$/i,
  /^\.credentials/i,
  /^secrets\.(json|ya?ml|toml|ini|cfg)$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i,
  /^\.(netrc|npmrc|pypirc|git-credentials|dockercfg)$/i,
  /credentials?[^/]*\.(json|ya?ml|ini|cfg|toml)$/i,
  /^(service-account|service_account)[^/]*\.json$/i,
];

/**
 * Normalize one segment the way Windows/macOS would resolve it onto the
 * real name: trailing dots/spaces are stripped by Windows, `name:stream`
 * is an NTFS alternate data stream of `name`, and surrounding spaces do
 * not make `.env` a different file. Matching on the raw spelling would
 * let `.env ` / `foo.pem.` / `.env::$DATA` walk past the never-list.
 */
function normalizeSegment(seg) {
  return seg.split(':')[0].trim().replace(/[. ]+$/, '');
}

/** True if any segment of this workspace-relative path is never-listed. */
export function isNeverPath(relPath) {
  const segments = String(relPath).split(/[\\/]+/)
    .map(normalizeSegment)
    .filter((s) => s && s !== '.');
  for (let i = 0; i < segments.length; i += 1) {
    if (NEVER_SEGMENTS.has(segments[i].toLowerCase())) return true;
    // .config/gcloud is a credential store; bare .config is not.
    if (segments[i].toLowerCase() === '.config'
      && segments[i + 1]?.toLowerCase() === 'gcloud') return true;
  }
  const base = segments[segments.length - 1] ?? '';
  return NEVER_BASENAME.some((re) => re.test(base));
}

// --- grant CRUD --------------------------------------------------------------

export function listGrants(configDir) {
  const cfg = loadConfig(configDir);
  // Global config switches only ever tighten: `strictHardlink:true` or
  // `sandboxExec:false` at the top level of config.json apply to every
  // grant on top of its own settings.
  return cfg.grants.map((g) => ({
    ...g,
    ...(cfg.strictHardlink === true ? { strictHardlink: true } : {}),
    ...(cfg.sandboxExec === false && g.sandbox !== 'off' ? { sandboxExec: false } : {}),
  }));
}

export function addGrant(configDir, {
  path: grantPath, name, mode = DEFAULT_MODE, exec = false, execAllowlist,
  strictHardlink, sandbox,
} = {}) {
  if (sandbox !== undefined && !['auto', 'off'].includes(sandbox)) {
    throw new ToolError('bad_grant', "sandbox must be 'auto' or 'off'");
  }
  if (!grantPath) throw new ToolError('bad_grant', 'grant path required');
  if (!MODES.includes(mode)) throw new ToolError('bad_grant', `mode must be one of ${MODES.join(', ')}`);
  let root;
  try {
    root = fs.realpathSync(path.resolve(grantPath));
  } catch {
    throw new ToolError('bad_grant', `folder does not exist: ${grantPath}`);
  }
  if (!fs.statSync(root).isDirectory()) throw new ToolError('bad_grant', `not a folder: ${grantPath}`);
  if (isNeverPath(path.basename(root)) || root.split(path.sep).some((s) => NEVER_SEGMENTS.has(s.toLowerCase()))) {
    throw new ToolError('bad_grant', 'that folder is on the never-list and cannot be granted');
  }
  const cfg = loadConfig(configDir);
  const existing = cfg.grants.find((g) => g.root === root);
  if (existing) {
    existing.name = name ?? existing.name;
    existing.mode = mode;
    existing.exec = Boolean(exec);
    if (execAllowlist) existing.execAllowlist = execAllowlist;
    // Security switches are preserved unless explicitly restated:
    // re-granting a folder must not silently loosen strictHardlink or
    // re-enable a sandbox the user opted out of (or vice versa).
    if (strictHardlink !== undefined) existing.strictHardlink = Boolean(strictHardlink);
    if (sandbox !== undefined) existing.sandbox = sandbox;
    saveConfig(configDir, cfg);
    return existing;
  }
  const grant = {
    id: `ws_${crypto.randomBytes(6).toString('hex')}`,
    name: name ?? path.basename(root),
    root,
    mode,
    exec: Boolean(exec),
    execAllowlist: execAllowlist ?? defaultExecAllowlist(),
    // strictHardlink: refuse even reading hardlinked files (default:
    // read flagged, write-apply needs explicit local acknowledgement).
    strictHardlink: Boolean(strictHardlink),
    // sandbox: 'auto' (default; wrapper when present) | 'off'
    // (explicit per-workspace opt-out, labelled in approval/result).
    sandbox: sandbox ?? 'auto',
    createdAt: new Date().toISOString(),
  };
  cfg.grants.push(grant);
  saveConfig(configDir, cfg);
  return grant;
}

export function removeGrant(configDir, idOrName) {
  const cfg = loadConfig(configDir);
  const before = cfg.grants.length;
  cfg.grants = cfg.grants.filter((g) => g.id !== idOrName && g.name !== idOrName);
  if (cfg.grants.length === before) throw new ToolError('no_grant', `no grant named ${idOrName}`);
  saveConfig(configDir, cfg);
  return true;
}

/** Resolve which grant a call targets. Ambiguity fails closed. */
export function resolveGrant(grants, workspaceId) {
  if (!grants?.length) {
    throw new ToolError('no_grant', 'no workspace granted on this device; run: concord-local grant add <folder>');
  }
  if (workspaceId) {
    const grant = grants.find((g) => g.id === workspaceId || g.name === workspaceId);
    if (!grant) throw new ToolError('no_grant', `unknown workspace: ${workspaceId}`);
    return grant;
  }
  if (grants.length === 1) return grants[0];
  throw new ToolError('ambiguous_workspace', 'multiple workspaces granted; specify workspaceId');
}

/** Public shape sent to the server in heartbeats (no local paths). */
export function publicGrant(grant) {
  return {
    id: grant.id, name: grant.name, mode: grant.mode, exec: Boolean(grant.exec),
    strictHardlink: Boolean(grant.strictHardlink),
    sandbox: (grant.sandbox === 'off' || grant.sandbox === false || grant.sandboxExec === false)
      ? 'off' : 'auto',
  };
}

/**
 * Heartbeat shape. Local paths stay on the device unless the institution's
 * pinned policy checks workspace roots (allowlist / denylist): the server
 * drops a grant it cannot place, so in that case, and only then, the root goes.
 */
export function heartbeatGrant(grant, policy = null) {
  const mode = policy?.workspaceRoots?.mode;
  const pub = publicGrant(grant);
  return mode === 'allowlist' || mode === 'denylist' ? { ...pub, root: grant.root } : pub;
}

// --- path containment --------------------------------------------------------

function isInside(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

const notFound = () => new ToolError('not_found', 'not found');

/**
 * Resolve a tool-supplied path inside a grant.
 * - Relative paths join the grant root; absolute paths must already be inside.
 * - Lexical escape (../) is refused; symlink escape is refused via realpath.
 * - Never-listed paths throw the same `not_found` as missing files.
 * With mustExist:false (write target), the parent must exist and be inside;
 * the final component may be new.
 */
export function resolveInGrant(grant, inputPath = '.', { mustExist = true } = {}) {
  const raw = inputPath === undefined || inputPath === null || inputPath === '' ? '.' : String(inputPath);
  if (raw.includes('\0')) throw notFound();
  const lexical = path.isAbsolute(raw) ? path.normalize(raw) : path.normalize(path.join(grant.root, raw));
  if (!isInside(grant.root, lexical)) {
    throw new ToolError('path_outside_workspace', 'path is outside the granted workspace');
  }
  const lexicalRel = path.relative(grant.root, lexical);
  if (lexicalRel && isNeverPath(lexicalRel)) throw notFound();

  if (mustExist) {
    let real;
    try { real = fs.realpathSync(lexical); } catch { throw notFound(); }
    if (!isInside(grant.root, real)) {
      throw new ToolError('path_outside_workspace', 'path is outside the granted workspace');
    }
    const rel = path.relative(grant.root, real);
    if (rel && isNeverPath(rel)) throw notFound();
    return { absPath: real, relPath: rel || '.' };
  }

  // Write target: parent must exist, resolve through symlinks, stay inside.
  const parentLexical = path.dirname(lexical);
  let parentReal;
  try { parentReal = fs.realpathSync(parentLexical); } catch { throw notFound(); }
  if (!isInside(grant.root, parentReal)) {
    throw new ToolError('path_outside_workspace', 'path is outside the granted workspace');
  }
  const base = path.basename(lexical);
  const absPath = path.join(parentReal, base);
  const rel = path.relative(grant.root, absPath);
  if (isNeverPath(rel)) throw notFound();
  // An existing symlink at the target must not redirect the write outside.
  try {
    const st = fs.lstatSync(absPath);
    if (st.isSymbolicLink()) {
      const real = fs.realpathSync(absPath);
      if (!isInside(grant.root, real)) {
        throw new ToolError('path_outside_workspace', 'path is outside the granted workspace');
      }
      const realRel = path.relative(grant.root, real);
      if (realRel && isNeverPath(realRel)) throw notFound();
      return { absPath: real, relPath: realRel || '.' };
    }
  } catch (err) {
    if (err instanceof ToolError) throw err;
    // does not exist yet: fine, absPath is the new file
  }
  return { absPath, relPath: rel || '.' };
}
