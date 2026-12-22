'use client';

/**
 * LensLocalSections — compact in-lens panels over a bound local
 * workspace (NEXT-AUDIT Phase 1: Code real-repo, Writing manuscript;
 * ConKay export-to-local from #2). Each section is the shared
 * WorkspaceBindingPicker plus the smallest functional panel over the
 * lens's server-side local-* actions:
 *
 *   Code    (domain 'code'):             local-status / local-tree /
 *           local-read / local-search / local-propose / local-exec
 *   Writing (domain 'creative-writing'): local-list / local-read /
 *           local-propose
 *   ConKay  (domain 'conkay_design'):    export-local
 *
 * Honesty: tier is labelled from the binding itself (copies are never
 * called live files), propose results are reported as proposals —
 * never as applied writes — and actions the binding's mode/exec does
 * not allow are disabled with the reason, not hidden. Result shapes
 * are rendered defensively: the server lane owns them, this panel
 * shows what came back (files, content, matches, output, refusal)
 * without inventing fields.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { FOCUS_RING } from './HelpSection';
import WorkspaceBindingPicker from './WorkspaceBindingPicker';
import { tierLabel, type WorkspaceBinding } from './binding-model';
import type { FetchFn } from './model';

export type LensRunFn = (
  domain: string,
  action: string,
  input?: Record<string, unknown>,
) => Promise<{ data: { ok: boolean; result: unknown; error: string | null; message?: string | null } }>;

const defaultRun: LensRunFn = (domain, action, input = {}) => lensRun(domain, action, input);

interface SectionProps {
  fetchFn?: FetchFn;
  runFn?: LensRunFn;
}

const BTN =
  `min-h-[44px] rounded-lg border border-lattice-border px-3 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`;
const INPUT =
  `min-h-[44px] w-full min-w-0 rounded-lg border border-lattice-border bg-lattice-surface px-3 text-sm text-slate-100 ${FOCUS_RING}`;
const LIGHT_OVERRIDES =
  '[.light_&_.text-slate-100]:text-slate-900 [.light_&_.text-slate-200]:text-slate-800 [.light_&_.text-slate-300]:text-slate-700 [.light_&_.text-slate-400]:text-slate-600 [.light_&_.text-amber-200]:text-amber-800 [.light_&_.text-rose-200]:text-rose-800 [.light_&_.text-cyan-200]:text-cyan-800';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** File paths from whichever list field the server used. */
function resultPaths(result: unknown): string[] {
  const r = asRecord(result);
  for (const key of ['files', 'tree', 'entries', 'paths', 'matches', 'results']) {
    const list = r[key];
    if (!Array.isArray(list)) continue;
    const paths = list
      .map((item) => {
        if (typeof item === 'string') return item;
        const rec = asRecord(item);
        const path = rec.path ?? rec.name ?? rec.file;
        if (typeof path !== 'string') return '';
        const line = typeof rec.line === 'number' ? `:${rec.line}` : '';
        const text = typeof rec.text === 'string' ? ` — ${rec.text}` : '';
        return `${path}${line}${text}`;
      })
      .filter(Boolean);
    if (paths.length > 0) return paths;
  }
  return [];
}

/** Human summary of a lens-action result; never upgrades propose→applied. */
export function summarizeLocalResult(result: unknown, kind: 'read' | 'propose' | 'exec' | 'export' | 'info'): string {
  const r = asRecord(result);
  const lines: string[] = [];
  const paths = resultPaths(result);
  if (paths.length > 0) lines.push(...paths.slice(0, 200));
  for (const key of ['content', 'text', 'output', 'stdout', 'status', 'summary', 'diff']) {
    const value = r[key];
    if (typeof value === 'string' && value.trim() !== '') lines.push(value);
  }
  if (typeof r.stderr === 'string' && r.stderr.trim() !== '') lines.push(r.stderr);
  if (typeof r.exitCode === 'number') lines.push(`exit code ${r.exitCode}`);
  const proposalId = r.proposalId ?? r.approvalId ?? r.id;
  if (kind === 'propose' || kind === 'export') {
    lines.push(
      typeof proposalId === 'string' && proposalId
        ? `Proposal ${proposalId} is waiting for your approval — nothing has been written yet.`
        : 'Proposed — nothing has been written yet. Approve the exact change in the approval queue to apply it.',
    );
  }
  if (lines.length === 0) {
    lines.push(kind === 'info' ? 'Done. The server returned no detail.' : 'Done.');
  }
  return lines.join('\n');
}

interface PanelState {
  busy: string | null;
  error: string | null;
  output: string;
}

