import { describe, it, expect } from 'vitest';
import {
  DEFAULT_GRANT_MODE,
  TIER1_TOOLS,
  canApplyWrites,
  canPropose,
  decideDiff,
  detectCapability,
  diffLines,
  diffStats,
  summarizeUploads,
  deviceStatus,
  fetchDevices,
  formatLastSeen,
  normalizeDevicesResponse,
  pairCommand,
  pairingExpiry,
  platformLabel,
  revokeDevice,
  startPairing,
  ApprovalsUnavailableError,
  approvalActionLabel,
  approvalArgsSummary,
  approvalDiffPreview,
  approvalExpiry,
  clampModeToPolicy,
  decideApproval,
  fetchApprovals,
  fetchInstitutionPolicy,
  modeAllowedByPolicy,
  normalizeApprovalsResponse,
  normalizePolicy,
  policyCapLines,
  policyCaps,
  type LocalDevice,
} from '@/components/concord-local/model';

describe('concord-local model — grant modes', () => {
  it('defaults to read+propose', () => {
    expect(DEFAULT_GRANT_MODE).toBe('read+propose');
  });

  it('only read+write can apply writes; read cannot propose', () => {
    expect(canApplyWrites('read')).toBe(false);
    expect(canApplyWrites('read+propose')).toBe(false);
    expect(canApplyWrites('read+write')).toBe(true);
    expect(canPropose('read')).toBe(false);
    expect(canPropose('read+propose')).toBe(true);
    expect(canPropose('read+write')).toBe(true);
  });

  it('diff approval gate: only read+write + approve applies', () => {
    expect(decideDiff('read+write', 'approved').apply).toBe(true);
    expect(decideDiff('read+write', 'rejected').apply).toBe(false);
    expect(decideDiff('read+propose', 'approved').apply).toBe(false);
    expect(decideDiff('read+propose', 'approved').reason).toMatch(/cannot write/);
    expect(decideDiff('read', 'approved').apply).toBe(false);
    expect(decideDiff('read', 'rejected').reason).toMatch(/nothing was written/i);
  });
});

describe('concord-local model — capability honesty', () => {
  it('supported desktop Chrome/Edge', () => {
    const c = detectCapability({
      hasShowDirectoryPicker: true,
      isSecureContext: true,
      coarsePointer: false,
      viewportWidth: 1440,
    });
    expect(c.supported).toBe(true);
    expect(c.phoneLike).toBe(false);
    expect(c.headline).toMatch(/cannot run commands/);
  });

  it('unsupported browser falls back to upload copies', () => {
    const c = detectCapability({
      hasShowDirectoryPicker: false,
      isSecureContext: true,
      coarsePointer: false,
      viewportWidth: 1440,
    });
    expect(c.supported).toBe(false);
    expect(c.reason).toBe('unsupported-browser');
    expect(c.headline).toMatch(/import a folder copy/i);
  });

  it('phone is labelled phone-honestly', () => {
    const c = detectCapability({
      hasShowDirectoryPicker: false,
      isSecureContext: true,
      coarsePointer: true,
      viewportWidth: 390,
    });
    expect(c.phoneLike).toBe(true);
    expect(c.headline).toMatch(/On a phone/);
    expect(c.headline).toMatch(/originals stay untouched/);
  });

  it('insecure context is named, not hidden', () => {
    const c = detectCapability({
      hasShowDirectoryPicker: true,
      isSecureContext: false,
      coarsePointer: false,
      viewportWidth: 1440,
    });
    expect(c.supported).toBe(false);
    expect(c.reason).toBe('insecure-context');
  });
});

