import { describe, it, expect, vi } from 'vitest';
import {
  allowedModes,
  bindingLabel,
  canExec,
  capMode,
  createBinding,
  defaultBindMode,
  deleteBinding,
  fetchBindings,
  groupAvailable,
  normalizeBindingsState,
  normalizeTier,
  proposePackage,
  validateBindRequest,
  validatePackageRequest,
  type AvailableGrant,
  type LensNeed,
} from '@/components/concord-local/binding-model';

const codeNeed: LensNeed = {
  lensId: 'code', label: 'Code', maxMode: 'read+write', execAllowed: true,
  description: 'Work in your real repo.',
};
const writingNeed: LensNeed = {
  lensId: 'creative-writing', label: 'Creative Writing', maxMode: 'read+propose',
  execAllowed: false, description: '',
};

function grant(over: Partial<AvailableGrant> = {}): AvailableGrant {
  return {
    tier: 'tier2', tierRaw: 'tier2', grantId: 'g1', grantName: 'repo',
    deviceId: 'd1', deviceName: 'MacBook', mode: 'read+write', exec: true,
    source: 'device', ...over,
  };
}

describe('concord-local binding model — mode caps', () => {
  it('capMode takes the narrowest of request and every cap', () => {
    expect(capMode('read+write', 'read+propose')).toBe('read+propose');
    expect(capMode('read+write', 'read+write', 'read')).toBe('read');
    expect(capMode('read', 'read+write')).toBe('read');
    expect(capMode('read+propose')).toBe('read+propose');
  });

  it('allowedModes never exceeds grant or need', () => {
    expect(allowedModes(grant(), codeNeed)).toEqual(['read', 'read+propose', 'read+write']);
    expect(allowedModes(grant(), writingNeed)).toEqual(['read', 'read+propose']);
    expect(allowedModes(grant({ mode: 'read' }), codeNeed)).toEqual(['read']);
  });

  it('default is read+propose, capped down', () => {
    expect(defaultBindMode(grant(), codeNeed)).toBe('read+propose');
    expect(defaultBindMode(grant({ mode: 'read' }), codeNeed)).toBe('read');
  });
});

describe('concord-local binding model — exec gating', () => {
  it('exec needs lens + grant + paired device, all three', () => {
    expect(canExec(codeNeed, grant())).toBe(true);
    expect(canExec(writingNeed, grant())).toBe(false); // lens did not ask
    expect(canExec(codeNeed, grant({ exec: false }))).toBe(false); // grant forbids
    expect(canExec(codeNeed, grant({ tier: 'tier1', tierRaw: 'tier1', deviceId: null }))).toBe(false);
    expect(canExec(codeNeed, grant({ tier: 'tier05', tierRaw: 'tier0.5', deviceId: null }))).toBe(false);
  });
});

describe('concord-local binding model — grouping and labels', () => {
  it('groups browser / device / copies and drops empty groups', () => {
    const groups = groupAvailable([
      grant({ grantId: 'a', tier: 'tier05', tierRaw: 'tier0.5', deviceId: null, deviceName: null }),
      grant({ grantId: 'b' }),
      grant({ grantId: 'c', tier: 'tier1', tierRaw: 'tier1', deviceId: null, deviceName: null }),
    ]);
    expect(groups.map((g) => g.tier)).toEqual(['tier1', 'tier2', 'tier05']);
    expect(groups[2].label).toMatch(/not live files/);
    expect(groupAvailable([])).toEqual([]);
  });

  it('normalises tier spellings, unknown stays unknown', () => {
    expect(normalizeTier('tier-1')).toBe('tier1');
    expect(normalizeTier('browser')).toBe('tier1');
    expect(normalizeTier('paired-device')).toBe('tier2');
    expect(normalizeTier('tier0.5')).toBe('tier05');
    expect(normalizeTier('imported-copies')).toBe('tier05');
    expect(normalizeTier('tier9')).toBe('unknown');
    expect(normalizeTier(undefined)).toBe('unknown');
  });

  it('bindingLabel names tier, mode, exec and stale state', () => {
    const label = bindingLabel({
      lensId: 'code', tier: 'tier2', tierRaw: 'tier2', grantId: 'g1', grantName: 'repo',
      deviceId: 'd1', deviceName: 'MacBook', mode: 'read+propose', exec: true,
      createdAt: null, stale: true, liveLabel: 'online',
    });
    expect(label).toContain('repo @ MacBook');
    expect(label).toContain('Paired device');
    expect(label).toContain('commands allowed with approval');
    expect(label).toContain('stale');
    expect(label).not.toContain('online'); // stale wins over live wording
  });
});

