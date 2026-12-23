/**
 * Concord Local — UI ↔ core seam (Tier 1 live grants + Tier 0.5 copies).
 *
 * The panel talks to the filesystem ONLY through ConcordLocalCore.
 * The default implementation is a thin adapter over the core lib
 * (lib/local-fs): pickDirectory + createWorkspace for live grants,
 * importCandidates + ImportedWorkspace for copies, IndexedDB handle
 * store for grant persistence, OPFS for imported-copy persistence.
 * Tests inject a fake core; chat/agent integration reaches live
 * grants AND imported copies through the relay executor below (copies
 * labelled source="imported-copy" end to end).
 *
 * Apply paths (DESIGN §5.1–5.2, core-enforced): a live-grant diff is
 * re-proposed, approved with actor:"user" only from this click path,
 * then applied. An imported-copy diff applies to the COPY the same
 * way; saving to the real folder is the user's export download.
 * Nothing here can exec or silently access the filesystem — a pure
 * browser tier cannot, and the panel copy says so.
 */

import {
  attachTier1Relay,
  candidatesFromDataTransfer,
  candidatesFromFiles,
  createIndexedDbGrantStore,
  createTier1Executor,
  createWorkspace,
  deleteImportedFromOpfs,
  getOpfsRoot,
  importCandidates,
  loadImportedFromOpfs,
  opfsAvailable,
  persistImportedToOpfs,
  pickDirectory,
  reconnectGrant,
  restoreStoredGrants,
  tier1ProposalQueue,
  type GrantStoreBackend,
  type ImportedWorkspace,
  type LocalWorkspace,
  type RelayWorkspace,
  type StoredGrantRecord,
  type Tier1Executor,
} from '@/lib/local-fs';
import type {
  GrantMode,
  ImportedWorkspaceInfo,
  PendingDiff,
  StoredGrantInfo,
} from './model';

export interface GrantedFolder {
  id: string;
  name: string;
}

export interface RestoreOutcome {
  /** Grants whose permission was already live; now active workspaces. */
  ready: { id: string; name: string; mode: GrantMode }[];
  /** Stored grants waiting on the user's Reconnect click (gesture). */
  needsReconnect: StoredGrantInfo[];
  /** Stale records deleted during restore, named for the activity log. */
  staleRemoved: { name: string | null; reason: string }[];
  /** Imported copies restored from OPFS browser storage. */
  imported: ImportedWorkspaceInfo[];
}

export interface ConcordLocalCore {
  /** Open the folder picker. Resolves null when the user cancels. */
  requestFolderGrant(mode: GrantMode): Promise<GrantedFolder | null>;
  /** Apply one user-approved diff (live folder, or the imported copy). */
  applyApprovedWrite(workspaceId: string, diff: PendingDiff): Promise<void>;
  /** Drop access immediately; no server round-trip. */
  revokeGrant(workspaceId: string): Promise<void>;
  /** User-gesture mode change. Drops outstanding proposals (core rule). */
  setMode?(workspaceId: string, mode: GrantMode): Promise<void>;
  /** Core activity receipts (reads/writes/refusals), newest last. */
  activityLines?(): string[];
  /** Live grants held this session (panel re-mount / SPA navigation). */
  listGrants?(): { id: string; name: string; mode: GrantMode }[];
  // ── Tier 0.5 imported copies ──────────────────────────────────────
  /** Import a webkitdirectory / multi-file pick as copies. */
  importFiles?(files: FileList | File[]): Promise<ImportedWorkspaceInfo>;
  /** Import a drag-dropped folder (webkitGetAsEntry traversal). */
  importDrop?(dt: DataTransfer): Promise<ImportedWorkspaceInfo>;
  listImported?(): Promise<ImportedWorkspaceInfo[]>;
  /** Changed files of a copy, for individual download. */
  changedFiles?(workspaceId: string): Promise<{ path: string; content: string }[]>;
  /** Zip of changed files only. Throws when nothing changed. */
  exportChangedZip?(workspaceId: string): Promise<{ filename: string; bytes: Uint8Array; files: string[] }>;
  /** Remove a copy (and its OPFS storage). Originals unaffected. */
  removeImported?(workspaceId: string): Promise<void>;
  // ── Persistence / reconnect ───────────────────────────────────────
  /** Restore stored grants + OPFS copies. Safe to call on mount. */
  restorePersisted?(): Promise<RestoreOutcome>;
  /** User-gesture permission re-request for a stored grant. */
  reconnectStored?(id: string): Promise<{ id: string; name: string; mode: GrantMode }>;
  /** Forget a stored grant without reconnecting. */
  forgetStored?(id: string): Promise<void>;
}