describe('concord-local model — diff + uploads + catalog', () => {
  it('line diff marks add/remove/context', () => {
    const lines = diffLines('a\nb\nc', 'a\nB\nc\nd');
    expect(lines).toEqual([
      { kind: 'context', text: 'a' },
      { kind: 'remove', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'context', text: 'c' },
      { kind: 'add', text: 'd' },
    ]);
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
  });

  it('new file diff is all additions', () => {
    expect(diffLines('', 'x\ny')).toEqual([
      { kind: 'add', text: 'x' },
      { kind: 'add', text: 'y' },
    ]);
  });

  it('upload summary says copies, never originals', () => {
    expect(summarizeUploads([{ name: 'a.txt', size: 2048 }])).toMatch(/1 file copy/);
    expect(summarizeUploads([{ name: 'a.txt', size: 2048 }])).toMatch(/never touch your originals/);
    expect(summarizeUploads([])).toMatch(/No files/);
  });

  it('catalog mirror: file tools live-with-grant, code_execute not live', () => {
    const byName = new Map(TIER1_TOOLS.map((t) => [t.name, t]));
    expect(byName.get('file_read')?.live).toBe(true);
    expect(byName.get('file_read')?.scope).toMatch(/granted folder/);
    expect(byName.get('file_write')?.live).toBe(true);
    expect(byName.get('file_write')?.scope).toMatch(/approve the diff/);
    expect(byName.get('code_execute')?.live).toBe(false);
    expect(byName.get('code_execute')?.scope).toMatch(/cannot run commands/);
  });
});

