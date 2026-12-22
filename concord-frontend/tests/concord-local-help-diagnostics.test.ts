import { describe, it, expect } from 'vitest';
import { CATALOGS, createTranslator, en, t } from '@/components/concord-local/i18n';
import {
  buildDiagnostics,
  diagnosticsFilename,
  DIAGNOSTICS_SCHEMA,
  MAX_DIAGNOSTIC_ACTIVITY,
  type DiagnosticsInput,
} from '@/components/concord-local/diagnostics';
import type { LocalDevice } from '@/components/concord-local/model';

describe('concord-local i18n shape', () => {
  it('en catalog is complete and non-empty; no fake locales registered', () => {
    expect(Object.keys(CATALOGS)).toEqual(['en']);
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), key).not.toBe('');
    }
  });

  it('t substitutes vars, leaves missing vars visible, never returns the key', () => {
    expect(t('panel.granted.revokeNamed', { name: 'my-project' })).toBe(
      'Revoke folder my-project',
    );
    expect(t('panel.pending.headingCount', { count: 3 })).toBe('Pending changes (3)');
    expect(t('panel.granted.revokeNamed')).toContain('{name}');
    expect(t('help.heading')).toBe('Help & troubleshooting');
    expect(createTranslator('en')('diagnostics.download')).toBe(
      'Download diagnostics (.json)',
    );
  });
});

const now = Date.UTC(2026, 11, 21, 12, 0, 0);

function device(over: Partial<LocalDevice> = {}): LocalDevice {
  return {
    id: 'dev-secret-id',
    name: 'studio-mac',
    platform: 'darwin',
    version: '0.2.0',
    lastSeen: now - 5_000,
    paused: false,
    grants: [{ id: 'grant-secret-id', name: 'repo', mode: 'read+write', exec: true }],
    revoked: false,
    online: true,
    rootChanged: false,
    rootPolicyDenied: false,
    rootChecks: [
      {
        workspaceId: 'grant-secret-id',
        rootChanged: false,
        pendingRootPath: '/Users/someone/secret-place',
        rootPath: '/Users/someone/repo',
        pathVerified: true,
        policyViolation: null,
        lastStatus: 'ok',
        changedAt: null,
        lastCheckedAt: now,
      },
    ],
    ...over,
  };
}

function input(over: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    now,
    capability: {
      supported: true,
      reason: 'ok',
      phoneLike: false,
      headline: 'unused in export',
    },
    secureContext: true,
    userAgent: 'TestBrowser/1.0',
    language: 'en-US',
    grants: [
      { id: 'g-secret', name: 'my-project', mode: 'read+propose', grantedAt: now, source: 'folder-grant' },
    ],
    storedGrants: [{ id: 'g2-secret', name: 'remembered', mode: 'read' }],
    imported: [
      {
        id: 'imp-secret',
        name: 'copies-proj',
        fileCount: 12,
        changedFiles: ['src/secret-path.ts'],
        importedAt: now,
        persistence: 'opfs',
        skippedTotal: 2,
        truncated: false,
      },
    ],
    devices: [device()],
    activity: [
      {
        id: 'act1',
        ts: now - 1_000,
        kind: 'diff-approved',
        detail: 'Approved src/secret-path.ts with token csk_live_secretvalue',
      },
    ],
    coreActivityCount: 4,
    pendingDiffCount: 1,
    institutionPolicyActive: false,
    ...over,
  };
}

describe('concord-local diagnostics export (telemetry-free, redacted)', () => {
  it('carries versions, grant modes, device status — allowlisted fields only', () => {
    const out = buildDiagnostics(input());
    expect(out.schema).toBe(DIAGNOSTICS_SCHEMA);
    expect(out.versions.receiptSchemas.tier1Client).toBe('concord-local-tier1-receipt/1');
    expect(out.versions.webApp).toContain('unknown');
    expect(out.grants).toEqual([
      { name: 'my-project', mode: 'read+propose', source: 'folder-grant' },
    ]);
    expect(out.rememberedGrants).toEqual([
      { name: 'remembered', mode: 'read', state: 'awaiting-reconnect' },
    ]);
    expect(out.importedCopies[0]).toMatchObject({ name: 'copies-proj', changedFileCount: 1 });
    expect(out.devices).toMatchObject({
      state: 'loaded',
      list: [
        {
          name: 'studio-mac',
          version: '0.2.0',
          status: 'online',
          grants: [{ name: 'repo', mode: 'read+write', exec: true }],
        },
      ],
    });
    expect(out.activity).toEqual([
      { ts: new Date(now - 1_000).toISOString(), kind: 'diff-approved' },
    ]);
  });

  it('never contains tokens, ids, file paths, root paths, or activity detail', () => {
    const json = JSON.stringify(buildDiagnostics(input()));
    for (const forbidden of [
      'csk_live_secretvalue',
      'secret-path',
      'secret-place',
      '/Users/someone',
      'dev-secret-id',
      'grant-secret-id',
      'g-secret',
      'imp-secret',
      'Approved src/',
    ]) {
      expect(json).not.toContain(forbidden);
    }
    // Workspace/device names are the one identifier class allowed.
    expect(json).toContain('my-project');
    expect(json).toContain('studio-mac');
  });

  it('device load failure exports as unavailable, not a fake empty list', () => {
    expect(buildDiagnostics(input({ devices: null })).devices).toEqual({
      state: 'unavailable',
    });
    expect(buildDiagnostics(input({ devices: [] })).devices).toEqual({
      state: 'loaded',
      list: [],
    });
  });

  it('caps recent activity and names the file safely', () => {
    const many = Array.from({ length: MAX_DIAGNOSTIC_ACTIVITY + 25 }, (_, i) => ({
      id: `a${i}`,
      ts: now - i,
      kind: 'grant' as const,
      detail: `detail ${i}`,
    }));
    expect(buildDiagnostics(input({ activity: many })).activity).toHaveLength(
      MAX_DIAGNOSTIC_ACTIVITY,
    );
    expect(diagnosticsFilename(now)).toBe(
      'concord-local-diagnostics-2026-12-21T12-00-00-000Z.json',
    );
  });
});
