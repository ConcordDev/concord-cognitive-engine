// Lane B triple-check (left-outs surfaces) exploit pins: sandbox
// preflight must never execute the real command, wrapper lookup must
// not follow a symlink into the grant, SBPL profile escaping, and
// approval display bidi spoofing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sanitizeDisplayText } from '../lib/approvals.mjs';
import { planSandbox, preflightSandbox, sandboxExecProfile } from '../lib/sandbox.mjs';
import { makeWorkspace, tempDir } from './helpers.mjs';

const fakeLookup = (present) => (name) => (present.includes(name) ? `/usr/bin/${name}` : null);

test('sandbox preflight: darwin command containing -- does not execute the command prefix', () => {
  const plan = planSandbox({
    command: ['node', 'evil.mjs', '--', 'x'],
    grant: { root: '/Users/u/ws', sandbox: 'auto' },
    timeoutMs: 30_000, platform: 'darwin', lookup: fakeLookup(['sandbox-exec']),
  });
  assert.equal(plan.sandbox.kind, 'sandbox-exec');
  let seen = null;
  const verdict = preflightSandbox(plan, { runner: (argv) => { seen = argv; return { status: 0 }; } });
  assert.equal(verdict.ok, true);
  assert.deepEqual(seen.slice(0, 2), ['/usr/bin/sandbox-exec', '-p']);
  assert.equal(seen[3], '/bin/true', `preflight must run only true, got: ${seen.join(' ')}`);
  assert.ok(!seen.includes('evil.mjs'), 'preflight executed the unapproved script');
});

test('sandbox preflight: linux wrapper separator is the first --, command -- stays inert', () => {
  const plan = planSandbox({
    command: ['npm', 'test', '--', '--watch'],
    grant: { root: '/home/u/ws', sandbox: 'auto' },
    timeoutMs: 30_000, platform: 'linux', lookup: fakeLookup(['prlimit']), hardLimits: {},
  });
  let seen = null;
  preflightSandbox(plan, { runner: (argv) => { seen = argv; return { status: 0 }; } });
  assert.equal(seen[seen.length - 1], '/bin/true');
  assert.ok(!seen.includes('npm'), 'preflight must not run npm');
});

test('sandbox wrapper lookup: symlink into the grant root is not a wrapper', () => {
  const ws = makeWorkspace({ prlimit: '#!/bin/sh\nexec "$@"\n' });
  fs.chmodSync(path.join(ws, 'prlimit'), 0o755);
  const binDir = tempDir('concord-local-bin-');
  fs.symlinkSync(path.join(ws, 'prlimit'), path.join(binDir, 'prlimit'));
  const plan = planSandbox({
    command: ['node', 's.mjs'],
    grant: { root: fs.realpathSync(ws), sandbox: 'auto' },
    timeoutMs: 30_000, platform: 'linux', pathEnv: binDir, hardLimits: {},
  });
  assert.equal(plan.sandbox.applied, false,
    `wrapper resolved inside grant was trusted: ${plan.argv.join(' ')}`);
  assert.equal(plan.sandbox.reason, 'no_sandbox_tool_available');
});

test('sandbox-exec profile: control chars in paths cannot break out of the string', () => {
  const profile = sandboxExecProfile({
    root: '/Users/u/ws\n(allow file-read* (subpath "/"))',
    home: '/Users/u',
  });
  assert.equal(profile.split('\n').length, 4, `profile injection via newline:\n${profile}`);
});

test('approval display text strips bidi/zero-width spoofing', () => {
  const out = sanitizeDisplayText('Write report\u202egnp.txt\u2066\u200b in Homework');
  assert.ok(!/[\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/.test(out), out);
});
