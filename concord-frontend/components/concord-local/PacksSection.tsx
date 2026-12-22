'use client';

/**
 * PacksSection — Settings → Local files, Workspace Packs + Classroom.
 *
 * Packs are price-0 file trees (money is off; paid packs wait for the
 * fee ruling). Installing a pack or a classroom assignment is
 * propose-only: files are queued into the bound lens workspace for the
 * user's approval, never written directly — the copy says so at every
 * button. Submitting an assignment sends a hash manifest (proof of
 * work), not the student's files. Data analysis honesty lives with
 * the relay (aggregates only, raw rows never leave the device); this
 * section repeats that line where packs carry data templates.
 *
 * Wired to /api/local/packs + /api/local/classroom/assignments (see
 * packs-model.ts). On an older server without those routes, a 404
 * renders an honest "not available on this server yet" state, never a
 * fake empty list. 44px targets, labelled controls, one column at
 * 390px. Integration mounts this; it owns no panel chrome.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { FOCUS_RING } from './HelpSection';
import type { FetchFn } from './model';
import {
  INSTALL_LENSES,
  PRICE_ZERO_MESSAGE,
  PROPOSE_ONLY_COPY,
  PacksUnavailableError,
  fetchAssignments,
  fetchPacks,
  forkPack,
  installAssignment,
  installPack,
  installResultLabel,
  lineageLabel,
  manifestSummary,
  parsePackFilesJson,
  parseSubmitManifestJson,
  priceLabel,
  publishPack,
  submitAssignment,
  type AssignmentRecord,
  type InstallLensId,
  type PackRecord,
} from './packs-model';

export interface PacksSectionProps {
  /** Injectable for tests; defaults to same-origin fetch with credentials. */
  fetchFn?: FetchFn;
}

type LoadState = 'loading' | 'ready' | 'unavailable' | 'error';

const BTN =
  `min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`;
const INPUT =
  `min-h-[44px] w-full min-w-0 rounded-lg border border-lattice-border bg-black/30 px-3 text-sm text-slate-100 ${FOCUS_RING}`;
const LABEL = 'block text-sm font-medium text-slate-200';