describe('concord-local model — Tier 2 devices', () => {
  const now = 1_700_000_000_000;
  const device = (over: Partial<LocalDevice> = {}): LocalDevice => ({
    id: 'dev1', name: 'studio-mac', platform: 'darwin', version: null, lastSeen: now - 30_000,
    paused: false, grants: [], revoked: false, online: null,
    rootChanged: false, rootPolicyDenied: false, rootChecks: [], ...over,
  });

  it('status derivation: revoked > paused > freshness', () => {
    expect(deviceStatus(device(), now)).toBe('online');
    expect(deviceStatus(device({ lastSeen: now - 10 * 60_000 }), now)).toBe('offline');
    // Server presence wins over the local freshness guess.
    expect(deviceStatus(device({ lastSeen: now - 10 * 60_000, online: true }), now)).toBe('online');
    expect(deviceStatus(device({ online: false }), now)).toBe('offline');
    expect(deviceStatus(device({ lastSeen: null }), now)).toBe('never-seen');
    expect(deviceStatus(device({ paused: true }), now)).toBe('paused');
    expect(deviceStatus(device({ paused: true, revoked: true }), now)).toBe('revoked');
  });

  it('last-seen formatting is plain and honest about unknowns', () => {
    expect(formatLastSeen(null, now)).toBe('never');
    expect(formatLastSeen(now - 5_000, now)).toBe('just now');
    expect(formatLastSeen(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(formatLastSeen(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(formatLastSeen(now - 49 * 3_600_000, now)).toBe('2 days ago');
  });

  it('pairing expiry countdown and expiry', () => {
    expect(pairingExpiry(now + 272_000, now)).toEqual({ expired: false, remainingMs: 272_000, label: '4:32' });
    expect(pairingExpiry(now - 1, now).expired).toBe(true);
    expect(pairingExpiry(now - 1, now).label).toBe('expired');
    expect(pairingExpiry(null, now).label).toBe('unknown expiry');
  });

  it('pair command is exact, and a hostile code is never echoed into it', () => {
    expect(pairCommand('ABC-123', 'https://concord.example/')).toBe(
      'node tools/concord-local/bin/concord-local.mjs pair ABC-123 --server https://concord.example',
    );
    expect(pairCommand('x; rm -rf /', 'https://concord.example')).toContain('pair CODE ');
  });

  it('platform labels', () => {
    expect(platformLabel('darwin')).toBe('macOS');
    expect(platformLabel('win32')).toBe('Windows');
    expect(platformLabel('linux')).toBe('Linux');
    expect(platformLabel('plan9')).toBe('plan9');
  });

  it('normalizes the pinned devices shape, ISO or epoch timestamps, drops id-less rows', () => {
    const list = normalizeDevicesResponse({
      devices: [
        { id: 'a', name: 'mac', platform: 'darwin', version: '0.2.0', lastSeen: new Date(now).toISOString(),
          paused: false, revoked: false,
          grants: [{ id: 'g', name: 'repo', mode: 'read+write', exec: true }] },
        { name: 'no id' },
        { id: 'b' },
      ],
    });
    expect(list).toHaveLength(2);
    expect(list[0].lastSeen).toBe(now);
    expect(list[0].version).toBe('0.2.0');
    expect(list[1].version).toBeNull();
    expect(list[0].grants[0]).toEqual({ id: 'g', name: 'repo', mode: 'read+write', exec: true });
    expect(list[1]).toMatchObject({ name: 'Unnamed device', lastSeen: null, grants: [], revoked: false });
    expect(normalizeDevicesResponse(null)).toEqual([]);
    expect(normalizeDevicesResponse({ devices: 'nope' })).toEqual([]);
  });

  it('API client hits the pinned routes with credentials and surfaces server errors', async () => {
    const calls: Array<[string, RequestInit]> = [];
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      if (url === '/api/local/devices') return ok({ devices: [{ id: 'a' }] });
      if (url === '/api/local/pair/start') return ok({ code: 'XYZ-9', expiresAt: now + 300_000 });
      return ok({});
    }) as unknown as typeof fetch;

    expect((await fetchDevices(fetchFn))[0].id).toBe('a');
    expect(await startPairing(fetchFn)).toEqual({ code: 'XYZ-9', expiresAt: now + 300_000 });
    await revokeDevice(fetchFn, 'a/b');
    expect(calls.map(([u, i]) => [u, i.method, i.credentials])).toEqual([
      ['/api/local/devices', 'GET', 'include'],
      ['/api/local/pair/start', 'POST', 'include'],
      ['/api/local/devices/a%2Fb', 'DELETE', 'include'],
    ]);

    const failing = (async () => ({
      ok: false, status: 403, json: async () => ({ error: 'Pairing is disabled for this account.' }),
    })) as unknown as typeof fetch;
    await expect(startPairing(failing)).rejects.toThrow(/Pairing is disabled/);
    const down = (async () => { throw new Error('socket'); }) as unknown as typeof fetch;
    await expect(fetchDevices(down)).rejects.toThrow(/Could not reach Concord/);
  });
});

describe('concord-local model — phone/web approvals (seam shape)', () => {
  const now = 1_700_000_000_000;
  const writeRow = {
    id: 'appr_1', deviceId: 'dev1', deviceName: 'studio-mac',
    workspaceId: 'g1', workspaceName: 'concord-repo', kind: 'file_write',
    summary: 'Write src/app.ts in concord-repo',
    detail: { path: 'src/app.ts', created: false, diff: '--- a\n+++ b\n-old\n+new\n+more\n ctx' },
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 90_000).toISOString(),
  };
  const execRow = {
    id: 'appr_2', deviceName: 'studio-mac', workspaceName: 'concord-repo',
    kind: 'code_execute', summary: 'Run npm test in concord-repo',
    detail: { command: ['npm', 'test'], cwd: '', timeoutMs: 30_000, warning: 'NOT sandboxed — full OS access.', sandbox: { kind: 'none', applied: false, reason: 'opted out' } },
    status: 'pending', expiresAt: now + 30_000,
  };

  it('normalizes daemon-shaped rows, pending only, soonest expiry first', () => {
    const list = normalizeApprovalsResponse({
      approvals: [writeRow, { ...execRow, status: 'approved' }, execRow, { summary: 'no id' }],
    });
    expect(list.map((a) => a.id)).toEqual(['appr_2', 'appr_1']);
    expect(list[1]).toMatchObject({ deviceName: 'studio-mac', path: 'src/app.ts', expiresAt: now + 90_000 });
    expect(list[0].warning).toContain('NOT sandboxed');
    expect(list[0].sandboxLabel).toBe('none (not applied) — opted out');
    expect(normalizeApprovalsResponse(null)).toEqual([]);
    expect(normalizeApprovalsResponse({ approvals: 'nope' })).toEqual([]);
  });

  it('args summary: exact argv for exec, path + line counts for writes', () => {
    const [exec, write] = normalizeApprovalsResponse({ approvals: [writeRow, execRow] });
    expect(approvalArgsSummary(exec)).toBe('npm test');
    expect(approvalArgsSummary(write)).toBe('Write src/app.ts (+2 −1 lines)');
    expect(approvalActionLabel('code_execute')).toBe('Run a command');
    expect(approvalActionLabel('git_commit')).toBe('git commit');
  });

  it('expiry countdown, urgency, expired, unknown', () => {
    expect(approvalExpiry(now + 90_000, now)).toEqual({ expired: false, label: 'expires in 1:30', urgent: false });
    expect(approvalExpiry(now + 10_000, now).urgent).toBe(true);
    expect(approvalExpiry(now - 1, now).expired).toBe(true);
    expect(approvalExpiry(null, now).label).toBe('expiry unknown');
  });

  it('diff preview caps lines and counts the rest', () => {
    const big = Array.from({ length: 200 }, (_, i) => `+line ${i}`).join('\n');
    const preview = approvalDiffPreview(big);
    expect(preview.lines).toHaveLength(120);
    expect(preview.truncated).toBe(80);
    expect(approvalDiffPreview('+a')).toEqual({ lines: ['+a'], truncated: 0 });
  });

  it('API client hits the documented seam routes; 404 = unavailable, not empty', async () => {
    const calls: Array<[string, RequestInit]> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return { ok: true, status: 200, json: async () => ({ approvals: [writeRow] }) };
    }) as unknown as typeof fetch;
    expect((await fetchApprovals(fetchFn))[0].id).toBe('appr_1');
    await decideApproval(fetchFn, 'appr_1', 'approved');
    expect(calls.map(([u, i]) => [u, i.method])).toEqual([
      ['/api/local/approvals', 'GET'],
      ['/api/local/approvals/appr_1/decide', 'POST'],
    ]);
    expect(JSON.parse(calls[1][1].body as string)).toEqual({ decision: 'approved', via: 'web' });

    const notLanded = (async () => ({
      ok: false, status: 404, json: async () => ({}),
    })) as unknown as typeof fetch;
    await expect(fetchApprovals(notLanded)).rejects.toBeInstanceOf(ApprovalsUnavailableError);
    // Decide 404 = approval unknown/already gone, surfaced as-is.
    await expect(decideApproval(notLanded, 'x', 'rejected')).rejects.toThrow(/404/);
  });
});

