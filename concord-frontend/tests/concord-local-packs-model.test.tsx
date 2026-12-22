// Concord Local Lane C: packs/classroom model + PacksSection render.
//
// Price is pinned to 0 client-side with the money-off reason (refused,
// not silently rewritten); install is propose-only copy end to end;
// manifest/lineage formatting is exact; the section renders price-0
// badge, lineage and file/size, installs into the chosen lens, and
// submits a hash manifest — files stay local.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PacksSection from '@/components/concord-local/PacksSection';
import {
  PRICE_ZERO_MESSAGE,
  formatBytes,
  installPack,
  installResultLabel,
  lineageLabel,
  manifestSummary,
  normalizeInstallResult,
  normalizePack,
  parsePackFilesJson,
  priceLabel,
  validatePublishPack,
  validateSubmitManifest,
} from '@/components/concord-local/packs-model';

const PACK = {
  id: 'pack_abc123def456',
  name: 'SAE bracket workspace',
  version: '1.2.0',
  description: 'Starter tree for a bracket season.',
  price: 0,
  ownerId: 'user_1',
  visibility: 'public',
  lineage: { parentId: 'pack_parent9999', generation: 2 },
  manifest: { fileCount: 12, totalBytes: 34_816, manifestHash: 'a1b2c3d4e5f6' },
  lensBindings: ['code', 'conkay_design'],
  solverChains: [{ id: 'chain_1' }],
};

const ASSIGNMENT = {
  id: 'asg_1',
  title: 'Bracket lab 1',
  description: 'Model the bracket, submit the manifest.',
  packId: 'pack_abc123def456',
  ownerId: 'teacher_1',
  visibility: 'class',
  dueAt: '2027-01-15',
  manifest: { fileCount: 3, totalBytes: 2048, manifestHash: 'deadbeefcafe' },
};

describe('packs model validation + formatting', () => {
  it('non-zero price is refused with the money-off message, never rewritten', () => {
    const r = validatePublishPack({
      name: 'Paid pack', version: '0.1.0', price: 500,
      files: [{ path: 'README.md', content: '# hi' }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe(PRICE_ZERO_MESSAGE);
    expect(PRICE_ZERO_MESSAGE).toMatch(/price 0/);
    expect(PRICE_ZERO_MESSAGE).toMatch(/money is off/);
  });

  it('valid publish pins price 0 and strips extra fields', () => {
    const r = validatePublishPack({
      name: 'Starter', version: '0.1.0', description: 'd', price: 0,
      approval: true, ownerId: 'spoofed',
      files: [{ path: 'README.md', content: '# hi', role: 'x' }],
    });
    if (!r.ok) throw new Error(r.error);
    expect(r.payload.price).toBe(0);
    expect(r.payload).not.toHaveProperty('approval');
    expect(r.payload).not.toHaveProperty('ownerId');
    expect(r.payload.files).toEqual([{ path: 'README.md', content: '# hi' }]);
  });

  it('pack paths cannot escape, plant credentials, or be binary', () => {
    for (const path of ['../evil.md', '/abs.md', '.env', 'keys/id.pem', 'a\\.env']) {
      const r = parsePackFilesJson(JSON.stringify([{ path, content: 'x' }]));
      expect(r.ok).toBe(false);
    }
    expect(parsePackFilesJson('not json').ok).toBe(false);
    expect(parsePackFilesJson('[]').ok).toBe(false);
    expect(parsePackFilesJson(JSON.stringify([{ path: 'a.md', content: 'x\u0000y' }])).ok).toBe(false);
  });

  it('manifest summary, lineage, price and bytes format exactly', () => {
    const pack = normalizePack(PACK);
    if (!pack) throw new Error('pack did not normalize');
    expect(manifestSummary(pack.manifest)).toBe('12 files · 34 KB · manifest a1b2c3d4…');
    expect(lineageLabel(pack)).toBe('Fork · generation 2 of pack_parent9…');
    expect(lineageLabel({ lineage: { parentId: null, generation: 0 } })).toBe('Original pack');
    expect(priceLabel(pack)).toBe('Free · price 0 (money off)');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
  });

  it('install lens allowlist + propose-only result label; applied:true is called out', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ ok: true, applied: false, status: 'proposed_not_applied', proposalCount: 12 }),
    })) as unknown as typeof fetch;
    const result = await installPack(fetchFn, 'pack_1', 'conkay_design');
    expect(result.applied).toBe(false);
    expect(installResultLabel(result, 'conkay_design')).toMatch(/not applied/);
    expect(installResultLabel(result, 'conkay_design')).toMatch(/12 file proposal/);
    await expect(installPack(fetchFn, 'pack_1', 'wallet')).rejects.toThrow(/Choose a lens/);

    const lying = normalizeInstallResult({ applied: true });
    expect(installResultLabel(lying, 'code')).toMatch(/not the propose-only contract/);
  });

  it('submit manifest validation: hashes only, paths vetted', () => {
    const ok = validateSubmitManifest([{ path: 'main.py', sha256: 'a1b2c3d4', size: 10 }]);
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.payload.filesManifest).toEqual([{ path: 'main.py', sha256: 'a1b2c3d4', size: 10 }]);
    expect(validateSubmitManifest([]).ok).toBe(false);
    expect(validateSubmitManifest([{ path: '../x.py', sha256: 'a1b2c3d4' }]).ok).toBe(false);
    expect(validateSubmitManifest([{ path: 'x.py', sha256: 'not-hex!' }]).ok).toBe(false);
  });
});