describe('concord-local binding model — spoof-proof bind payload', () => {
  it('strips extra fields and takes tier/device from the grant, not the caller', () => {
    const v = validateBindRequest(
      { grantId: 'g1', deviceId: 'd1', mode: 'read+propose', exec: false,
        tier: 'tier2', admin: true, lensId: 'admin', grantName: 'spoofed', approved: true },
      codeNeed, [grant()],
    );
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(Object.keys(v.payload).sort()).toEqual(
        ['deviceId', 'exec', 'grantId', 'lensId', 'mode', 'tier'],
      );
      expect(v.payload.lensId).toBe('code');
      expect(v.payload.tier).toBe('tier2');
    }
  });

  it('mode escalation is capped, exec escalation is dropped', () => {
    const v = validateBindRequest(
      { grantId: 'g1', mode: 'read+write', exec: true },
      writingNeed, [grant()],
    );
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.payload.mode).toBe('read+propose');
      expect(v.capped).toBe(true);
      expect(v.payload.exec).toBe(false);
      expect(v.execDropped).toBe(true);
    }
  });

  it('a grant the server did not offer cannot be bound', () => {
    expect(validateBindRequest({ grantId: 'nope' }, codeNeed, [grant()]).ok).toBe(false);
    expect(validateBindRequest({ grantId: 'g1', deviceId: 'other-device' }, codeNeed, [grant()]).ok).toBe(false);
    expect(validateBindRequest({}, codeNeed, [grant()]).ok).toBe(false);
    expect(validateBindRequest(null, codeNeed, [grant()]).ok).toBe(false);
  });

  it('invalid mode falls back to the capped default, never wider', () => {
    const v = validateBindRequest({ grantId: 'g1', mode: 'root' }, codeNeed, [grant()]);
    expect(v.ok && v.payload.mode).toBe('read+propose');
  });
});

describe('concord-local binding model — package validation', () => {
  it('accepts in-workspace files and strips extra fields', () => {
    const v = validatePackageRequest({
      name: 'bracket', evil: true,
      files: [{ path: 'bom.csv', content: 'a,b', role: 'bom', exec: true }],
    });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.payload.files).toEqual([{ path: 'bom.csv', content: 'a,b', role: 'bom' }]);
  });

  it('refuses escapes, absolute paths and empty packages', () => {
    expect(validatePackageRequest({ name: 'x', files: [{ path: '../.env', content: '' }] }).ok).toBe(false);
    expect(validatePackageRequest({ name: 'x', files: [{ path: '/etc/passwd', content: '' }] }).ok).toBe(false);
    expect(validatePackageRequest({ name: 'x', files: [{ path: 'a\\..\\b', content: '' }] }).ok).toBe(false);
    expect(validatePackageRequest({ name: 'x', files: [] }).ok).toBe(false);
    expect(validatePackageRequest({ files: [{ path: 'a.txt', content: '' }] }).ok).toBe(false);
  });
});