function useLocalPanel(runFn: LensRunFn) {
  const [panel, setPanel] = useState<PanelState>({ busy: null, error: null, output: '' });
  const run = useCallback(
    async (
      label: string,
      domain: string,
      action: string,
      input: Record<string, unknown>,
      kind: Parameters<typeof summarizeLocalResult>[1],
      onResult?: (result: unknown) => void,
    ) => {
      setPanel((p) => ({ ...p, busy: label, error: null }));
      try {
        const { data } = await runFn(domain, action, input);
        if (!data.ok) {
          setPanel({ busy: null, error: data.message || data.error || `${action} was refused.`, output: '' });
          return;
        }
        onResult?.(data.result);
        setPanel({ busy: null, error: null, output: summarizeLocalResult(data.result, kind) });
      } catch (err) {
        setPanel({
          busy: null,
          error: err instanceof Error ? err.message : `${action} failed.`,
          output: '',
        });
      }
    },
    [runFn],
  );
  return { panel, run };
}

function PanelOutput({ panel }: { panel: PanelState }) {
  return (
    <>
      {panel.error && (
        <p role="alert" className="mt-2 break-words text-sm text-rose-200">{panel.error}</p>
      )}
      {panel.output && (
        <pre
          aria-live="polite"
          className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-lattice-border bg-black/40 p-3 text-xs leading-5 text-slate-200"
        >
          {panel.output}
        </pre>
      )}
    </>
  );
}

function BindingGate({ binding, children }: { binding: WorkspaceBinding | null; children: React.ReactNode }) {
  if (!binding) {
    return (
      <p className="mt-2 break-words text-sm text-slate-400">
        Bind a workspace above to use this panel. Until then this lens cannot see any of your files.
      </p>
    );
  }
  return (
    <>
      <p className="mt-2 break-words text-xs text-slate-400">
        Working in {binding.grantName}
        {binding.deviceName ? ` @ ${binding.deviceName}` : ''} · {tierLabel(binding.tier)}
        {binding.tier === 'tier05' ? ' — edits land on the copies, saving means downloading.' : ''}
        {binding.stale ? ' · stale binding — actions will refuse until you rebind a live workspace.' : ''}
      </p>
      {children}
    </>
  );
}


/**
 * Watch invalidation banner: polls the lens's local-changes action
 * (paired-device file watch, path/kind/hash only) and labels content
 * stale when files changed on disk outside Concord. Dismissing
 * advances the seen seq; it never auto-reloads or overwrites.
 */
export function WatchInvalidationBanner({ domain, runFn = defaultRun }: { domain: string; runFn?: LensRunFn }) {
  const [changes, setChanges] = useState<{ seq: number; path: string; kind: string }[]>([]);
  const seenSeq = useRef(0);
  const check = useCallback(async () => {
    try {
      const { data } = await runFn(domain, 'local-changes', { since: seenSeq.current });
      if (!data.ok) return;
      const r = asRecord(data.result);
      const list = Array.isArray(r.invalidations) ? r.invalidations : [];
      const clean = list
        .map((e) => asRecord(e))
        .filter((e) => typeof e.path === 'string')
        .map((e) => ({
          seq: typeof e.seq === 'number' ? e.seq : 0,
          path: e.path as string,
          kind: typeof e.kind === 'string' ? e.kind : 'changed',
        }));
      if (clean.length) setChanges((prev) => [...prev, ...clean].slice(-20));
      if (typeof r.seq === 'number') seenSeq.current = Math.max(seenSeq.current, r.seq);
    } catch { /* watch is a hint channel; silence beats noise */ }
  }, [domain, runFn]);
  useEffect(() => {
    void check();
    const t = setInterval(() => void check(), 15_000);
    return () => clearInterval(t);
  }, [check]);
  if (!changes.length) return null;
  return (
    <div role="status" className="mt-2 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-200" data-testid="watch-invalidation-banner">
      <p className="break-words">
        Changed on disk outside Concord (file watch):{' '}
        {changes.map((c) => `${c.path} (${c.kind})`).join(', ')}.
        Re-read before trusting what this lens shows — nothing was auto-reloaded or overwritten.
      </p>
      <button type="button" className={`${BTN} mt-2`} onClick={() => setChanges([])}>
        Dismiss change notice
      </button>
    </div>
  );
}

// ── Code: real-repo panel ─────────────────────────────────────────────