describe('PacksSection', () => {
  function routedFetch(calls: Array<[string, RequestInit | undefined]>) {
    return vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      const body =
        url === '/api/local/packs' && init?.method !== 'POST'
          ? { ok: true, packs: [PACK] }
          : url === '/api/local/classroom/assignments' && init?.method !== 'POST'
            ? { ok: true, assignments: [ASSIGNMENT] }
            : url.endsWith('/install')
              ? { ok: true, applied: false, status: 'proposed_not_applied', proposalCount: 12 }
              : url.endsWith('/submit')
                ? { ok: true, submitted: true }
                : { ok: true, pack: PACK };
      return { ok: true, status: 200, json: async () => body };
    }) as unknown as typeof fetch;
  }

  it('lists pack with price-0 badge, lineage, files/size; installs propose-only into chosen lens', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    render(<PacksSection fetchFn={routedFetch(calls)} />);
    expect(await screen.findByText('SAE bracket workspace')).toBeTruthy();
    expect(screen.getByText('Free · price 0 (money off)')).toBeTruthy();
    expect(screen.getByText(/Fork · generation 2/)).toBeTruthy();
    expect(screen.getByText(/12 files · 34 KB/)).toBeTruthy();
    expect(screen.getByText(/raw rows never leave your device/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Lens to install SAE bracket workspace into'), {
      target: { value: 'conkay_design' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Install SAE bracket workspace (propose only)' }));
    await waitFor(() => expect(screen.getByText(/Proposed into ConKay Design — not applied/)).toBeTruthy());
    const post = calls.find(([url]) => url === `/api/local/packs/${PACK.id}/install`);
    expect(JSON.parse(post![1]!.body as string)).toEqual({ lensId: 'conkay_design' });
  });

  it('classroom: install propose-only, submit sends hash manifest only', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    render(<PacksSection fetchFn={routedFetch(calls)} />);
    expect(await screen.findByText('Bracket lab 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Submit work for Bracket lab 1' }));
    fireEvent.change(screen.getByLabelText('Files manifest for Bracket lab 1'), {
      target: { value: '[{"path":"bracket.step.txt","sha256":"a1b2c3d4e5","size":99}]' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send manifest for Bracket lab 1' }));
    await waitFor(() => expect(screen.getByText(/hash manifest for "Bracket lab 1"/)).toBeTruthy());
    expect(screen.getByText(/files stayed on your device/)).toBeTruthy();
    const post = calls.find(([url]) => url === `/api/local/classroom/assignments/${ASSIGNMENT.id}/submit`);
    expect(JSON.parse(post![1]!.body as string)).toEqual({
      filesManifest: [{ path: 'bracket.step.txt', sha256: 'a1b2c3d4e5', size: 99 }],
    });
  });

  it('publish form validates files JSON before sending; 404 is honest unavailable', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    render(<PacksSection fetchFn={routedFetch(calls)} />);
    await screen.findByText('SAE bracket workspace');
    fireEvent.change(screen.getByLabelText('Pack name'), { target: { value: 'My pack' } });
    fireEvent.change(screen.getByLabelText('Pack files JSON'), { target: { value: 'not json' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish free pack (price 0)' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/valid JSON/));
    expect(calls.some(([url, init]) => url === '/api/local/packs' && init?.method === 'POST')).toBe(false);
  });

  it('older server (404) renders unavailable, not a fake empty list', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: false, status: 404, json: async () => ({ ok: false, error: 'not found' }),
    })) as unknown as typeof fetch;
    render(<PacksSection fetchFn={fetchFn} />);
    expect(await screen.findByText(/Packs are not available on this server yet/)).toBeTruthy();
    expect(screen.getByText(/Classroom assignments are not available/)).toBeTruthy();
  });
});
