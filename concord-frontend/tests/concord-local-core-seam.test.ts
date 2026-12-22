/**
 * The seam between the Concord Local panel and the folder library: granting,
 * writing an approved change, revoking, importing copies, and picking stored
 * folders up again. Only the browser edges are faked (the picker, the stored
 * handles, browser storage, the socket); the folder rules are the real ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryGrantStore, createMockFs, type LocalDirHandle } from '@/lib/local-fs';

const edge = vi.hoisted(() => ({ store: null as unknown, opfs: null as unknown }));
vi.mock('@/lib/realtime/socket', () => ({ getSocket: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), connected: false }) }));
vi.mock('@/lib/local-fs', async (load) => ({
  ...(await load<typeof import('@/lib/local-fs')>()),
  createIndexedDbGrantStore: () => edge.store,
  getOpfsRoot: async () => edge.opfs,
}));

type Seam = typeof import('@/components/concord-local/core-seam');
let seam: Seam;
let store: ReturnType<typeof createMemoryGrantStore>;

const diff = (path: string, before: string, after: string) => ({ id: 'd', path, before, after }) as never;
const picker = (root: unknown) => vi.stubGlobal('showDirectoryPicker', vi.fn(async () => root));
const withPermission = (root: LocalDirHandle, query: string, request = query) => Object.assign(root, {
  queryPermission: async () => query,
  requestPermission: async () => request,
});
const file = (name: string, text: string) => Object.assign(new File([text], name), { arrayBuffer: async () => new TextEncoder().encode(text).buffer });

beforeEach(async () => {
  // Each case starts like a fresh page load: no folders, nothing stored.
  vi.resetModules();
  store = createMemoryGrantStore();
  edge.store = store;
  edge.opfs = createMockFs({}, { rootName: 'opfs' }).root;
  seam = await import('@/components/concord-local/core-seam');
});
afterEach(() => vi.unstubAllGlobals());

describe('a granted folder', () => {
  it('asks the browser for no more than the chosen mode, and remembers the folder', async () => {
    const fs = createMockFs({ 'a.txt': 'one\n' }, { rootName: 'repo' });
    picker(fs.root);
    expect(seam.browserSupportsFolderGrant()).toBe(true);
    const g = await seam.browserCoreAdapter.requestFolderGrant('read+propose');
    expect(g?.name).toBe('repo');
    expect((globalThis as never as { showDirectoryPicker: ReturnType<typeof vi.fn> }).showDirectoryPicker).toHaveBeenCalledWith({ mode: 'read' });
    expect(seam.browserCoreAdapter.listGrants!()).toEqual([{ id: g!.id, name: 'repo', mode: 'read+propose' }]);
    expect((await store.getAll()).map((r) => (r as { id: string }).id)).toEqual([g!.id]);
  });

  it('returns nothing when the picker is cancelled', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }));
    expect(await seam.browserCoreAdapter.requestFolderGrant('read')).toBeNull();
    expect(seam.listTier1Workspaces()).toEqual([]);
  });

  it('writes an approved change to the real file, and logs it', async () => {
    const fs = createMockFs({ 'a.txt': 'one\n' }, { rootName: 'repo' });
    picker(fs.root);
    const g = await seam.browserCoreAdapter.requestFolderGrant('read+write');
    await seam.browserCoreAdapter.applyApprovedWrite(g!.id, diff('a.txt', 'one\n', 'two\n'));
    const read = await seam.getTier1Workspace(g!.id)!.read('a.txt');
    expect(read).toMatchObject({ ok: true, content: 'two\n' });
    expect(seam.browserCoreAdapter.activityLines!().some((l) => l.includes('repo') && l.includes('a.txt'))).toBe(true);
  });

  it('refuses to write to a read-only folder or to a secret file', async () => {
    const fs = createMockFs({ 'a.txt': 'one\n', '.env': 'KEY=1\n' }, { rootName: 'repo' });
    picker(fs.root);
    const g = await seam.browserCoreAdapter.requestFolderGrant('read');
    await expect(seam.browserCoreAdapter.applyApprovedWrite(g!.id, diff('a.txt', 'one\n', 'two\n'))).rejects.toThrow();
    await seam.browserCoreAdapter.setMode!(g!.id, 'read+write');
    expect(((await store.getAll())[0] as { mode: string }).mode).toBe('read+write');
    await expect(seam.browserCoreAdapter.applyApprovedWrite(g!.id, diff('.env', 'KEY=1\n', 'KEY=2\n'))).rejects.toThrow();
    expect(await seam.getTier1Workspace(g!.id)!.read('a.txt')).toMatchObject({ content: 'one\n' });
  });

  it('stops working the moment it is revoked, and is forgotten', async () => {
    picker(createMockFs({ 'a.txt': 'one\n' }, { rootName: 'repo' }).root);
    const g = await seam.browserCoreAdapter.requestFolderGrant('read+write');
    await seam.browserCoreAdapter.revokeGrant(g!.id);
    expect(seam.getTier1Workspace(g!.id)).toBeUndefined();
    expect(await store.getAll()).toEqual([]);
    await expect(seam.browserCoreAdapter.applyApprovedWrite(g!.id, diff('a.txt', 'one\n', 'two\n'))).rejects.toThrow(/no longer active/);
  });
});

describe('imported copies', () => {
  it('changes only the copy, and exports only what changed', async () => {
    const info = await seam.browserCoreAdapter.importFiles!([file('notes.md', 'first\n'), file('other.md', 'same\n')] as File[]);
    expect(info).toMatchObject({ fileCount: 2, changedFiles: [] });
    await expect(seam.browserCoreAdapter.exportChangedZip!(info.id)).rejects.toThrow();
    await seam.browserCoreAdapter.applyApprovedWrite(info.id, diff('notes.md', 'first\n', 'second\n'));
    expect(await seam.browserCoreAdapter.changedFiles!(info.id)).toEqual([{ path: 'notes.md', content: 'second\n' }]);
    expect((await seam.browserCoreAdapter.exportChangedZip!(info.id)).files).toEqual(['notes.md']);
    expect((await seam.browserCoreAdapter.listImported!())[0].changedFiles).toEqual(['notes.md']);
    expect(seam.listRelayWorkspaces().map((w) => w.id)).toEqual([info.id]);
  });

  it('says so when a drop holds nothing, and when a copy is gone', async () => {
    await expect(seam.browserCoreAdapter.importDrop!({ items: [], files: [] } as never)).rejects.toThrow(/no files/);
    const info = await seam.browserCoreAdapter.importFiles!([file('notes.md', 'first\n')] as File[]);
    await seam.browserCoreAdapter.removeImported!(info.id);
    expect(await seam.browserCoreAdapter.listImported!()).toEqual([]);
    await expect(seam.browserCoreAdapter.changedFiles!(info.id)).rejects.toThrow(/no longer available/);
    await expect(seam.browserCoreAdapter.exportChangedZip!(info.id)).rejects.toThrow(/no longer available/);
  });
});

describe('coming back after a reload', () => {
  const stored = (id: string, root: LocalDirHandle) => store.put({ id, name: id, mode: 'read+write', handle: root, savedAt: Date.now(), lastSeenAt: Date.now() });

  it('opens folders still permitted, and waits for a click on the rest', async () => {
    await stored('live', withPermission(createMockFs({ 'a.txt': 'x' }, { rootName: 'live' }).root, 'granted'));
    await stored('asks', withPermission(createMockFs({ 'a.txt': 'x' }, { rootName: 'asks' }).root, 'prompt', 'granted'));
    const out = await seam.browserCoreAdapter.restorePersisted!();
    expect(out.ready.map((r) => r.id)).toEqual(['live']);
    expect(out.needsReconnect.map((r) => r.id)).toEqual(['asks']);
    expect(seam.getTier1Workspace('asks')).toBeUndefined();
    // Asking again gives the same answer rather than starting over.
    expect(await seam.browserCoreAdapter.restorePersisted!()).toBe(out);
    expect(await seam.browserCoreAdapter.reconnectStored!('asks')).toMatchObject({ id: 'asks', mode: 'read+write' });
    expect(seam.getTier1Workspace('asks')).toBeDefined();
  });

  it('forgets a folder the browser denies, and one the person drops', async () => {
    await stored('no', withPermission(createMockFs({}, { rootName: 'no' }).root, 'prompt', 'denied'));
    await stored('drop', withPermission(createMockFs({}, { rootName: 'drop' }).root, 'prompt'));
    await seam.browserCoreAdapter.restorePersisted!();
    await expect(seam.browserCoreAdapter.reconnectStored!('no')).rejects.toThrow(/denied/);
    await seam.browserCoreAdapter.forgetStored!('drop');
    expect(await store.getAll()).toEqual([]);
    await expect(seam.browserCoreAdapter.reconnectStored!('drop')).rejects.toThrow(/no longer waiting/);
  });

  it('brings imported copies back from browser storage', async () => {
    const info = await seam.browserCoreAdapter.importFiles!([file('notes.md', 'first\n')] as File[]);
    vi.resetModules();
    const again = await import('@/components/concord-local/core-seam');
    const out = await again.browserCoreAdapter.restorePersisted!();
    expect(out.imported).toMatchObject([{ id: info.id, fileCount: 1 }]);
  });
});
