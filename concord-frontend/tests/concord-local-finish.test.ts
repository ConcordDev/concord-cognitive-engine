// Finish pass frontend pins: patch engine parity, relay propose-patch,
// SQLite/Parquet NOT_COMPUTED labelling, orgs model normalization.
import { describe, expect, it } from 'vitest';
import { applyPatch, applyUnifiedDiff, PatchError } from '@/lib/local-fs/patch';
import { createTier1Executor, normalizeTier1Input, type RelayWorkspace } from '@/lib/local-fs/relay';
import { normalizeOrgs, canManageMembers, describeOrgCaps } from '@/components/concord-local/orgs-model';
import type { Proposal, Result } from '@/lib/local-fs/workspace';

describe('patch engine (browser port)', () => {
  it('structured + unified apply exactly; context conflict-stops', () => {
    expect(applyPatch('one\ntwo\nthree\n', {
      hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['TWO'], contextBefore: ['one'], contextAfter: ['three'] }],
    })).toBe('one\nTWO\nthree\n');
    expect(() => applyPatch('one\ntwo\n', {
      hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['x'], contextBefore: ['WRONG'] }],
    })).toThrowError(PatchError);
    const diff = '--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n';
    expect(applyUnifiedDiff('one\ntwo\n', diff, 'a.txt').after).toBe('one\nTWO\n');
    expect(() => applyUnifiedDiff('one\ntwo\n', diff.replaceAll('a.txt', '../.env'), 'a.txt'))
      .toThrowError(PatchError);
  });
});

function fakeWorkspace(overrides: Partial<RelayWorkspace> = {}): RelayWorkspace & { proposed: string[] } {
  const proposed: string[] = [];
  const proposal = {
    id: 'prop_1', workspaceId: 'ws1', path: 'a.txt', createsNew: false,
    diff: '--- a/a.txt\n+++ b/a.txt\n', diffTruncated: false,
    addedLines: 1, removedLines: 1, beforeFingerprint: 'fnv:x', afterFingerprint: 'fnv:y',
    createdAt: 0, expiresAt: 1,
  } as Proposal;
  return {
    id: 'ws1', name: 'repo', mode: 'read+write', revoked: false, proposed,
    activity: () => [],
    list: async () => ({ ok: true, path: '', entries: [], truncated: false, hidden: 0 }) as never,
    read: async (path: string) => {
      if (/\.(sqlite|parquet)$/.test(path)) {
        return { ok: false, code: 'binary', error: 'binary file' } as Result<never>;
      }
      return {
        ok: true, path, content: 'one\ntwo\nthree\n', size: 14,
        fingerprint: 'fnv:14:abc', lastModified: null,
      } as never;
    },
    search: async () => ({ ok: true, matches: [], scannedFiles: 0, skippedFiles: 0, truncated: false }) as never,
    propose: async (_path: string, content: string) => {
      proposed.push(content);
      return { ok: true, proposal } as never;
    },
    ...overrides,
  };
}

describe('relay propose-patch + binary data labelling', () => {
  it('propose-patch queues exact patched content; stale baseHash conflicts', async () => {
    const ws = fakeWorkspace();
    const queued: unknown[] = [];
    const executor = createTier1Executor({
      listWorkspaces: () => [ws],
      onProposal: (item) => queued.push(item),
    });
    const ok = await executor.execute('file_write', {
      op: 'propose-patch', path: 'a.txt', baseHash: 'fnv:14:abc',
      patch: { hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['TWO'] }] },
      approval: true,
    });
    expect(ok.ok).toBe(true);
    expect(ok.status).toBe('proposed_not_applied');
    expect(ws.proposed).toEqual(['one\nTWO\nthree\n']);
    expect(queued).toHaveLength(1);

    const stale = await executor.execute('file_write', {
      op: 'propose-patch', path: 'a.txt', baseHash: 'fnv:stale',
      patch: { hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['X'] }] },
    });
    expect(stale.ok).toBe(false);
    expect(stale.code).toBe('conflict');
    expect(ws.proposed).toHaveLength(1);
  });

  it('sqlite/parquet analyze returns NOT_COMPUTED shape, no values', async () => {
    const executor = createTier1Executor({ listWorkspaces: () => [fakeWorkspace()] });
    for (const [path, format] of [['data.sqlite', 'sqlite'], ['t.parquet', 'parquet']] as const) {
      const r = await executor.execute('data_analyze', { path });
      expect(r.ok).toBe(true);
      expect(r.format).toBe(format);
      expect(r.status).toBe('NOT_COMPUTED');
      expect(r.rawRowsReturned).toBe(false);
      expect(String(r.text)).toContain('NOT_COMPUTED');
    }
  });

  it('normalize accepts propose-patch only for file_write', () => {
    expect('op' in normalizeTier1Input('file_write', { op: 'propose-patch', path: 'a.txt' })).toBe(true);
    expect('error' in normalizeTier1Input('file_read', { op: 'propose-patch', path: 'a.txt' })).toBe(true);
  });
});

describe('orgs model', () => {
  it('normalizes defensively; caps describe restrict-only', () => {
    const orgs = normalizeOrgs({
      orgs: [{
        id: 'org_1', name: 'School', ownerId: 'p', myRole: 'admin',
        members: [{ userId: 'p', role: 'owner' }, { userId: 'bad', role: 'superuser' }],
        cohorts: [{ id: 'coh_1', name: 'P2', memberIds: ['p', 42], amMember: true }],
        policyCaps: { maxGrantMode: 'read', execAllowed: false },
      }, { id: 42, name: 'junk' }],
    });
    expect(orgs).toHaveLength(1);
    expect(orgs[0].members).toEqual([{ userId: 'p', role: 'owner' }]);
    expect(orgs[0].cohorts[0].memberIds).toEqual(['p']);
    expect(canManageMembers(orgs[0])).toBe(true);
    expect(describeOrgCaps(orgs[0])).toContain('can only restrict');
  });
});
