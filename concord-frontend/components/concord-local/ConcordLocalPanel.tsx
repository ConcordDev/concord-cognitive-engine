'use client';

/**
 * ConcordLocalPanel — Settings → Local files (Tier 1 browser folder grant).
 *
 * What this surface honestly is (DESIGN §7, Phase 0):
 * - Chrome/Edge desktop: grant a folder, pick a mode (default
 *   read+propose), approve diffs, revoke instantly. Permission is
 *   per browser session; nothing outside the folder is visible;
 *   no commands can run.
 * - Every other browser, and phones: no folder grant exists, so the
 *   panel says so plainly and offers the Tier 0 upload-copies path.
 * - Every grant / revoke / mode change / upload / diff decision the
 *   user makes here lands in the activity log below.
 *
 * Filesystem access goes through the ConcordLocalCore seam
 * (./core-seam.ts) so Lane A's core lib can replace the default
 * browser adapter without touching this UI. Pending diffs arrive via
 * props from chat/agent integration; with none queued the panel shows
 * an honest empty state, never sample data.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DiffApprovalCard from './DiffApprovalCard';
import DevicesSection from './DevicesSection';
import ApprovalsSection from './ApprovalsSection';
import PacksSection from './PacksSection';
import OrgsSection from './OrgsSection';
import InstitutionPolicyBanner from './InstitutionPolicyBanner';
import HelpSection, { FOCUS_RING } from './HelpSection';
import { t } from './i18n';
import { buildDiagnostics, diagnosticsFilename } from './diagnostics';
import { browserCoreAdapter, browserSupportsFolderGrant, type ConcordLocalCore } from './core-seam';
import { tier1ProposalQueue } from '@/lib/local-fs';
import {
  BROWSER_LIMITS,
  DEFAULT_GRANT_MODE,
  MODE_OPTIONS,
  TIER1_TOOLS,
  clampModeToPolicy,
  decideDiff,
  detectCapability,
  fetchDevices,
  fetchInstitutionPolicy,
  modeAllowedByPolicy,
  modeLabel,
  summarizeImport,
  summarizeUploads,
  type ActivityEntry,
  type ActivityKind,
  type GrantMode,
  type ImportedWorkspaceInfo,
  type InstitutionPolicy,
  type PendingDiff,
  type StoredGrantInfo,
  type UploadedCopy,
  type WorkspaceGrant,
} from './model';

export interface ConcordLocalPanelProps {
  /** Core lib implementation; defaults to the thin browser adapter. */
  core?: ConcordLocalCore;
  /** Diffs proposed by chat/agents, awaiting approval. */
  initialDiffs?: PendingDiff[];
  /** Grants already held this session (e.g. restored by the core lib). */
  initialGrants?: WorkspaceGrant[];
}

const ACTIVITY_KEY = 'concord-local:tier1:activity';
const MAX_ACTIVITY = 200;

function loadActivity(): ActivityEntry[] {
  try {
    const raw = window.localStorage.getItem(ACTIVITY_KEY);
    const parsed = raw ? (JSON.parse(raw) as ActivityEntry[]) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ACTIVITY) : [];
  } catch {
    return [];
  }
}

let activitySeq = 0;