export function browserSupportsFolderGrant(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function'
  );
}

export function browserSupportsOpfs(): boolean {
  return typeof window !== 'undefined' && opfsAvailable();
}

/** Live granted workspaces this session. */
const workspaces = new Map<string, LocalWorkspace>();
/** Imported-copy workspaces this session (Tier 0.5). */
const imported = new Map<string, ImportedWorkspace>();
/** Stored grants awaiting the Reconnect click, by id. */
const pendingReconnect = new Map<string, StoredGrantRecord>();

export function listTier1Workspaces(): LocalWorkspace[] {
  return [...workspaces.values()].filter((ws) => !ws.revoked);
}

export function listImportedWorkspaces(): ImportedWorkspace[] {
  return [...imported.values()].filter((ws) => !ws.revoked);
}

/** Everything the relay executor may drive: live grants + copies. */
export function listRelayWorkspaces(): RelayWorkspace[] {
  return [...listTier1Workspaces(), ...listImportedWorkspaces()];
}

export function getTier1Workspace(id: string): LocalWorkspace | undefined {
  const ws = workspaces.get(id);
  return ws && !ws.revoked ? ws : undefined;
}

export function getImportedWorkspace(id: string): ImportedWorkspace | undefined {
  const ws = imported.get(id);
  return ws && !ws.revoked ? ws : undefined;
}

/**
 * The chat/agent executor: server tool calls relayed over the socket
 * execute here, under the grant (or on the labelled copy). Proposals
 * feed the panel diff queue; nothing here can approve or apply.
 */
export const tier1Executor: Tier1Executor = createTier1Executor({
  listWorkspaces: listRelayWorkspaces,
  onProposal: (item) => tier1ProposalQueue.add(item),
});

let relayAnnounce: (() => void) | null = null;
let relayAttaching = false;

/** Attach to the app socket once; re-announce grants after changes. */
export function ensureTier1RelayAttached(): void {
  if (typeof window === 'undefined') return;
  if (relayAnnounce) {
    relayAnnounce();
    return;
  }
  if (relayAttaching) return;
  relayAttaching = true;
  import('@/lib/realtime/socket')
    .then(({ getSocket }) => {
      const relay = attachTier1Relay(getSocket() as never, tier1Executor);
      relayAnnounce = relay.announce;
    })
    .catch(() => {
      /* socket unavailable: grants still work in-panel; chat reports not connected */
    })
    .finally(() => {
      relayAttaching = false;
    });
}

// ── Persistence plumbing ──────────────────────────────────────────────

let grantStore: GrantStoreBackend | null = null;
function store(): GrantStoreBackend {
  grantStore ??= createIndexedDbGrantStore();
  return grantStore;
}

async function rememberGrant(ws: LocalWorkspace, handle: StoredGrantRecord['handle']): Promise<void> {
  try {
    await store().put({
      id: ws.id,
      name: ws.name,
      mode: ws.mode,
      handle,
      savedAt: Date.now(),
      lastSeenAt: Date.now(),
    });
  } catch {
    /* handle not cloneable / IDB blocked: grant works this session,
       persistence is simply unavailable — never block the grant. */
  }
}

async function importedInfo(
  ws: ImportedWorkspace,
  extra?: { skippedTotal?: number; truncated?: boolean },
): Promise<ImportedWorkspaceInfo> {
  const changed = await ws.changedFiles().catch(() => []);
  return {
    id: ws.id,
    name: ws.name,
    fileCount: ws.fileCount,
    changedFiles: changed.map((c) => c.path),
    importedAt: ws.importedAt,
    persistence: ws.persistence,
    skippedTotal: extra?.skippedTotal ?? 0,
    truncated: extra?.truncated ?? false,
  };
}

async function registerImported(ws: ImportedWorkspace): Promise<void> {
  imported.set(ws.id, ws);
  const root = await getOpfsRoot().catch(() => null);
  if (root) await persistImportedToOpfs(root, ws).catch(() => undefined);
  ensureTier1RelayAttached();
}