describe('concord-local binding model — fetch helpers (injectable fetch)', () => {
  function fakeFetch(body: unknown, ok = true, status = 200) {
    return vi.fn(async () => ({
      ok, status, json: async () => body,
    })) as unknown as typeof fetch;
  }

  it('fetchBindings normalises and drops malformed rows', async () => {
    const state = await fetchBindings(fakeFetch({
      ok: true,
      needs: [{ lensId: 'code', label: 'Code', maxMode: 'read+write', execAllowed: true, description: '' }, { label: 'no id' }],
      bindings: [{ lensId: 'code', tier: 'tier2', grantId: 'g1', grantName: 'repo', mode: 'bogus', exec: 'yes' }],
      available: [{ tier: 'tier0.5', grantId: 'c1', grantName: 'novel', mode: 'read+propose', exec: true }],
    }));
    expect(state.needs).toHaveLength(1);
    expect(state.bindings[0].mode).toBe('read'); // unknown mode narrows
    expect(state.bindings[0].exec).toBe(false); // only boolean true counts
    expect(state.available[0].tier).toBe('tier05');
  });

  it('createBinding sends only the validated payload', async () => {
    const fetchFn = fakeFetch({ ok: true, binding: { lensId: 'code', tier: 'tier2', grantId: 'g1', grantName: 'repo', mode: 'read+propose', exec: false } });
    await createBinding(fetchFn, { grantId: 'g1', mode: 'read+write', exec: true, admin: true }, writingNeed, [grant()]);
    const init = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({
      lensId: 'creative-writing', tier: 'tier2', grantId: 'g1',
      deviceId: 'd1', mode: 'read+propose', exec: false,
    });
  });

  it('createBinding refuses before fetching when validation fails', async () => {
    const fetchFn = fakeFetch({ ok: true });
    await expect(createBinding(fetchFn, { grantId: 'nope' }, codeNeed, [grant()])).rejects.toThrow(/not available/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('server refusal surfaces code + error', async () => {
    const fetchFn = fakeFetch({ ok: false, code: 'mode_escalation', error: 'Mode exceeds grant.' }, false, 403);
    await expect(fetchBindings(fetchFn)).rejects.toMatchObject({ code: 'mode_escalation', message: 'Mode exceeds grant.' });
  });

  it('deleteBinding and proposePackage hit the specified routes', async () => {
    const fetchFn = fakeFetch({ ok: true, proposalId: 'p1' });
    await deleteBinding(fetchFn, 'creative-writing');
    const result = await proposePackage(fetchFn, 'conkay', { name: 'pkg', files: [{ path: 'a.txt', content: 'x', role: 'file' }] });
    const calls = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0][0]).toBe('/api/local/bindings/creative-writing');
    expect((calls[0][1] as RequestInit).method).toBe('DELETE');
    expect(calls[1][0]).toBe('/api/local/bindings/conkay/package');
    expect(result.proposalId).toBe('p1');
  });

  it('normalises the exact server payload (numeric tier, workspaceId, availableGrants)', () => {
    const state = normalizeBindingsState({
      needs: [{ lensId: 'conkay_design', label: 'ConKay', maxMode: 'read+write', execAllowed: false }],
      bindings: [{ lensId: 'conkay_design', tier: 2, workspaceId: 'ws1', grantName: 'proj', deviceId: 'd1', mode: 'read+propose', exec: false, stale: false }],
      availableGrants: [{ tier: 0.5, workspaceId: 'c1', name: 'novel', mode: 'read+propose', exec: false, source: 'imported-copy' }],
    });
    expect(state.bindings[0]).toMatchObject({ tier: 'tier2', tierRaw: '2', grantId: 'ws1' });
    expect(state.available[0]).toMatchObject({ tier: 'tier05', tierRaw: '0.5', grantId: 'c1', grantName: 'novel' });
  });

  it('normalizeBindingsState tolerates garbage', () => {
    expect(normalizeBindingsState(null)).toEqual({ needs: [], bindings: [], available: [] });
    expect(normalizeBindingsState({ needs: 'no' })).toEqual({ needs: [], bindings: [], available: [] });
  });
});