export function CodeLocalSection({ fetchFn, runFn = defaultRun }: SectionProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [binding, setBinding] = useState<WorkspaceBinding | null>(null);
  const [path, setPath] = useState('');
  const [query, setQuery] = useState('');
  const [content, setContent] = useState('');
  const [command, setCommand] = useState('npm test');
  const { panel, run } = useLocalPanel(runFn);
  const canPropose = binding !== null && binding.mode !== 'read';
  const canRun = binding !== null && binding.exec;

  return (
    <div className={`min-w-0 space-y-3 ${LIGHT_OVERRIDES}`} data-testid="code-local-section">
      <WorkspaceBindingPicker lensId="code" fetchFn={fetchFn} onBindingChange={setBinding} />
      {binding && <WatchInvalidationBanner domain="code" runFn={runFn} />}
      <section aria-labelledby={`code-local-h-${uid}`} className="min-w-0 rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 id={`code-local-h-${uid}`} className="text-sm font-semibold text-slate-100">
          Your real repo
        </h3>
        <BindingGate binding={binding}>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={BTN} disabled={panel.busy !== null}
              onClick={() => void run('status', 'code', 'local-status', {}, 'info')}>
              {panel.busy === 'status' ? 'Checking…' : 'Git status'}
            </button>
            <button type="button" className={BTN} disabled={panel.busy !== null}
              onClick={() => void run('tree', 'code', 'local-tree', {}, 'info')}>
              {panel.busy === 'tree' ? 'Listing…' : 'File tree'}
            </button>
          </div>

          <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <label htmlFor={`code-path-${uid}`} className="sr-only">File path in the bound repo</label>
              <input id={`code-path-${uid}`} className={INPUT} value={path} onChange={(e) => setPath(e.target.value)}
                placeholder="path/to/file.ts" autoComplete="off" />
            </div>
            <button type="button" className={BTN} disabled={panel.busy !== null || !path.trim()}
              onClick={() => void run('read', 'code', 'local-read', { path: path.trim() }, 'read', (result) => {
                const c = asRecord(result).content;
                if (typeof c === 'string') setContent(c);
              })}>
              {panel.busy === 'read' ? 'Reading…' : 'Read file'}
            </button>
          </div>

          <div className="mt-2 flex min-w-0 flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <label htmlFor={`code-query-${uid}`} className="sr-only">Search text in the bound repo</label>
              <input id={`code-query-${uid}`} className={INPUT} value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the repo…" autoComplete="off" />
            </div>
            <button type="button" className={BTN} disabled={panel.busy !== null || !query.trim()}
              onClick={() => void run('search', 'code', 'local-search', { query: query.trim() }, 'info')}>
              {panel.busy === 'search' ? 'Searching…' : 'Search'}
            </button>
          </div>

          <div className="mt-3">
            <label htmlFor={`code-content-${uid}`} className="block text-sm font-medium text-slate-200">
              Proposed content for {path.trim() || 'the file above'}
            </label>
            <textarea id={`code-content-${uid}`} value={content} onChange={(e) => setContent(e.target.value)}
              rows={6} spellCheck={false}
              className={`mt-1 w-full min-w-0 rounded-lg border border-lattice-border bg-lattice-surface p-3 font-mono text-xs leading-5 text-slate-100 ${FOCUS_RING}`} />
            <button type="button" className={`${BTN} mt-2`} disabled={panel.busy !== null || !canPropose || !path.trim()}
              onClick={() => void run('propose', 'code', 'local-propose', { path: path.trim(), content }, 'propose')}>
              {panel.busy === 'propose' ? 'Proposing…' : 'Propose change (not applied)'}
            </button>
            {!canPropose && (
              <p className="mt-1 text-xs text-slate-400">This binding is read-only, so changes cannot be proposed.</p>
            )}
          </div>

          <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <label htmlFor={`code-cmd-${uid}`} className="sr-only">Command to run in the bound repo</label>
              <input id={`code-cmd-${uid}`} className={INPUT} value={command} onChange={(e) => setCommand(e.target.value)}
                autoComplete="off" disabled={!canRun} />
            </div>
            <button type="button" className={BTN} disabled={panel.busy !== null || !canRun || !command.trim()}
              onClick={() => void run('exec', 'code', 'local-exec', { command: command.trim() }, 'exec')}>
              {panel.busy === 'exec' ? 'Running…' : 'Run (needs approval)'}
            </button>
          </div>
          {!canRun && (
            <p className="mt-1 text-xs text-slate-400">
              Commands need a paired-device binding with commands allowed — a browser grant or imported copies cannot run them.
            </p>
          )}
          <PanelOutput panel={panel} />
        </BindingGate>
      </section>
    </div>
  );
}

// ── Writing: manuscript in place ──────────────────────────────────────