let restoreStarted: Promise<RestoreOutcome> | null = null;

export const browserCoreAdapter: ConcordLocalCore = {
  async requestFolderGrant(mode) {
    // Below read+write, pick read-only so the browser prompt itself
    // matches the mode the user chose (core handles.ts contract).
    const picked = await pickDirectory(mode === 'read+write' ? 'readwrite' : 'read');
    if (!picked.ok) return null; // cancelled or unsupported — panel copy covers both
    const ws = createWorkspace({ root: picked.root, mode });
    workspaces.set(ws.id, ws);
    await rememberGrant(ws, picked.root);
    ensureTier1RelayAttached(); // chat/agent relay + grant announcement
    return { id: ws.id, name: ws.name };
  },

  async applyApprovedWrite(workspaceId, diff) {
    const copy = getImportedWorkspace(workspaceId);
    if (copy) {
      // Applies to the copy only; export is how it reaches the disk.
      await copy.approveToCopy(diff.path, diff.after);
      const root = await getOpfsRoot().catch(() => null);
      if (root) await persistImportedToOpfs(root, copy).catch(() => undefined);
      return;
    }
    const ws = getTier1Workspace(workspaceId);
    if (!ws) {
      throw new Error(
        'This folder grant is no longer active in this browser session. Grant the folder again, then re-approve.',
      );
    }
    const proposed = await ws.propose(diff.path, diff.after);
    if (!proposed.ok) throw new Error(proposed.error);
    const approved = ws.approve(proposed.proposal.id, {
      actor: 'user',
      approvedBy: 'settings-local-files',
    });
    if (!approved.ok) throw new Error(approved.error);
    const applied = await ws.apply(proposed.proposal.id, approved.approval);
    if (!applied.ok) throw new Error(applied.error);
  },

  async revokeGrant(workspaceId) {
    const ws = workspaces.get(workspaceId);
    if (ws) ws.revoke(); // instant, local; activity receipt remains readable
    workspaces.delete(workspaceId);
    pendingReconnect.delete(workspaceId);
    await store().delete(workspaceId).catch(() => undefined); // forget stored handle too
    tier1ProposalQueue.clearWorkspace(workspaceId);
    ensureTier1RelayAttached(); // re-announce: grant gone, relay refuses
  },

  async setMode(workspaceId, mode) {
    const ws = getTier1Workspace(workspaceId);
    if (!ws) return;
    const r = ws.setMode(mode, { actor: 'user' });
    if (!r.ok) throw new Error(r.error);
    tier1ProposalQueue.clearWorkspace(workspaceId);
    // Keep the stored record's mode in step (handle unchanged).
    const stored = (await store().getAll().catch(() => [])) as StoredGrantRecord[];
    const record = stored.find((r) => r && r.id === workspaceId);
    if (record) await store().put({ ...record, mode, lastSeenAt: Date.now() }).catch(() => undefined);
    ensureTier1RelayAttached();
  },

  listGrants() {
    return listTier1Workspaces().map((ws) => ({ id: ws.id, name: ws.name, mode: ws.mode }));
  },

  async importFiles(files) {
    const report = await importCandidates(candidatesFromFiles(files as ArrayLike<File>));
    await registerImported(report.workspace);
    return importedInfo(report.workspace, {
      skippedTotal: report.skippedTotal,
      truncated: report.truncated,
    });
  },

  async importDrop(dt) {
    const candidates = await candidatesFromDataTransfer(dt as never);
    if (candidates.length === 0) {
      throw new Error('That drop contained no files Concord can import. Drop a folder or files.');
    }
    const report = await importCandidates(candidates);
    await registerImported(report.workspace);
    return importedInfo(report.workspace, {
      skippedTotal: report.skippedTotal,
      truncated: report.truncated,
    });
  },

  async listImported() {
    return Promise.all(listImportedWorkspaces().map((ws) => importedInfo(ws)));
  },

  async changedFiles(workspaceId) {
    const ws = getImportedWorkspace(workspaceId);
    if (!ws) throw new Error('That imported copy is no longer available.');
    return (await ws.changedFiles()).map((c) => ({ path: c.path, content: c.content }));
  },

  async exportChangedZip(workspaceId) {
    const ws = getImportedWorkspace(workspaceId);
    if (!ws) throw new Error('That imported copy is no longer available.');
    return ws.exportChangedZip();
  },

  async removeImported(workspaceId) {
    const ws = imported.get(workspaceId);
    if (ws) ws.revoke();
    imported.delete(workspaceId);
    tier1ProposalQueue.clearWorkspace(workspaceId);
    const root = await getOpfsRoot().catch(() => null);
    if (root) await deleteImportedFromOpfs(root, workspaceId).catch(() => undefined);
    ensureTier1RelayAttached();
  },

  restorePersisted() {
    // Once per session: panel re-mounts reuse the same outcome.
    restoreStarted ??= (async (): Promise<RestoreOutcome> => {
      const outcome: RestoreOutcome = { ready: [], needsReconnect: [], staleRemoved: [], imported: [] };
      if (typeof window === 'undefined') return outcome;
      try {
        const report = await restoreStoredGrants(store());
        for (const record of report.ready) {
          if (!workspaces.has(record.id)) {
            workspaces.set(
              record.id,
              createWorkspace({ root: record.handle, mode: record.mode, id: record.id, name: record.name }),
            );
          }
          outcome.ready.push({ id: record.id, name: record.name, mode: record.mode });
        }
        for (const record of report.needsReconnect) {
          pendingReconnect.set(record.id, record);
          outcome.needsReconnect.push({ id: record.id, name: record.name, mode: record.mode });
        }
        outcome.staleRemoved = report.staleRemoved.map((s) => ({ name: s.name, reason: s.reason }));
      } catch {
        /* IDB blocked: no stored grants claimed */
      }
      try {
        const root = await getOpfsRoot();
        if (root) {
          for (const ws of await loadImportedFromOpfs(root)) {
            if (!imported.has(ws.id)) imported.set(ws.id, ws);
            outcome.imported.push(await importedInfo(imported.get(ws.id) as ImportedWorkspace));
          }
        }
      } catch {
        /* OPFS unavailable: copies stay session-only, labelled */
      }
      if (outcome.ready.length > 0 || outcome.imported.length > 0) ensureTier1RelayAttached();
      return outcome;
    })();
    return restoreStarted;
  },

  async reconnectStored(id) {
    const record = pendingReconnect.get(id);
    if (!record) throw new Error('That stored folder is no longer waiting to reconnect.');
    // Called from the Reconnect click: the gesture requestPermission needs.
    const state = await reconnectGrant(record);
    if (state !== 'granted' && state !== 'unknown') {
      if (state === 'denied') {
        pendingReconnect.delete(id);
        await store().delete(id).catch(() => undefined);
      }
      throw new Error(
        state === 'denied'
          ? `The browser denied access to “${record.name}”, so the stored grant was forgotten. Grant the folder again to use it.`
          : `Reconnecting “${record.name}” did not complete (${state}). Try again, or grant the folder fresh.`,
      );
    }
    pendingReconnect.delete(id);
    const ws = createWorkspace({ root: record.handle, mode: record.mode, id: record.id, name: record.handle.name || record.name });
    workspaces.set(ws.id, ws);
    await store()
      .put({ ...record, lastSeenAt: Date.now() })
      .catch(() => undefined);
    ensureTier1RelayAttached();
    return { id: ws.id, name: ws.name, mode: ws.mode };
  },

  async forgetStored(id) {
    pendingReconnect.delete(id);
    await store().delete(id).catch(() => undefined);
  },

  activityLines() {
    const lines: string[] = [];
    const collect = (name: string, label: string, entries: readonly { ts: number; op: string; path: string | null; ok: boolean; code: string | null }[]) => {
      for (const entry of entries) {
        const when = new Date(entry.ts).toLocaleTimeString();
        const what = entry.path ? `${entry.op} ${entry.path}` : entry.op;
        lines.push(
          `${when} · ${name} · ${what}${entry.ok ? '' : ` — refused (${entry.code ?? 'error'})`} · ${label}`,
        );
      }
    };
    for (const ws of workspaces.values()) collect(ws.name, 'client receipt, unsigned', ws.activity());
    for (const ws of imported.values()) {
      collect(`${ws.name} (imported copy)`, 'client receipt, unsigned, tier 0.5 copy', ws.activity());
    }
    return lines;
  },
};