describe('concord-local model — institution policy (schools)', () => {
  it('no policy / empty policy = no caps', () => {
    expect(normalizePolicy(null)).toBeNull();
    expect(normalizePolicy({ policy: null })).toBeNull();
    expect(policyCaps(null)).toBe(false);
    const open = normalizePolicy({ policy: { maxGrantMode: 'read+write', execAllowed: true, pairingAllowed: true } });
    expect(policyCaps(open)).toBe(false);
  });

  it('caps normalize, lines name the institution, modes clamp down only', () => {
    const policy = normalizePolicy({
      policy: { maxGrantMode: 'read+propose', execAllowed: false, pairingAllowed: false, workspaceRoots: { mode: 'any', roots: [] } },
    })!;
    expect(policyCaps(policy)).toBe(true);
    const lines = policyCapLines(policy);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('your institution');
    expect(lines[1]).toMatch(/commands.*turned off/);
    expect(modeAllowedByPolicy('read+write', policy)).toBe(false);
    expect(modeAllowedByPolicy('read', policy)).toBe(true);
    expect(clampModeToPolicy('read+write', policy)).toBe('read+propose');
    expect(clampModeToPolicy('read', policy)).toBe('read');
    expect(clampModeToPolicy('read+write', null)).toBe('read+write');
  });

  it('policy fetch never throws: absent route = personal instance', async () => {
    const notLanded = (async () => ({
      ok: false, status: 404, json: async () => ({}),
    })) as unknown as typeof fetch;
    expect(await fetchInstitutionPolicy(notLanded)).toBeNull();
    const down = (async () => { throw new Error('socket'); }) as unknown as typeof fetch;
    expect(await fetchInstitutionPolicy(down)).toBeNull();
  });
});