export function WritingLocalSection({ fetchFn, runFn = defaultRun }: SectionProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [binding, setBinding] = useState<WorkspaceBinding | null>(null);
  const [path, setPath] = useState('');
  const [content, setContent] = useState('');
  const { panel, run } = useLocalPanel(runFn);
  const canPropose = binding !== null && binding.mode !== 'read';

  return (
    <div className={`min-w-0 space-y-3 ${LIGHT_OVERRIDES}`} data-testid="writing-local-section">
      <WorkspaceBindingPicker lensId="creative-writing" fetchFn={fetchFn} onBindingChange={setBinding} />
      {binding && <WatchInvalidationBanner domain="creative-writing" runFn={runFn} />}
      <section aria-labelledby={`writing-local-h-${uid}`} className="min-w-0 rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 id={`writing-local-h-${uid}`} className="text-sm font-semibold text-slate-100">
          Manuscript files
        </h3>
        <BindingGate binding={binding}>
          <button type="button" className={`${BTN} mt-3`} disabled={panel.busy !== null}
            onClick={() => void run('list', 'creative-writing', 'local-list', {}, 'info')}>
            {panel.busy === 'list' ? 'Listing…' : 'List manuscript files'}
          </button>
          <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <label htmlFor={`writing-path-${uid}`} className="sr-only">Manuscript file path</label>
              <input id={`writing-path-${uid}`} className={INPUT} value={path} onChange={(e) => setPath(e.target.value)}
                placeholder="chapters/chapter-01.md" autoComplete="off" />
            </div>
            <button type="button" className={BTN} disabled={panel.busy !== null || !path.trim()}
              onClick={() => void run('read', 'creative-writing', 'local-read', { path: path.trim() }, 'read', (result) => {
                const c = asRecord(result).content;
                if (typeof c === 'string') setContent(c);
              })}>
              {panel.busy === 'read' ? 'Reading…' : 'Read file'}
            </button>
          </div>
          <div className="mt-3">
            <label htmlFor={`writing-content-${uid}`} className="block text-sm font-medium text-slate-200">
              Proposed text for {path.trim() || 'the file above'}
            </label>
            <textarea id={`writing-content-${uid}`} value={content} onChange={(e) => setContent(e.target.value)}
              rows={6}
              className={`mt-1 w-full min-w-0 rounded-lg border border-lattice-border bg-lattice-surface p-3 text-sm leading-6 text-slate-100 ${FOCUS_RING}`} />
            <button type="button" className={`${BTN} mt-2`} disabled={panel.busy !== null || !canPropose || !path.trim()}
              onClick={() => void run('propose', 'creative-writing', 'local-propose', { path: path.trim(), content }, 'propose')}>
              {panel.busy === 'propose' ? 'Proposing…' : 'Propose edit (not applied)'}
            </button>
            {!canPropose && (
              <p className="mt-1 text-xs text-slate-400">This binding is read-only, so edits cannot be proposed.</p>
            )}
            <p className="mt-1 break-words text-xs text-slate-400">
              Your editor stays the source of truth: external edits win, and a proposal never overwrites them silently.
            </p>
          </div>
          <PanelOutput panel={panel} />
        </BindingGate>
      </section>
    </div>
  );
}

// ── ConKay: export-to-local ───────────────────────────────────────────

export interface ConKayLocalSectionProps extends SectionProps {
  /** Open design, when the workshop has one on the table. */
  designId?: string | null;
}

export function ConKayLocalSection({ fetchFn, runFn = defaultRun, designId }: ConKayLocalSectionProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [binding, setBinding] = useState<WorkspaceBinding | null>(null);
  const { panel, run } = useLocalPanel(runFn);
  const canPropose = binding !== null && binding.mode !== 'read';

  return (
    <div className={`min-w-0 space-y-3 ${LIGHT_OVERRIDES}`} data-testid="conkay-local-section">
      <WorkspaceBindingPicker lensId="conkay_design" fetchFn={fetchFn} onBindingChange={setBinding} />
      {binding && <WatchInvalidationBanner domain="conkay_design" runFn={runFn} />}
      <section aria-labelledby={`conkay-local-h-${uid}`} className="min-w-0 rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
        <h3 id={`conkay-local-h-${uid}`} className="text-sm font-semibold text-slate-100">
          Export to your project folder
        </h3>
        <BindingGate binding={binding}>
          <p className="mt-2 break-words text-sm text-slate-400">
            Proposes the design package (drawings, BOM, solver receipts) into the bound folder as one
            approval. Nothing is written until you approve the manifest.
            {designId ? '' : ' Open a design first — with none open, the export will refuse rather than guess.'}
          </p>
          <button type="button" className={`${BTN} mt-3`} disabled={panel.busy !== null || !canPropose}
            onClick={() => void run('export', 'conkay_design', 'export-local', designId ? { designId } : {}, 'export')}>
            {panel.busy === 'export' ? 'Proposing package…' : 'Export design to local folder (propose)'}
          </button>
          {!canPropose && (
            <p className="mt-1 text-xs text-slate-400">This binding is read-only, so a package cannot be proposed into it.</p>
          )}
          <PanelOutput panel={panel} />
        </BindingGate>
      </section>
    </div>
  );
}
