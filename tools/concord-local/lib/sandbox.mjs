// Exec sandboxing shape: feature-detected OS wrappers, argv only, no shell.
//
// Preference by platform:
//   linux   prlimit (util-linux resource limits) when present, else
//           firejail (namespace + rlimits) when present
//   darwin  sandbox-exec with a generated SBPL profile when present
//   other   none
//
// Honesty rules (same as key storage): `sandbox:{kind, applied}` is
// labelled in the approval detail, the exec result, and the signed
// receipt. `applied:true` means the command actually spawned through
// the wrapper — a wrapper that is present but fails its preflight
// refuses the exec (fail closed) instead of silently downgrading to
// unsandboxed after the user approved a sandboxed run. The only way to
// run without a sandbox is an explicit per-workspace opt-out
// (`sandbox:'off'` on the grant, CLI `grant add --no-sandbox`), which
// is labelled `reason:'workspace_opt_out'` everywhere it matters, or a
// platform with no wrapper at all (`reason:'no_sandbox_tool_available'`).
//
// prlimit/firejail limits are resource bounds, not filesystem
// isolation: an approved command can still read what the user can read
// (approval + allowlist remain the gate). sandbox-exec additionally
// denies reads/writes under $HOME outside the grant root and writes
// outside the grant root / tmp. None of this is claimed beyond what
// the wrapper actually enforces.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Resource bounds for one approved exec. Address space is generous
 * because Node/V8 reserve >1 GiB of virtual memory at startup (1 GiB
 * RLIMIT_AS kills node before user code; verified) — 4 GiB still stops
 * a runaway allocation. `nproc` is RLIMIT_NPROC: per real UID, not per
 * process tree, so it is set high enough not to break a busy desktop
 * (fork fails when the user's total process count exceeds it) while
 * still bounding a fork bomb. CPU seconds derive from the wall-clock
 * timeout (see limitsForTimeout).
 */
export const SANDBOX_LIMITS = Object.freeze({
  addressSpaceBytes: 4 * 1024 * 1024 * 1024,
  fileSizeBytes: 256 * 1024 * 1024,
  openFiles: 1024,
  maxProcesses: 2048,
  coreBytes: 0,
});

export function limitsForTimeout(timeoutMs, base = SANDBOX_LIMITS) {
  return {
    ...base,
    // Wall timeout is the primary kill; CPU limit is the backstop for
    // a multi-threaded burner, with a small grace so the two do not race.
    cpuSeconds: Math.max(1, Math.ceil((timeoutMs ?? 30_000) / 1000) + 2),
  };
}

/** True when the grant explicitly opted out of exec sandboxing. */
export function sandboxOptedOut(grant) {
  return grant?.sandbox === 'off' || grant?.sandbox === false || grant?.sandboxExec === false;
}

/**
 * Default executable lookup: absolute PATH entries only (the caller
 * passes the already-sanitized PATH, so a shim planted in the grant
 * root can never pose as prlimit/firejail/sandbox-exec), X_OK check.
 * Tests inject a fake lookup — detection must be pinnable without the
 * real tools installed.
 */
export function lookupOnPath(name, pathEnv) {
  for (const dir of String(pathEnv ?? '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch { /* not here */ }
  }
  return null;
}

/**
 * A wrapper found on the scrubbed PATH can still be a symlink into
 * the grant root (planted shim posing as prlimit). Resolve it: a
 * wrapper whose real path lives inside the grant is not trusted.
 * Unresolvable candidates (fake lookup in tests, missing binary)
 * pass through — spawn/preflight then fail closed on their own.
 */
function trustedWrapper(candidate, grant) {
  if (!candidate || !grant?.root) return candidate;
  try {
    const real = fs.realpathSync(candidate);
    const root = fs.realpathSync(grant.root);
    if (real === root || real.startsWith(root + path.sep)) return null;
  } catch { /* unresolvable: preflight/spawn fail closed */ }
  return candidate;
}

/**
 * Current hard limits from /proc/self/limits (Linux), so we never ask
 * prlimit/firejail to raise a limit above the hard cap — that fails
 * with EPERM and would refuse every exec on a tightly-capped host.
 * Returns {} off Linux / unreadable; values are numbers or Infinity.
 */
export function currentHardLimits(readFile = (p) => fs.readFileSync(p, 'utf8')) {
  const out = {};
  let text;
  try { text = readFile('/proc/self/limits'); } catch { return out; }
  const wanted = {
    'Max open files': 'openFiles',
    'Max processes': 'maxProcesses',
    'Max file size': 'fileSizeBytes',
    'Max cpu time': 'cpuSeconds',
    'Max address space': 'addressSpaceBytes',
    'Max core file size': 'coreBytes',
  };
  for (const line of text.split('\n')) {
    for (const [label, key] of Object.entries(wanted)) {
      if (!line.startsWith(label)) continue;
      const parts = line.slice(label.length).trim().split(/\s+/);
      const hard = parts[1];
      out[key] = hard === 'unlimited' ? Infinity : Number(hard);
    }
  }
  return out;
}

function clampLimits(limits, hard) {
  const out = { ...limits };
  for (const [key, cap] of Object.entries(hard ?? {})) {
    if (typeof out[key] === 'number' && Number.isFinite(cap)) {
      out[key] = Math.min(out[key], cap);
    }
  }
  return out;
}

function prlimitArgv(prlimitPath, limits, command) {
  return [
    prlimitPath,
    `--cpu=${limits.cpuSeconds}`,
    `--as=${limits.addressSpaceBytes}`,
    `--fsize=${limits.fileSizeBytes}`,
    `--nofile=${limits.openFiles}`,
    `--nproc=${limits.maxProcesses}`,
    `--core=${limits.coreBytes}`,
    '--',
    ...command,
  ];
}

function firejailArgv(firejailPath, limits, command) {
  // --noprofile: no distro profile surprises (profiles can hide the
  // workspace or break node/npm in ways the approver cannot see).
  // What we add is explicit: rlimits, no new privileges, all caps
  // dropped, private /tmp. No --net=none: approved test suites
  // commonly bind localhost; network stays the approval's call.
  return [
    firejailPath,
    '--quiet',
    '--noprofile',
    '--nonewprivs',
    '--caps.drop=all',
    '--private-tmp',
    `--rlimit-cpu=${limits.cpuSeconds}`,
    `--rlimit-as=${limits.addressSpaceBytes}`,
    `--rlimit-fsize=${limits.fileSizeBytes}`,
    `--rlimit-nofile=${limits.openFiles}`,
    `--rlimit-nproc=${limits.maxProcesses}`,
    '--',
    ...command,
  ];
}

const sbplString = (p) => `"${String(p)
  .replace(/\\/g, '\\\\')
  .replace(/"/g, '\\"')
  .replace(/\n/g, '\\\\n')
  .replace(/\r/g, '\\\\r')
  .replace(/\t/g, '\\\\t')
  .replace(/[\u0000-\u001f\u007f]/g, (c) => `\\\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;

/**
 * SBPL profile for sandbox-exec. Permissive base (allow default) with
 * targeted denies, because a deny-default profile that breaks node /
 * git / npm on the primary platform would train users to opt out:
 *   - no reads under $HOME outside the grant root (credential stores,
 *     other projects) — system paths and the workspace stay readable
 *   - no writes anywhere except the grant root, tmp, and /dev
 * Network is not restricted here (localhost test servers); that limit
 * is stated, not hidden. Paths are argv-passed, never shell-quoted.
 */
export function sandboxExecProfile({ root, home = os.homedir() }) {
  const rootS = sbplString(root);
  const lines = [
    '(version 1)',
    '(allow default)',
    `(deny file-read* (require-all (subpath ${sbplString(home)}) (require-not (subpath ${rootS}))))`,
    `(deny file-write* (require-all (subpath "/") (require-not (subpath ${rootS}))`
      + ' (require-not (subpath "/tmp")) (require-not (subpath "/private/tmp"))'
      + ' (require-not (subpath "/private/var/folders")) (require-not (subpath "/dev"))))',
  ];
  return lines.join('\n');
}

/**
 * Plan how `command` will run. Returns
 *   { argv, sandbox: {kind, applied, reason?, limits?} }
 * `applied` in the plan means "will spawn through the wrapper"; the
 * caller flips it to false if the spawn itself fails, and refuses
 * before approval if the wrapper preflight fails. Never returns
 * applied:true for a bare command.
 */
export function planSandbox({
  command,
  grant,
  timeoutMs,
  platform = process.platform,
  pathEnv = process.env.PATH ?? '',
  lookup = lookupOnPath,
  hardLimits = platform === 'linux' ? currentHardLimits() : {},
  limits: limitOverrides = null,
} = {}) {
  const limits = clampLimits(
    { ...limitsForTimeout(timeoutMs), ...(limitOverrides ?? {}) },
    hardLimits,
  );
  const none = (reason) => ({
    argv: [...command],
    sandbox: { kind: 'none', applied: false, reason },
  });
  if (sandboxOptedOut(grant)) return none('workspace_opt_out');

  if (platform === 'linux') {
    const prlimit = trustedWrapper(lookup('prlimit', pathEnv), grant);
    if (prlimit) {
      return {
        argv: prlimitArgv(prlimit, limits, command),
        wrapperArgc: 8,
        sandbox: { kind: 'prlimit', applied: true, limits },
      };
    }
    const firejail = trustedWrapper(lookup('firejail', pathEnv), grant);
    if (firejail) {
      return {
        argv: firejailArgv(firejail, limits, command),
        wrapperArgc: 12,
        sandbox: { kind: 'firejail', applied: true, limits },
      };
    }
    return none('no_sandbox_tool_available');
  }
  if (platform === 'darwin') {
    const sandboxExec = trustedWrapper(lookup('sandbox-exec', pathEnv) ?? lookupOnPath('sandbox-exec', '/usr/bin:/bin'), grant);
    if (sandboxExec) {
      const profile = sandboxExecProfile({ root: grant?.root ?? '/' });
      return {
        argv: [sandboxExec, '-p', profile, ...command],
        wrapperArgc: 3,
        // sandbox-exec has no rlimit knobs; wall timeout + output cap
        // in the caller remain the resource bounds. Labelled as such.
        sandbox: { kind: 'sandbox-exec', applied: true, limits: null },
      };
    }
    return none('no_sandbox_tool_available');
  }
  return none('unsupported_platform');
}

/**
 * Verify the planned wrapper can actually apply (present-but-broken —
 * prlimit EPERM, firejail without user namespaces, a profile
 * sandbox-exec rejects — must refuse, not downgrade). Runs the wrapper
 * around a trivial true binary with the same argv shape. Returns
 * {ok:true} | {ok:false, reason}. `runner` is injectable for pins.
 */
export function preflightSandbox(plan, {
  runner = (argv) => spawnSync(argv[0], argv.slice(1), { stdio: 'ignore', timeout: 5_000 }),
  trueCommand = null,
} = {}) {
  if (!plan?.sandbox?.applied) return { ok: true, skipped: true };
  const truth = trueCommand ?? (process.platform === 'win32' ? null : ['/bin/true']);
  if (!truth) return { ok: true, skipped: true };
  // Swap the real command for `true`, keeping wrapper + limits intact.
  // Wrapper argv shapes: prlimit/firejail end with '--' + command;
  // sandbox-exec is [bin, '-p', profile, ...command].
  // The wrapper prefix length is recorded at plan time. Searching
  // argv for '--' is unsafe: a darwin command containing '--'
  // (node script.mjs -- x) would make preflight execute the real,
  // unapproved command prefix instead of `true`.
  let argv;
  if (Number.isInteger(plan.wrapperArgc)) {
    argv = [...plan.argv.slice(0, plan.wrapperArgc), ...truth];
  } else if (plan.sandbox.kind === 'sandbox-exec') {
    argv = [...plan.argv.slice(0, 3), ...truth];
  } else {
    const sep = plan.argv.indexOf('--');
    argv = sep >= 0 ? [...plan.argv.slice(0, sep + 1), ...truth] : [...plan.argv.slice(0, 1), ...truth];
  }
  try {
    const res = runner(argv);
    if (res?.error) return { ok: false, reason: `${plan.sandbox.kind} preflight failed: ${res.error.message}` };
    if (res?.status !== 0) {
      return { ok: false, reason: `${plan.sandbox.kind} preflight exited ${res?.status ?? 'unknown'}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `${plan.sandbox.kind} preflight failed: ${err.message}` };
  }
}