/** Save bytes/text as a browser download (the Tier 0.5 export path). */
function downloadFile(filename: string, content: string | Uint8Array, type: string): void {
  const blob = new Blob([content as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ConcordLocalPanel({
  core = browserCoreAdapter,
  initialDiffs = [],
  initialGrants = [],
}: ConcordLocalPanelProps) {
  const [grants, setGrants] = useState<WorkspaceGrant[]>(initialGrants);
  const [diffs, setDiffs] = useState<PendingDiff[]>(initialDiffs);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [uploads, setUploads] = useState<UploadedCopy[]>([]);
  const [importedList, setImportedList] = useState<ImportedWorkspaceInfo[]>([]);
  const [storedGrants, setStoredGrants] = useState<StoredGrantInfo[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [pendingMode, setPendingMode] = useState<GrantMode>(DEFAULT_GRANT_MODE);
  const [busy, setBusy] = useState(false);
  const [coreActivity, setCoreActivity] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [policy, setPolicy] = useState<InstitutionPolicy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [folderInput, setFolderInput] = useState<HTMLInputElement | null>(null);

  // Capability is read after mount: SSR/first paint must not claim a
  // grant button the browser cannot honour.
  const [capability, setCapability] = useState<ReturnType<typeof detectCapability> | null>(null);
  useEffect(() => {
    setCapability(
      detectCapability({
        hasShowDirectoryPicker: browserSupportsFolderGrant(),
        isSecureContext: window.isSecureContext,
        coarsePointer: window.matchMedia?.('(pointer: coarse)').matches ?? false,
        viewportWidth: window.innerWidth,
      }),
    );
    setActivity(loadActivity());
    // Institution (schools) caps, if this instance has any. Absent
    // route/policy = personal instance: no banner, no caps.
    void fetchInstitutionPolicy((...args: Parameters<typeof fetch>) => fetch(...args)).then(
      (loaded) => {
        setPolicy(loaded);
        if (loaded) setPendingMode((m) => clampModeToPolicy(m, loaded));
      },
    );
    // Grants made earlier this SPA session (panel re-mount) are still
    // live in the core; show them instead of claiming none exist.
    const live = core.listGrants?.() ?? [];
    if (live.length > 0) {
      setGrants((prev) => {
        const known = new Set(prev.map((g) => g.id));
        return [
          ...prev,
          ...live
            .filter((g) => !known.has(g.id))
            .map((g) => ({ ...g, grantedAt: Date.now(), source: 'folder-grant' as const })),
        ];
      });
    }
    // Restore remembered grants (IndexedDB handles) + imported copies
    // (OPFS). Permission is re-asked by the browser: ready grants go
    // live, prompt-state grants wait for the Reconnect click, stale
    // records were already deleted by the core and are logged here.
    void core.restorePersisted?.().then((outcome) => {
      if (outcome.ready.length > 0) {
        setGrants((prev) => {
          const known = new Set(prev.map((g) => g.id));
          return [
            ...prev,
            ...outcome.ready
              .filter((g) => !known.has(g.id))
              .map((g) => ({ ...g, grantedAt: Date.now(), source: 'folder-grant' as const })),
          ];
        });
      }
      if (outcome.needsReconnect.length > 0) setStoredGrants(outcome.needsReconnect);
      if (outcome.imported.length > 0) setImportedList(outcome.imported);
      for (const stale of outcome.staleRemoved) {
        log('forget', `Forgot stored folder${stale.name ? ` “${stale.name}”` : ''} — ${stale.reason}.`);
      }
      if (outcome.ready.length > 0 || outcome.imported.length > 0) refreshCoreActivity();
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const log = useCallback((kind: ActivityKind, detail: string) => {
    const entry: ActivityEntry = {
      id: `act_${Date.now().toString(36)}_${(activitySeq++).toString(36)}`,
      ts: Date.now(),
      kind,
      detail,
    };
    setActivity((prev) => {
      const next = [entry, ...prev].slice(0, MAX_ACTIVITY);
      try {
        window.localStorage.setItem(ACTIVITY_KEY, JSON.stringify(next));
      } catch {
        /* log stays in memory; never block the action on storage */
      }
      return next;
    });
  }, []);

  const refreshCoreActivity = useCallback(() => {
    try {
      setCoreActivity(core.activityLines?.() ?? []);
    } catch {
      /* receipts are display-only; never block the action */
    }
  }, [core]);

  // Chat/agent proposals relayed into the queue feed this diff list.
  useEffect(() => {
    const syncQueue = (items: ReturnType<typeof tier1ProposalQueue.list>) => {
      setDiffs((prev) => {
        const queuedIds = new Set(items.map((i) => i.id));
        const kept = prev.filter((d) => !d.id.startsWith('prop_') || queuedIds.has(d.id));
        const known = new Set(kept.map((d) => d.id));
        return [...kept, ...items.filter((i) => !known.has(i.id))];
      });
      refreshCoreActivity();
    };
    syncQueue(tier1ProposalQueue.list());
    return tier1ProposalQueue.subscribe(syncQueue);
  }, [refreshCoreActivity]);

  const grantFolder = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const granted = await core.requestFolderGrant(pendingMode);
      if (!granted) {
        setNotice('No folder granted — the picker was cancelled or is unavailable in this browser.');
        return;
      }
      const grant: WorkspaceGrant = {
        id: granted.id,
        name: granted.name,
        mode: pendingMode,
        grantedAt: Date.now(),
        source: 'folder-grant',
      };
      setGrants((prev) => [...prev, grant]);
      log('grant', `Granted folder “${grant.name}” — ${modeLabel(grant.mode)} (this browser session).`);
      setNotice(
        `“${grant.name}” granted as ${modeLabel(grant.mode).toLowerCase()}. Concord can now work in that folder until you revoke it or close this session.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Folder grant failed.');
    } finally {
      setBusy(false);
      refreshCoreActivity();
    }
  }, [core, pendingMode, log, refreshCoreActivity]);

  const revoke = useCallback(
    async (grant: WorkspaceGrant) => {
      setBusy(true);
      setError(null);
      try {
        await core.revokeGrant(grant.id);
        setGrants((prev) => prev.filter((g) => g.id !== grant.id));
        setDiffs((prev) => prev.filter((d) => d.workspaceId !== grant.id));
        log('revoke', `Revoked folder “${grant.name}”. Concord can no longer see it.`);
        setNotice(`“${grant.name}” revoked. Concord can no longer see that folder.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Revoke failed.');
      } finally {
        setBusy(false);
        refreshCoreActivity();
      }
    },
    [core, log, refreshCoreActivity],
  );

  const changeMode = useCallback(
    async (grant: WorkspaceGrant, mode: GrantMode) => {
      try {
        await core.setMode?.(grant.id, mode);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Mode change failed.');
        return;
      }
      setGrants((prev) => prev.map((g) => (g.id === grant.id ? { ...g, mode } : g)));
      // Core rule: a mode change drops outstanding proposals made under
      // the old mode, so the queued diffs for this folder go too.
      setDiffs((prev) => prev.filter((d) => d.workspaceId !== grant.id));
      log('mode-change', `“${grant.name}” mode changed to ${modeLabel(mode)}. Pending diffs for it were dropped.`);
      refreshCoreActivity();
      if (mode === 'read+write' && grant.mode !== 'read+write') {
        setNotice(
          `“${grant.name}” can now apply changes you approve. If the browser only granted read permission, it will ask again before the first write.`,
        );
      }
    },
    [core, log, refreshCoreActivity],
  );

  const refreshImported = useCallback(async () => {
    try {
      const list = await core.listImported?.();
      if (list) setImportedList(list);
    } catch {
      /* display-only refresh */
    }
  }, [core]);

  const decide = useCallback(
    async (diff: PendingDiff, decision: 'approved' | 'rejected') => {
      const grant = grants.find((g) => g.id === diff.workspaceId);
      const copy = importedList.find((w) => w.id === diff.workspaceId);
      const mode = grant?.mode ?? 'read+propose';
      const verdict = decideDiff(mode, decision);
      setBusy(true);
      setError(null);
      try {
        if (copy && decision === 'approved') {
          // Tier 0.5: applies to the copy only; export saves it.
          await core.applyApprovedWrite(diff.workspaceId, diff);
          log('diff-approved', `Approved ${diff.path} on the imported copy of “${copy.name}”. Original untouched — export changed files to save.`);
          setNotice(`Applied ${diff.path} to the copy. Download the changed files below to save them over your originals.`);
          await refreshImported();
        } else if (verdict.apply) {
          await core.applyApprovedWrite(diff.workspaceId, diff);
          log('diff-approved', `Approved and applied ${diff.path} in “${grant?.name ?? 'folder'}”.`);
          setNotice(`Applied ${diff.path}.`);
        } else if (decision === 'approved') {
          log('diff-approved', `Approved ${diff.path} (not written — ${modeLabel(mode)}).`);
          setNotice(verdict.reason);
        } else {
          log('diff-rejected', `Rejected proposed change to ${diff.path}. Nothing was written.`);
          setNotice(verdict.reason);
        }
        setDiffs((prev) => prev.filter((d) => d.id !== diff.id));
        tier1ProposalQueue.remove(diff.id);
      } catch (e) {
        // Write failed: keep the diff queued so the user can retry or reject.
        setError(e instanceof Error ? e.message : `Could not apply ${diff.path}.`);
      } finally {
        setBusy(false);
        refreshCoreActivity();
      }
    },
    [core, grants, importedList, log, refreshCoreActivity, refreshImported],
  );

  const onImport = useCallback(
    async (run: () => Promise<ImportedWorkspaceInfo | undefined>) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const info = await run();
        if (!info) return;
        setImportedList((prev) => [...prev.filter((w) => w.id !== info.id), info]);
        log('import', summarizeImport(info));
        setNotice(summarizeImport(info));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Folder import failed.');
      } finally {
        setBusy(false);
        refreshCoreActivity();
      }
    },
    [log, refreshCoreActivity],
  );

  const reconnect = useCallback(
    async (stored: StoredGrantInfo) => {
      setBusy(true);
      setError(null);
      try {
        const granted = await core.reconnectStored?.(stored.id);
        if (!granted) return;
        setStoredGrants((prev) => prev.filter((g) => g.id !== stored.id));
        setGrants((prev) => [
          ...prev.filter((g) => g.id !== granted.id),
          { ...granted, grantedAt: Date.now(), source: 'folder-grant' as const },
        ]);
        log('reconnect', `Reconnected folder “${granted.name}” — ${modeLabel(granted.mode)}.`);
        setNotice(`“${granted.name}” reconnected as ${modeLabel(granted.mode).toLowerCase()}.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Reconnect failed.');
        // A denied grant was forgotten by the core; drop it here too.
        if (e instanceof Error && /denied|forgotten/.test(e.message)) {
          setStoredGrants((prev) => prev.filter((g) => g.id !== stored.id));
        }
      } finally {
        setBusy(false);
        refreshCoreActivity();
      }
    },
    [core, log, refreshCoreActivity],
  );

  const forgetStored = useCallback(
    async (stored: StoredGrantInfo) => {
      await core.forgetStored?.(stored.id).catch(() => undefined);
      setStoredGrants((prev) => prev.filter((g) => g.id !== stored.id));
      log('forget', `Forgot stored folder “${stored.name}”. Grant it again any time.`);
    },
    [core, log],
  );

  const exportZip = useCallback(
    async (info: ImportedWorkspaceInfo) => {
      setError(null);
      try {
        const out = await core.exportChangedZip?.(info.id);
        if (!out) return;
        downloadFile(out.filename, out.bytes, 'application/zip');
        log('export', `Exported ${out.files.length} changed file(s) from the copy of “${info.name}” as ${out.filename}.`);
        setNotice(`Downloaded ${out.filename} (${out.files.length} changed file${out.files.length === 1 ? '' : 's'}). Unzip over your originals to save.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Export failed.');
      }
    },
    [core, log],
  );

  const exportOne = useCallback(
    async (info: ImportedWorkspaceInfo, path: string) => {
      setError(null);
      try {
        const changed = await core.changedFiles?.(info.id);
        const file = changed?.find((c) => c.path === path);
        if (!file) throw new Error(`${path} is no longer in the changed set.`);
        downloadFile(path.split('/').pop() ?? path, file.content, 'text/plain;charset=utf-8');
        log('export', `Downloaded changed file ${path} from the copy of “${info.name}”.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Download failed.');
      }
    },
    [core, log],
  );

  const removeImported = useCallback(
    async (info: ImportedWorkspaceInfo) => {
      await core.removeImported?.(info.id).catch(() => undefined);
      setImportedList((prev) => prev.filter((w) => w.id !== info.id));
      setDiffs((prev) => prev.filter((d) => d.workspaceId !== info.id));
      log('revoke', `Removed the imported copy of “${info.name}”. Originals were never touched.`);
      setNotice(`Removed the copy of “${info.name}”.`);
      refreshCoreActivity();
    },
    [core, log, refreshCoreActivity],
  );

  const onUpload = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const copies = Array.from(files).map((f) => ({ name: f.name, size: f.size }));
      setUploads((prev) => [...prev, ...copies]);
      log('upload', summarizeUploads(copies));
      setNotice(summarizeUploads(copies));
    },
    [log],
  );

  // Telemetry-free diagnostics: built locally from an allowlist (see
  // diagnostics.ts), downloaded, sent nowhere. Device status is
  // best-effort — a failed device load exports as "unavailable",
  // never as a fake empty list.
  const downloadDiagnostics = useCallback(async () => {
    setDiagnosticsBusy(true);
    try {
      let devices = null;
      try {
        devices = await fetchDevices((...args: Parameters<typeof fetch>) => fetch(...args));
      } catch {
        devices = null;
      }
      const now = Date.now();
      const snapshot = buildDiagnostics({
        now,
        capability,
        secureContext: window.isSecureContext,
        userAgent: window.navigator.userAgent,
        language: window.navigator.language,
        grants,
        storedGrants,
        imported: importedList,
        devices,
        activity,
        coreActivityCount: coreActivity.length,
        pendingDiffCount: diffs.length,
        institutionPolicyActive: policy !== null,
      });
      downloadFile(diagnosticsFilename(now), JSON.stringify(snapshot, null, 2), 'application/json');
      log('export', 'Downloaded redacted diagnostics JSON (generated locally, sent nowhere).');
      setNotice(t(devices === null ? 'diagnostics.devicesUnavailable' : 'diagnostics.done'));
    } finally {
      setDiagnosticsBusy(false);
    }
  }, [capability, grants, storedGrants, importedList, activity, coreActivity, diffs, policy, log]);

  const grantById = useMemo(() => new Map(grants.map((g) => [g.id, g])), [grants]);

  return (
    // Contrast: dark (default) slate-400 on lattice-elevated (#1a1a24)
    // is 6.7:1, slate-300 11.6:1 — AA for body text; slate-500 (3.6:1)
    // was removed from this surface. The app's light theme flips the
    // lattice surfaces but not these slate utilities, so light mode
    // remaps them here at the root (slate-600 on #f8f8fc is 7.2:1);
    // code/diff blocks stay dark in both themes, with their light text
    // restored by the more specific bg-black rules.
    <div className="concord-local-panel space-y-6 [.light_&_.text-slate-50]:text-slate-900 [.light_&_.text-slate-100]:text-slate-900 [.light_&_.text-slate-200]:text-slate-800 [.light_&_.text-slate-300]:text-slate-700 [.light_&_.text-slate-400]:text-slate-600 [.light_&_.text-cyan-100]:text-cyan-900 [.light_&_.text-cyan-200]:text-cyan-800 [.light_&_.text-amber-100]:text-amber-900 [.light_&_.text-amber-200]:text-amber-800 [.light_&_.text-amber-300]:text-amber-800 [.light_&_.text-rose-100]:text-rose-900 [.light_&_.text-rose-200]:text-rose-800 [.light_&_.text-rose-300]:text-rose-800 [.light_&_.text-emerald-200]:text-emerald-800 [.light_&_.text-emerald-300]:text-emerald-800 [.light_&_.bg-black\/40]:bg-slate-900 [.light_&_.bg-black\/40_.text-cyan-100]:text-cyan-100 [.light_&_.bg-black\/40_.text-slate-400]:text-slate-400 [.light_&_.bg-black\/40_.text-emerald-100]:text-emerald-100 [.light_&_.bg-black\/40_.text-emerald-200]:text-emerald-200 [.light_&_.bg-black\/40_.text-rose-100]:text-rose-100 [.light_&_.bg-black\/40_.text-rose-200]:text-rose-200">
      {/* Honest capability headline */}
      <section aria-label="What folder access means here" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h2 className="text-base font-semibold text-slate-100">{t('panel.title')}</h2>
        <p className="mt-1 text-sm text-slate-300">
          {capability ? capability.headline : t('panel.checkingBrowser')}
        </p>
        <ul className="mt-3 space-y-1 text-sm text-slate-400">
          {BROWSER_LIMITS.map((line) => (
            <li key={line}>• {line}</li>
          ))}
          <li>• {t('panel.defaultModeNote')}</li>
          <li>• {t('panel.companionNote')}</li>
        </ul>
      </section>

      <InstitutionPolicyBanner policy={policy} />

      {notice && (
        <p role="status" aria-live="polite" aria-atomic="true" className="rounded-lg border border-neon-cyan/40 bg-neon-cyan/10 px-3 py-2 text-sm text-cyan-100">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" aria-live="assertive" aria-atomic="true" className="rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
          {error}
        </p>
      )}

      {/* Grant flow */}
      {capability?.supported ? (
        <section aria-label="Grant a folder" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
          <h3 className="text-sm font-semibold text-slate-100">{t('panel.grant.heading')}</h3>
          <fieldset className="mt-3">
            <legend className="text-sm text-slate-300">{t('panel.grant.legend')}</legend>
            <div className="mt-2 space-y-2">
              {MODE_OPTIONS.map((option) => {
                const capped = !modeAllowedByPolicy(option.mode, policy);
                return (
                <label
                  key={option.mode}
                  className={`flex min-h-[44px] items-start gap-3 rounded-lg border px-3 py-2.5 ${capped ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${
                    pendingMode === option.mode
                      ? 'border-neon-cyan/50 bg-neon-cyan/10'
                      : 'border-lattice-border hover:bg-neon-cyan/5'
                  } ${FOCUS_RING}`}
                >
                  <input
                    type="radio"
                    name="concord-local-mode"
                    value={option.mode}
                    checked={pendingMode === option.mode}
                    disabled={capped}
                    onChange={() => setPendingMode(option.mode)}
                    className={`mt-1 h-4 w-4 shrink-0 ${FOCUS_RING}`}
                  />
                  <span>
                    <span className="block text-sm font-medium text-slate-100">
                      {option.label}
                      {option.mode === DEFAULT_GRANT_MODE && (
                        <span className="ml-2 rounded-full border border-neon-cyan/40 px-2 py-0.5 text-xs text-cyan-200">
                          {t('panel.grant.defaultBadge')}
                        </span>
                      )}
                      {capped && policy && (
                        <span className="ml-2 rounded-full border border-amber-400/50 px-2 py-0.5 text-xs text-amber-200">
                          {t('panel.grant.disabledBy', { institution: policy.institutionName })}
                        </span>
                      )}
                    </span>
                    <span className="block text-sm text-slate-400">{option.detail}</span>
                  </span>
                </label>
                );
              })}
            </div>
          </fieldset>
          <button
            type="button"
            disabled={busy}
            onClick={grantFolder}
            className={`mt-4 min-h-[44px] w-full rounded-lg bg-neon-cyan/20 px-4 text-sm font-medium text-cyan-100 ring-1 ring-neon-cyan/40 transition hover:bg-neon-cyan/30 disabled:opacity-50 sm:w-auto ${FOCUS_RING}`}
          >
            {t('panel.grant.choose')}
          </button>
          <p className="mt-2 text-sm text-slate-400">
            {t('panel.grant.explainer')}
          </p>
        </section>
      ) : capability ? (
        <section aria-label="Folder grants unavailable" className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-4">
          <h3 className="text-sm font-semibold text-amber-100">
            {capability.phoneLike ? 'Folder grants are a desktop-browser feature' : 'Folder grants are unavailable in this browser'}
          </h3>
          <p className="mt-1 text-sm text-slate-300">
            {capability.phoneLike
              ? 'This device cannot grant a live folder to a website — no browser here can, and Concord will not pretend otherwise. Import a folder copy below to read and propose changes on copies, and grant folders from desktop Chrome or Edge when you want Concord on the real files. Approvals from a paired device can be decided right here on this phone, below.'
              : 'Live folder grants need Chrome or Edge on desktop over HTTPS — this browser does not offer them, so that option is unavailable here (not hidden, not faked). Import a folder copy below instead: Concord works on the copies, originals stay untouched, and changed files come back as downloads.'}
          </p>
        </section>
      ) : null}

      {/* Remembered grants waiting on the permission click */}
      {storedGrants.length > 0 && (
        <section aria-label="Reconnect remembered folders" className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-4">
          <h3 className="text-sm font-semibold text-amber-100">Reconnect remembered folders</h3>
          <p className="mt-1 text-sm text-slate-300">
            You granted these before and Concord remembered them on this device, but the browser
            re-asks permission every visit. Nothing is readable until you reconnect — the click
            is what lets the browser ask.
          </p>
          <ul className="mt-3 space-y-3">
            {storedGrants.map((stored) => (
              <li key={stored.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-lattice-border bg-lattice-surface/50 p-3">
                <p className="min-w-0 break-all text-sm font-medium text-slate-100">
                  {stored.name}
                  <span className="ml-2 text-xs font-normal text-slate-400">{modeLabel(stored.mode)} · not connected yet</span>
                </p>
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Reconnect folder ${stored.name}`}
                    onClick={() => reconnect(stored)}
                    className={`min-h-[44px] rounded-lg bg-neon-cyan/20 px-3 text-sm font-medium text-cyan-100 ring-1 ring-neon-cyan/40 transition hover:bg-neon-cyan/30 disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    Reconnect folder
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Forget stored folder ${stored.name}`}
                    onClick={() => forgetStored(stored)}
                    className={`min-h-[44px] rounded-lg border border-lattice-border px-3 text-sm font-medium text-slate-300 transition hover:bg-rose-500/10 disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    Forget
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Granted workspaces */}
      <section aria-label="Granted folders" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 className="text-sm font-semibold text-slate-100">{t('panel.granted.heading')}</h3>
        {grants.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">
            {importedList.length > 0
              ? t('panel.granted.noneCopiesOnly')
              : t('panel.granted.none')}
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {grants.map((grant) => (
              <li key={grant.id} className="rounded-lg border border-lattice-border bg-lattice-surface/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-all text-sm font-medium text-slate-100">
                    {grant.name}
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      granted {new Date(grant.grantedAt).toLocaleTimeString()} · live folder, remembered on this device
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t('panel.granted.revokeNamed', { name: grant.name })}
                    onClick={() => revoke(grant)}
                    className={`min-h-[44px] rounded-lg border border-rose-400/50 px-3 text-sm font-medium text-rose-200 transition hover:bg-rose-500/10 disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    {t('panel.granted.revoke')}
                  </button>
                </div>
                <label className="mt-2 block text-sm text-slate-300">
                  {t('panel.granted.mode')}
                  <select
                    aria-label={t('panel.granted.modeFor', { name: grant.name })}
                    value={grant.mode}
                    onChange={(e) => changeMode(grant, e.target.value as GrantMode)}
                    className={`mt-1 block min-h-[44px] w-full rounded-lg border border-lattice-border bg-lattice-elevated px-3 text-sm text-slate-100 sm:w-80 ${FOCUS_RING}`}
                  >
                    {MODE_OPTIONS.map((o) => (
                      <option key={o.mode} value={o.mode} disabled={!modeAllowedByPolicy(o.mode, policy)}>
                        {o.label}
                        {!modeAllowedByPolicy(o.mode, policy) && policy
                          ? ` (disabled by ${policy.institutionName})`
                          : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Tier 2 paired devices */}
      <DevicesSection />

      {/* Phone/web approvals for paired devices */}
      <ApprovalsSection />

      <PacksSection />

      <OrgsSection />

      {/* Pending diff approvals */}
      <section aria-label="Pending changes" className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">
          {diffs.length > 0 ? t('panel.pending.headingCount', { count: diffs.length }) : t('panel.pending.heading')}
        </h3>
        {diffs.length === 0 ? (
          <p className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4 text-sm text-slate-400">
            {t('panel.pending.none')}
          </p>
        ) : (
          diffs.map((diff) => {
            const grant = grantById.get(diff.workspaceId);
            const copy = importedList.find((w) => w.id === diff.workspaceId);
            return (
              <DiffApprovalCard
                key={diff.id}
                diff={diff}
                workspaceName={copy ? `${copy.name} (imported copy)` : grant?.name ?? 'a folder no longer granted'}
                mode={grant?.mode ?? 'read+propose'}
                copyWorkspace={Boolean(copy)}
                busy={busy}
                onApprove={(d) => decide(d, 'approved')}
                onReject={(d) => decide(d, 'rejected')}
              />
            );
          })
        )}
      </section>

      {/* Upload fallback — always available, primary when grants are not */}
      <section aria-label="Files to upload as copies" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 className="text-sm font-semibold text-slate-100">
          {capability && !capability.supported ? 'Upload file copies' : 'Or upload file copies'}
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          Copies only: Concord works on what you upload, edits never touch your originals, and
          saving a result means downloading it.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label="Files to upload as copies"
          className="sr-only"
          onChange={(e) => {
            onUpload(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className={`mt-3 min-h-[44px] w-full rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 sm:w-auto ${FOCUS_RING}`}
        >
          Choose files to upload…
        </button>
        {uploads.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-slate-300">
            {uploads.map((u, i) => (
              <li key={`${u.name}-${i}`} className="break-all">
                {u.name} <span className="text-slate-400">({Math.max(1, Math.round(u.size / 1024))} KB, copy)</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Tier 0.5 imported copies — every browser, labelled copies */}
      <section
        aria-label="Import a folder as copies"
        className={`rounded-xl border p-4 ${dragOver ? 'border-neon-cyan/60 bg-neon-cyan/10' : 'border-lattice-border bg-lattice-elevated/40'}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dt = e.dataTransfer;
          void onImport(() => core.importDrop?.(dt) as Promise<ImportedWorkspaceInfo>);
        }}
      >
        <h3 className="text-sm font-semibold text-slate-100">
          {capability && !capability.supported
            ? 'Import a folder as copies'
            : 'Or import a folder as copies'}
          <span className="ml-2 rounded-full border border-amber-400/50 px-2 py-0.5 text-xs font-normal text-amber-200">
            copies — not live
          </span>
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          Works in Safari, Firefox, and on phones, where live grants do not exist. Pick or drop a
          folder and Concord reads the copies and proposes diffs; approving applies to the copy,
          and saving means downloading the changed files. Your originals are never touched, and
          secret-shaped files (.env, keys, credentials) are skipped unread.
        </p>
        <input
          ref={(el) => {
            setFolderInput(el);
            // webkitdirectory is the folder-pick attribute every
            // browser honours; React has no typed prop for it.
            el?.setAttribute('webkitdirectory', '');
            el?.setAttribute('directory', '');
          }}
          type="file"
          multiple
          aria-label="Folder to import as copies"
          className="sr-only"
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) {
              void onImport(() => core.importFiles?.(files) as Promise<ImportedWorkspaceInfo>);
            }
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => folderInput?.click()}
          className={`mt-3 min-h-[44px] w-full rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 sm:w-auto ${FOCUS_RING}`}
        >
          Import a folder…
        </button>
        <p className="mt-2 text-sm text-slate-400">…or drag a folder onto this box.</p>
        {importedList.length > 0 && (
          <ul className="mt-3 space-y-3">
            {importedList.map((info) => (
              <li key={info.id} className="rounded-lg border border-lattice-border bg-lattice-surface/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-all text-sm font-medium text-slate-100">
                    {info.name}
                    <span className="ml-2 rounded-full border border-amber-400/50 px-2 py-0.5 text-xs font-normal text-amber-200">
                      imported copy
                    </span>
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      {info.fileCount} files ·{' '}
                      {info.persistence === 'opfs'
                        ? 'saved in this browser’s storage'
                        : 'this session only'}
                      {info.changedFiles.length > 0
                        ? ` · ${info.changedFiles.length} changed, not yet saved to your originals`
                        : ' · no changes yet'}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Remove imported copy of ${info.name}`}
                    onClick={() => removeImported(info)}
                    className={`min-h-[44px] rounded-lg border border-rose-400/50 px-3 text-sm font-medium text-rose-200 transition hover:bg-rose-500/10 disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    Remove copy
                  </button>
                </div>
                {info.changedFiles.length > 0 && (
                  <div className="mt-2 space-y-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => exportZip(info)}
                      className={`min-h-[44px] rounded-lg bg-neon-cyan/20 px-3 text-sm font-medium text-cyan-100 ring-1 ring-neon-cyan/40 transition hover:bg-neon-cyan/30 disabled:opacity-50 ${FOCUS_RING}`}
                    >
                      Download changed files (.zip)
                    </button>
                    <ul className="space-y-1">
                      {info.changedFiles.map((path) => (
                        <li key={path} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 break-all font-mono text-sm text-slate-300">{path}</span>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Download changed file ${path}`}
                        onClick={() => exportOne(info, path)}
                            className={`min-h-[44px] rounded-lg border border-lattice-border px-3 text-sm text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            Download
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Tool scope, stated where the user grants */}
      <section aria-label="What chat and agents can do with local files" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 className="text-sm font-semibold text-slate-100">{t('panel.tools.heading')}</h3>
        <ul className="mt-2 space-y-2 text-sm text-slate-300">
          {TIER1_TOOLS.map((tool) => (
            <li key={tool.name}>
              <span className="font-mono text-slate-100">{tool.name}</span>{' '}
              <span className={tool.live ? 'text-emerald-300' : 'text-amber-300'}>
                {tool.live ? t('panel.tools.live') : t('panel.tools.notLive')}
              </span>
              <span className="block text-slate-400">{tool.scope}</span>
            </li>
          ))}
        </ul>
      </section>

      <HelpSection onDownloadDiagnostics={downloadDiagnostics} diagnosticsBusy={diagnosticsBusy} />

      {/* Activity log */}
      <section aria-label="Activity log" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 className="text-sm font-semibold text-slate-100">{t('panel.activity.heading')}</h3>
        <p className="mt-1 text-sm text-slate-400">
          {t('panel.activity.explainer')}
        </p>
        {activity.length === 0 && coreActivity.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">{t('panel.activity.none')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {activity.map((entry) => (
              <li key={entry.id} className="flex flex-wrap gap-x-3 text-sm">
                <time className="shrink-0 text-slate-400" dateTime={new Date(entry.ts).toISOString()}>
                  {new Date(entry.ts).toLocaleString()}
                </time>
                <span className="min-w-0 text-slate-200">{entry.detail}</span>
              </li>
            ))}
            {coreActivity.map((line, i) => (
              <li key={`core-${i}`} className="flex flex-wrap gap-x-3 text-sm">
                <span className="shrink-0 text-slate-400">core</span>
                <span className="min-w-0 text-slate-300">{line}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