export default function PacksSection({ fetchFn }: PacksSectionProps) {
  const doFetch: FetchFn = fetchFn ?? ((...args: Parameters<FetchFn>) => fetch(...args));
  const [packs, setPacks] = useState<PackRecord[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [packsState, setPacksState] = useState<LoadState>('loading');
  const [assignmentsState, setAssignmentsState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lensById, setLensById] = useState<Record<string, InstallLensId>>({});
  const [submitOpenId, setSubmitOpenId] = useState<string | null>(null);
  const [manifestText, setManifestText] = useState('');
  // Publish form
  const [pubName, setPubName] = useState('');
  const [pubVersion, setPubVersion] = useState('0.1.0');
  const [pubDescription, setPubDescription] = useState('');
  const [pubFiles, setPubFiles] = useState('');
  const [publishing, setPublishing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const [packsResult, assignmentsResult] = await Promise.allSettled([
      fetchPacks(doFetch),
      fetchAssignments(doFetch),
    ]);
    if (!mountedRef.current) return;
    if (packsResult.status === 'fulfilled') {
      setPacks(packsResult.value);
      setPacksState('ready');
    } else if (packsResult.reason instanceof PacksUnavailableError) {
      setPacksState('unavailable');
    } else {
      setPacksState('error');
      setLoadError(packsResult.reason instanceof Error ? packsResult.reason.message : 'Could not load packs.');
    }
    if (assignmentsResult.status === 'fulfilled') {
      setAssignments(assignmentsResult.value);
      setAssignmentsState('ready');
    } else if (assignmentsResult.reason instanceof PacksUnavailableError) {
      setAssignmentsState('unavailable');
    } else {
      setAssignmentsState('error');
      setLoadError(
        (prev) => prev ?? (assignmentsResult.reason instanceof Error ? assignmentsResult.reason.message : 'Could not load assignments.'),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const lensFor = (id: string): InstallLensId => lensById[id] ?? 'code';

  const run = useCallback(
    async (id: string, action: () => Promise<string>) => {
      setBusyId(id);
      setActionError(null);
      setNotice(null);
      try {
        const message = await action();
        if (!mountedRef.current) return;
        setNotice(message);
      } catch (e) {
        if (!mountedRef.current) return;
        setActionError(e instanceof Error ? e.message : 'That did not work. Nothing was written.');
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [],
  );

  const onFork = (pack: PackRecord) =>
    run(`fork:${pack.id}`, async () => {
      const forked = await forkPack(doFetch, pack.id);
      if (forked && mountedRef.current) setPacks((prev) => [forked, ...prev]);
      return forked
        ? `Forked "${pack.name}" as "${forked.name}" (${lineageLabel(forked)}).`
        : `Fork of "${pack.name}" created.`;
    });

  const onInstallPack = (pack: PackRecord) =>
    run(`install:${pack.id}`, async () => {
      const lensId = lensFor(pack.id);
      const result = await installPack(doFetch, pack.id, lensId);
      return installResultLabel(result, lensId);
    });

  const onInstallAssignment = (assignment: AssignmentRecord) =>
    run(`install-assignment:${assignment.id}`, async () => {
      const lensId = lensFor(assignment.id);
      const result = await installAssignment(doFetch, assignment.id, lensId);
      return installResultLabel(result, lensId);
    });

  const onSubmit = (assignment: AssignmentRecord) =>
    run(`submit:${assignment.id}`, async () => {
      const parsed = parseSubmitManifestJson(manifestText);
      if (!parsed.ok) throw new Error(parsed.error);
      await submitAssignment(doFetch, assignment.id, parsed.payload.filesManifest);
      if (mountedRef.current) {
        setSubmitOpenId(null);
        setManifestText('');
      }
      return `Submitted a ${parsed.payload.filesManifest.length}-file hash manifest for "${assignment.title}". Your files stayed on your device.`;
    });

  const onPublish = async () => {
    setPublishing(true);
    setActionError(null);
    setNotice(null);
    try {
      const files = parsePackFilesJson(pubFiles);
      if (!files.ok) throw new Error(files.error);
      const pack = await publishPack(doFetch, {
        name: pubName,
        version: pubVersion,
        description: pubDescription,
        price: 0,
        files: files.files,
      });
      if (!mountedRef.current) return;
      if (pack) setPacks((prev) => [pack, ...prev.filter((p) => p.id !== pack.id)]);
      setPacksState('ready');
      setNotice(`Published "${pubName.trim()}" as a free pack (price 0, money off).`);
      setPubName('');
      setPubDescription('');
      setPubFiles('');
    } catch (e) {
      if (mountedRef.current) {
        setActionError(e instanceof Error ? e.message : 'Publishing failed. Nothing was sent.');
      }
    } finally {
      if (mountedRef.current) setPublishing(false);
    }
  };

  const lensSelect = (id: string, subjectName: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className={LABEL}>Lens to install {subjectName} into</span>
      <select
        aria-label={`Lens to install ${subjectName} into`}
        className={INPUT}
        value={lensFor(id)}
        onChange={(e) => setLensById((prev) => ({ ...prev, [id]: e.target.value as InstallLensId }))}
      >
        {INSTALL_LENSES.map((lens) => (
          <option key={lens.lensId} value={lens.lensId}>
            {lens.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section aria-labelledby="concord-local-packs-heading" className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
      <h2 id="concord-local-packs-heading" className="text-base font-semibold text-slate-100">
        Workspace packs &amp; classroom
      </h2>
      <p className="mt-1 text-sm text-slate-300">
        A pack is a starter file tree for a lens workspace. {PRICE_ZERO_MESSAGE} {PROPOSE_ONLY_COPY}
      </p>
      <p className="mt-1 text-sm text-slate-400">
        Data files in a pack are analysed in place: raw rows never leave your device, only aggregates do.
      </p>

      <div aria-live="polite">
        {notice && (
          <p className="mt-3 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
            {notice}
          </p>
        )}
      </div>
      {actionError && (
        <p role="alert" className="mt-3 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
          {actionError}
        </p>
      )}

      <h3 className="mt-5 text-sm font-semibold text-slate-100">Packs</h3>
      {packsState === 'loading' && <p className="mt-2 text-sm text-slate-400">Loading packs…</p>}
      {packsState === 'unavailable' && (
        <p className="mt-2 text-sm text-slate-400">
          Packs are not available on this server yet. Your granted folders still work; nothing was installed.
        </p>
      )}
      {packsState === 'error' && (
        <div className="mt-2">
          <p role="alert" className="text-sm text-rose-200">{loadError ?? 'Could not load packs.'}</p>
          <button type="button" className={`${BTN} mt-2 w-full sm:w-auto`} onClick={() => void load()}>
            Retry loading packs
          </button>
        </div>
      )}
      {packsState === 'ready' && packs.length === 0 && (
        <p className="mt-2 text-sm text-slate-400">No packs yet. Publish the first free pack below.</p>
      )}
      {packsState === 'ready' && packs.length > 0 && (
        <ul className="mt-2 flex flex-col gap-3">
          {packs.map((pack) => (
            <li key={pack.id} className="min-w-0 rounded-lg border border-lattice-border bg-lattice-elevated/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-words text-sm font-semibold text-slate-100">{pack.name}</span>
                <span className="rounded-full border border-emerald-400/40 px-2 py-0.5 text-xs font-medium text-emerald-100">
                  {priceLabel(pack)}
                </span>
                <span className="text-xs text-slate-400">v{pack.version}</span>
                <span className="text-xs text-slate-400">{pack.visibility}</span>
              </div>
              {pack.description && <p className="mt-1 break-words text-sm text-slate-300">{pack.description}</p>}
              <p className="mt-1 text-xs text-slate-400">
                {lineageLabel(pack)} · {manifestSummary(pack.manifest)}
                {pack.lensBindings.length > 0 ? ` · binds ${pack.lensBindings.join(', ')}` : ''}
                {pack.solverChains.length > 0 ? ` · ${pack.solverChains.length} solver chain(s)` : ''}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                {lensSelect(pack.id, pack.name)}
                <button
                  type="button"
                  aria-label={`Install ${pack.name} (propose only)`}
                  className={`${BTN} w-full sm:w-auto`}
                  disabled={busyId !== null}
                  onClick={() => void onInstallPack(pack)}
                >
                  {busyId === `install:${pack.id}` ? 'Proposing…' : 'Install (propose only)'}
                </button>
                <button
                  type="button"
                  aria-label={`Fork ${pack.name}`}
                  className={`${BTN} w-full sm:w-auto`}
                  disabled={busyId !== null}
                  onClick={() => void onFork(pack)}
                >
                  {busyId === `fork:${pack.id}` ? 'Forking…' : 'Fork'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form
        className="mt-5 rounded-lg border border-lattice-border bg-lattice-elevated/60 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void onPublish();
        }}
      >
        <h3 className="text-sm font-semibold text-slate-100">Publish a free pack</h3>
        <p className="mt-1 text-xs text-slate-400">
          Price is fixed at 0 while money is off. Text files only — binary files need the Tier 2 companion.
        </p>
        <div className="mt-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Pack name</span>
            <input
              aria-label="Pack name"
              className={INPUT}
              value={pubName}
              onChange={(e) => setPubName(e.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Version</span>
            <input
              aria-label="Pack version"
              className={INPUT}
              value={pubVersion}
              onChange={(e) => setPubVersion(e.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Description</span>
            <textarea
              aria-label="Pack description"
              className={`${INPUT} min-h-[72px] py-2`}
              value={pubDescription}
              onChange={(e) => setPubDescription(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Files (JSON array of path + content)</span>
            <textarea
              aria-label="Pack files JSON"
              className={`${INPUT} min-h-[120px] py-2 font-mono text-xs`}
              value={pubFiles}
              onChange={(e) => setPubFiles(e.target.value)}
              placeholder='[{"path":"README.md","content":"# Starter\n"}]'
              spellCheck={false}
            />
          </label>
          <button type="submit" className={`${BTN} w-full sm:w-auto`} disabled={publishing}>
            {publishing ? 'Publishing…' : 'Publish free pack (price 0)'}
          </button>
        </div>
      </form>

      <h3 className="mt-5 text-sm font-semibold text-slate-100">Classroom assignments</h3>
      <p className="mt-1 text-sm text-slate-400">
        Install an assignment into your lens workspace (propose only), do the work locally, then submit a hash
        manifest — proof of work. Your files stay on your device.
      </p>
      {assignmentsState === 'loading' && <p className="mt-2 text-sm text-slate-400">Loading assignments…</p>}
      {assignmentsState === 'unavailable' && (
        <p className="mt-2 text-sm text-slate-400">Classroom assignments are not available on this server yet.</p>
      )}
      {assignmentsState === 'error' && (
        <p role="alert" className="mt-2 text-sm text-rose-200">{loadError ?? 'Could not load assignments.'}</p>
      )}
      {assignmentsState === 'ready' && assignments.length === 0 && (
        <p className="mt-2 text-sm text-slate-400">No assignments yet.</p>
      )}
      {assignmentsState === 'ready' && assignments.length > 0 && (
        <ul className="mt-2 flex flex-col gap-3">
          {assignments.map((assignment) => (
            <li key={assignment.id} className="min-w-0 rounded-lg border border-lattice-border bg-lattice-elevated/60 p-3">
              <span className="break-words text-sm font-semibold text-slate-100">{assignment.title}</span>
              {assignment.description && (
                <p className="mt-1 break-words text-sm text-slate-300">{assignment.description}</p>
              )}
              <p className="mt-1 text-xs text-slate-400">
                {assignment.visibility}
                {assignment.dueAt ? ` · due ${assignment.dueAt}` : ''}
                {assignment.manifest ? ` · ${manifestSummary(assignment.manifest)}` : ''}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                {lensSelect(assignment.id, assignment.title)}
                <button
                  type="button"
                  aria-label={`Install assignment ${assignment.title} (propose only)`}
                  className={`${BTN} w-full sm:w-auto`}
                  disabled={busyId !== null}
                  onClick={() => void onInstallAssignment(assignment)}
                >
                  {busyId === `install-assignment:${assignment.id}` ? 'Proposing…' : 'Install (propose only)'}
                </button>
                <button
                  type="button"
                  aria-label={`Submit work for ${assignment.title}`}
                  aria-expanded={submitOpenId === assignment.id}
                  className={`${BTN} w-full sm:w-auto`}
                  disabled={busyId !== null}
                  onClick={() => setSubmitOpenId(submitOpenId === assignment.id ? null : assignment.id)}
                >
                  Submit manifest
                </button>
              </div>
              {submitOpenId === assignment.id && (
                <div className="mt-3 flex flex-col gap-2">
                  <label className="flex flex-col gap-1">
                    <span className={LABEL}>Files manifest for {assignment.title} (JSON, hashes only)</span>
                    <textarea
                      aria-label={`Files manifest for ${assignment.title}`}
                      className={`${INPUT} min-h-[96px] py-2 font-mono text-xs`}
                      value={manifestText}
                      onChange={(e) => setManifestText(e.target.value)}
                      placeholder='[{"path":"main.py","sha256":"…","size":1234}]'
                      spellCheck={false}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={`Send manifest for ${assignment.title}`}
                    className={`${BTN} w-full sm:w-auto`}
                    disabled={busyId !== null}
                    onClick={() => void onSubmit(assignment)}
                  >
                    {busyId === `submit:${assignment.id}` ? 'Submitting…' : 'Send manifest (files stay local)'}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
