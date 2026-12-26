'use client';

/**
 * FamilyTreePanel — "Family tree" (wild sweep F2). Share this design,
 * choose whether others may make their own version (off unless turned on),
 * and see the line it came from and what came from it: what changed at
 * each step and whether each version passed the checks we ran.
 *
 * Every name, count and change here came from the family-tree actions.
 * A design that is not shared arrives from the server only as
 * "a private design" — the redaction is server-side, this panel never
 * receives the name to hide, and versions behind a private design are
 * not shown through it. A deleted version is labelled as deleted, never
 * private. Credit only: no amounts anywhere, and partial credit after a
 * copy is shown plainly (who was credited, who could not be, and why)
 * before the person is taken to their copy.
 */

import { useCallback, useEffect, useState } from 'react';
import { CopyPlus, Eye, GitBranch, Loader2, Lock, MoonStar, Share2, Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export interface FamilyChecks { state: string; label: string; passed: number; failed: number; total: number }
export interface FamilyNode {
  private: boolean;
  deleted?: boolean;
  label?: string;
  key?: string;
  buildId?: string;
  name?: string;
  owner?: string;
  mine?: boolean;
  shared?: boolean;
  allowVersions?: boolean;
  relation: string;
  depth: number;
  sourceKind?: string | null;
  overnightRunId?: string | null;
  checks?: FamilyChecks;
  changes?: string[] | null;
  changesTotal?: number;
  parentBuildId?: string | null;
}
export interface FamilyTree {
  root: FamilyNode;
  cameFrom: {
    sourceKind: string; overnightRunId: string | null;
    changes: string[] | null; changesTotal?: number;
    parentPrivate: boolean; parentDeleted?: boolean;
  } | null;
  ancestors: FamilyNode[];
  ancestorsTruncated: boolean;
  ancestorsOmitted?: number | null;
  ancestorCap?: number;
  creditLine: Array<{ name: string; owner: string; generation: number }>;
  privateAncestors: number;
  deletedAncestors?: number;
  descendants: FamilyNode[];
  omittedDescendants: number;
  omittedByDepth?: number;
  omittedByNodeCap?: number;
  descendantDepthCap: number;
  descendantNodeCap?: number;
  mine: boolean;
  shared: boolean;
  allowVersions: boolean;
  canCopy: boolean;
  myCopyBuildId: string | null;
  myCopyDeleted?: boolean;
  empty: boolean;
  note: string;
}
interface SharedDesign {
  buildId: string; name: string; owner: string; allowVersions: boolean;
  checks: FamilyChecks; myCopyBuildId: string | null; myCopyDeleted?: boolean;
}
export interface SharedDesignView {
  buildId: string; name: string; owner: string; mine: boolean;
  shared: boolean; allowVersions: boolean; canCopy: boolean;
  checks: FamilyChecks; note: string;
  design: {
    parts: Array<{
      id: string; kind: string; material?: string;
      geometry?: Record<string, unknown>;
      position?: Record<string, unknown>;
      props?: Record<string, unknown>;
    }>;
    materials: Record<string, Record<string, unknown>>;
    loadCases: Array<{ id: string; loads?: Array<{ target: string; pointLoad: unknown }> }>;
    requirements: Array<Record<string, unknown>>;
  };
}
interface SharedListResult {
  shared: SharedDesign[]; total?: number; truncated?: boolean; nextOffset?: number | null;
}
export interface FamilyCredit {
  generation: number; ok: boolean; self?: boolean;
  name?: string; owner?: string; label?: string; basis?: string; reason?: string;
}
interface CopyResult {
  buildId: string; name: string; message: string; alreadyCopied: boolean;
  credits?: FamilyCredit[];
  creditSummary?: { total: number; recorded: number; failed: number; complete: boolean } | null;
}

type LensResult<T> = { data: { ok?: boolean; result?: T; error?: string; message?: string } };
async function act<T>(name: string, params: Record<string, unknown>): Promise<{ ok: boolean; result?: T; message?: string }> {
  try {
    const { data } = (await lensRun('conkay_design', name, params)) as LensResult<T>;
    return data.ok ? { ok: true, result: data.result } : { ok: false, message: data.message || data.error || 'That did not work.' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

const btn = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[color:var(--ws-line-strong)] px-3 py-1.5 text-[14px] font-medium text-[color:var(--ws-text)] transition-colors hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-50';
const CHANGES_SHOWN = 20;

function sourceLabel(node: FamilyNode): string | null {
  if (node.sourceKind === 'overnight_winner') return 'improved overnight';
  if (node.sourceKind === 'manual_copy') return 'made their own version';
  return null;
}

/** Change list capped at 20 on screen, with the true total and an expand press. */
function ChangesList({ changes, total }: { changes: string[]; total?: number }) {
  const [expanded, setExpanded] = useState(false);
  const trueTotal = total ?? changes.length;
  const shown = expanded ? changes : changes.slice(0, CHANGES_SHOWN);
  return (
    <div>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[color:var(--ws-text)]">
        {shown.map((c, i) => <li key={`${i}-${c}`}>{c}</li>)}
      </ul>
      {trueTotal > CHANGES_SHOWN ? (
        <button type="button" className={`${btn} mt-1`} data-testid="family-changes-expand"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded
            ? `Show fewer changes`
            : `+${trueTotal - CHANGES_SHOWN} more changes — showing ${CHANGES_SHOWN} of ${trueTotal}, press to show all`}
        </button>
      ) : null}
    </div>
  );
}

function NodeCard({ node, currentBuildId, onOpenBuild, root = false }: {
  node: FamilyNode; currentBuildId: string; onOpenBuild?: (id: string) => void; root?: boolean;
}) {
  if (node.deleted) {
    return (
      <div data-testid="family-deleted-node" className="flex min-h-[40px] items-center gap-2 rounded-lg border border-dashed border-[color:var(--ws-line-strong)] px-3 py-2 text-[14px] text-[color:var(--ws-faint)]">
        <Trash2 className="h-4 w-4 shrink-0" aria-hidden />
        <span>a version that is no longer there</span>
        <span className="text-[color:var(--ws-faint)]">· {node.relation}</span>
      </div>
    );
  }
  if (node.private) {
    return (
      <div data-testid="family-private-node" className="flex min-h-[40px] items-center gap-2 rounded-lg border border-dashed border-[color:var(--ws-line-strong)] px-3 py-2 text-[14px] text-[color:var(--ws-faint)]">
        <Lock className="h-4 w-4 shrink-0" aria-hidden />
        <span>a private design</span>
        <span className="text-[color:var(--ws-faint)]">· {node.relation}</span>
      </div>
    );
  }
  const source = sourceLabel(node);
  return (
    <div data-testid={root ? 'family-root-node' : 'family-node'}
      className={cn('rounded-lg border px-3 py-2 text-[14px]',
        root ? 'border-[color:var(--ws-arc)] bg-[color:var(--ws-arc-soft)]' : 'border-[color:var(--ws-line-strong)]')}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <strong className="text-[15px]">{node.name}</strong>
        <span className="text-[color:var(--ws-faint)]">by {node.owner}</span>
        <span className="text-[color:var(--ws-faint)]">· {node.relation}</span>
        {source ? (
          <span className="inline-flex items-center gap-1 text-[color:var(--ws-arc)]">
            {node.sourceKind === 'overnight_winner' ? <MoonStar className="h-3.5 w-3.5" aria-hidden /> : <CopyPlus className="h-3.5 w-3.5" aria-hidden />}
            {source}
          </span>
        ) : null}
        {node.shared ? <span className="text-[color:var(--ws-faint)]">shared{node.allowVersions ? ', versions allowed' : ', viewing only'}</span> : null}
      </div>
      {node.checks ? (
        <p className={cn('mt-0.5', node.checks.state === 'passed' ? 'text-[color:var(--ws-go)]'
          : node.checks.state === 'some_failed' ? 'text-[color:var(--ws-amber)]' : 'text-[color:var(--ws-faint)]')}>
          {node.checks.label}
        </p>
      ) : null}
      {node.changes?.length ? <ChangesList changes={node.changes} total={node.changesTotal} /> : null}
      {onOpenBuild && node.buildId && node.buildId !== currentBuildId && node.mine ? (
        <button type="button" className={`${btn} mt-2`} onClick={() => onOpenBuild(node.buildId!)}
          data-testid="family-open-node">
          Open this version
        </button>
      ) : null}
    </div>
  );
}

const nodeKey = (node: FamilyNode, fallback: string) => node.key ?? node.buildId ?? fallback;

/**
 * One tree rendering for the main panel and a shared design's tree, so the
 * credit line, private/deleted counts, came-from changes and truncation
 * notes can never drift apart between the two.
 */
function TreeView({ tree, currentBuildId, onOpenBuild, testId }: {
  tree: FamilyTree; currentBuildId: string;
  onOpenBuild?: (id: string) => void; testId: string;
}) {
  const ancestorsOldestFirst = [...tree.ancestors].reverse();
  const omittedByDepth = tree.omittedByDepth ?? 0;
  const omittedByNodeCap = tree.omittedByNodeCap ?? 0;
  return (
    <section aria-label="Family tree" data-testid={testId} className="space-y-2">
      {tree.creditLine.length || tree.privateAncestors || tree.deletedAncestors ? (
        <p data-testid="family-credit-line" className="leading-relaxed">
          <GitBranch className="mr-1 inline h-4 w-4 text-[color:var(--ws-arc)]" aria-hidden />
          Built on{' '}
          {tree.creditLine.map((c, i) => (
            <span key={`${c.generation}-${c.name}`}>
              {i > 0 ? ', then ' : ''}<strong>{c.name}</strong> by {c.owner}
            </span>
          ))}
          {tree.privateAncestors ? (
            <span>{tree.creditLine.length ? ', and ' : ''}{tree.privateAncestors} private design{tree.privateAncestors === 1 ? '' : 's'} in the line</span>
          ) : null}
          {tree.deletedAncestors ? (
            <span>{tree.creditLine.length || tree.privateAncestors ? ', and ' : ''}{tree.deletedAncestors} design{tree.deletedAncestors === 1 ? '' : 's'} that {tree.deletedAncestors === 1 ? 'is' : 'are'} no longer there</span>
          ) : null}
          .
        </p>
      ) : null}
      {tree.empty ? (
        <p className="text-[color:var(--ws-faint)]">
          No line yet — this design did not come from another, and nobody has made a version of it.
          {tree.mine && !tree.shared ? ' Share it and allow versions, and the first version will start the tree.' : ''}
        </p>
      ) : null}
      <ol className="space-y-2 border-l-2 border-[color:var(--ws-line-strong)] pl-3">
        {ancestorsOldestFirst.map((node, i) => (
          <li key={nodeKey(node, `ancestor-${i}`)} style={{ marginLeft: `${Math.min(i, 4) * 12}px` }}>
            <NodeCard node={node} currentBuildId={currentBuildId} onOpenBuild={onOpenBuild} />
          </li>
        ))}
        <li style={{ marginLeft: `${Math.min(ancestorsOldestFirst.length, 4) * 12}px` }}>
          <NodeCard node={tree.root} currentBuildId={currentBuildId} onOpenBuild={onOpenBuild} root />
          {tree.cameFrom?.changes?.length ? (
            <div className="mt-1 pl-3 text-[color:var(--ws-text)]">
              <p className="text-[color:var(--ws-faint)]">
                {tree.cameFrom.sourceKind === 'overnight_winner'
                  ? 'What the overnight run changed to get here:'
                  : 'What changed from the design it came from:'}
              </p>
              <ChangesList changes={tree.cameFrom.changes} total={tree.cameFrom.changesTotal} />
            </div>
          ) : tree.cameFrom?.parentPrivate ? (
            <p className="mt-1 pl-3 text-[color:var(--ws-faint)]">
              It came from a private design, so what changed is not shown.
            </p>
          ) : tree.cameFrom?.parentDeleted ? (
            <p className="mt-1 pl-3 text-[color:var(--ws-faint)]">
              It came from a design that is no longer there, so what changed is not shown.
            </p>
          ) : null}
        </li>
        {tree.descendants.map((node, i) => (
          <li key={nodeKey(node, `descendant-${i}`)}
            style={{ marginLeft: `${Math.min(ancestorsOldestFirst.length + node.depth, 6) * 12}px` }}>
            <NodeCard node={node} currentBuildId={currentBuildId} onOpenBuild={onOpenBuild} />
          </li>
        ))}
      </ol>
      {tree.ancestorsTruncated ? (
        <p data-testid="family-ancestors-truncated" className="text-[color:var(--ws-faint)]">
          {tree.ancestorsOmitted != null
            ? `${tree.ancestorsOmitted} earlier design${tree.ancestorsOmitted === 1 ? '' : 's'} in the line ${tree.ancestorsOmitted === 1 ? 'is' : 'are'} not shown (the tree shows up to ${tree.ancestorCap ?? 50} generations back).`
            : 'The line goes further back than shown here.'}
        </p>
      ) : null}
      {omittedByDepth > 0 ? (
        <p data-testid="family-omitted-depth" className="text-[color:var(--ws-faint)]">
          {omittedByDepth} more version{omittedByDepth === 1 ? '' : 's'} deeper than {tree.descendantDepthCap} generations {omittedByDepth === 1 ? 'is' : 'are'} not shown.
        </p>
      ) : null}
      {omittedByNodeCap > 0 ? (
        <p data-testid="family-omitted-cap" className="text-[color:var(--ws-faint)]">
          {omittedByNodeCap} more version{omittedByNodeCap === 1 ? '' : 's'} {omittedByNodeCap === 1 ? 'is' : 'are'} not shown
          (the tree shows up to {tree.descendantNodeCap ?? 120} versions).
        </p>
      ) : null}
    </section>
  );
}

const fmtVal = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('value' in o) return fmtVal(o.value);
    if ('si' in o) return `${fmtVal(o.si)}${o.dim ? ` (${String(o.dim)}, SI)` : ''}`;
    return Object.entries(o).map(([k, val]) => `${k} ${fmtVal(val)}`).join(', ');
  }
  return String(v);
};

/**
 * Read-only view of a shared design: exactly the sanitized design a copy
 * would carry (parts, geometry, material properties, loads, limits, check
 * counts), shown before any copy press — view-only designs included.
 * Brief, answers and report text never arrive from the server.
 */
function SharedView({ view }: { view: SharedDesignView }) {
  const { design } = view;
  const frameLoads = design.parts.flatMap((part) => {
    const fm = (part.props?.frameModel || {}) as {
      loadCases?: Array<{ id: string; udl?: Array<{ member: string; w: unknown[] }>;
        nodal?: Array<{ node: string; F: unknown[] }> }>;
      factorOfSafety?: { value: unknown };
    };
    const lines: string[] = [];
    for (const c of fm.loadCases || []) {
      for (const l of c.udl || []) lines.push(`${part.id} ${c.id}: spread load on ${l.member} [${(l.w || []).map(fmtVal).join(', ')}]`);
      for (const l of c.nodal || []) lines.push(`${part.id} ${c.id}: load at ${l.node} [${(l.F || []).map(fmtVal).join(', ')}]`);
    }
    if (fm.factorOfSafety?.value != null) lines.push(`${part.id} safety factor ${fmtVal(fm.factorOfSafety.value)}`);
    return lines;
  });
  return (
    <div data-testid="family-shared-view" className="space-y-2 rounded-lg border border-[color:var(--ws-line)] p-3">
      <p className="font-semibold">{view.name} — the shared design, read-only</p>
      <p className="text-[color:var(--ws-faint)]">
        by {view.owner} · {view.allowVersions ? 'versions allowed' : 'viewing only'} · {view.checks.label}
      </p>
      <p className="text-[color:var(--ws-faint)]">{view.note}</p>
      <ul className="space-y-1.5">
        {design.parts.map((part) => (
          <li key={part.id} data-testid="family-shared-view-part" className="rounded-md border border-[color:var(--ws-line-strong)] px-2.5 py-1.5">
            <strong>{part.id}</strong> <span className="text-[color:var(--ws-faint)]">{part.kind}</span>
            {part.geometry ? (
              <span> · {Object.entries(part.geometry).map(([k, v]) => `${k} ${fmtVal(v)}`).join(' · ')}</span>
            ) : null}
            {part.material ? <span> · material {part.material}</span> : null}
            {part.position ? (
              <span className="text-[color:var(--ws-faint)]"> · at {Object.entries(part.position).map(([k, v]) => `${k} ${fmtVal(v)}`).join(', ')}</span>
            ) : null}
            {part.props && Object.keys(part.props).some((k) => k !== 'frameModel') ? (
              <span className="block text-[color:var(--ws-faint)]">
                inputs: {Object.entries(part.props)
                  .filter(([k]) => k !== 'frameModel')
                  .map(([k, v]) => `${k} ${fmtVal(v)}`).join(' · ')}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {Object.keys(design.materials).length ? (
        <div data-testid="family-shared-view-materials">
          <p className="font-medium">Materials</p>
          <ul className="list-disc pl-5">
            {Object.entries(design.materials).map(([key, entry]) => (
              <li key={key}>{key}: {Object.entries(entry)
                .filter(([k]) => k !== 'label')
                .map(([k, v]) => `${k} ${fmtVal(v)}`).join(' · ') || 'no properties recorded'}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {frameLoads.length || design.loadCases.some((c) => c.loads?.length) ? (
        <div data-testid="family-shared-view-loads">
          <p className="font-medium">Loads</p>
          <ul className="list-disc pl-5">
            {frameLoads.map((l, i) => <li key={`frame-${i}`}>{l}</li>)}
            {design.loadCases.flatMap((c) => (c.loads || []).map((l, i) => (
              <li key={`${c.id}-${i}`}>{c.id}: {fmtVal(l.pointLoad)} on {l.target}</li>
            )))}
          </ul>
        </div>
      ) : null}
      {design.requirements.length ? (
        <div data-testid="family-shared-view-limits">
          <p className="font-medium">Limits</p>
          <ul className="list-disc pl-5">
            {design.requirements.map((r, i) => (
              <li key={i}>{String(r.id || `limit ${i + 1}`)}
                {r.min != null ? ` at least ${fmtVal(r.min)}` : ''}
                {r.max != null ? ` at most ${fmtVal(r.max)}` : ''}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function FamilyTreePanel({ buildId, onOpenBuild }: { buildId: string; onOpenBuild?: (id: string) => void }) {
  const [tree, setTree] = useState<FamilyTree | null>(null);
  const [shared, setShared] = useState<SharedDesign[]>([]);
  const [sharedTotal, setSharedTotal] = useState(0);
  const [sharedNextOffset, setSharedNextOffset] = useState<number | null>(null);
  const [sharedError, setSharedError] = useState('');
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const [sharedTree, setSharedTree] = useState<FamilyTree | null>(null);
  const [sharedView, setSharedView] = useState<SharedDesignView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creditLines, setCreditLines] = useState<FamilyCredit[]>([]);
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState('');

  const loadShared = useCallback(async (offset = 0) => {
    const s = await act<SharedListResult>('family-shared-list', { limit: 30, offset });
    if (s.ok && s.result) {
      setSharedError('');
      setSharedLoaded(true);
      setSharedTotal(s.result.total ?? s.result.shared.length);
      setSharedNextOffset(s.result.nextOffset ?? null);
      setShared((prev) => {
        if (offset === 0) return s.result!.shared;
        const seen = new Set(prev.map((d) => d.buildId));
        return [...prev, ...s.result!.shared.filter((d) => !seen.has(d.buildId))];
      });
    } else {
      // A failed load is an error state, never a false "nobody shared".
      setSharedError(s.message || 'Shared designs could not be loaded.');
    }
  }, []);

  const load = useCallback(async () => {
    const t = await act<FamilyTree>('family-tree', { buildId });
    if (t.ok && t.result) setTree(t.result);
    else setError(t.message || 'The family tree could not be loaded.');
    await loadShared(0);
  }, [buildId, loadShared]);

  // The parent keys this panel by buildId, so state starts fresh per design.
  useEffect(() => {
    let live = true;
    void (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load]);

  const setSharing = async (sharedNext: boolean, allowNext: boolean) => {
    setBusy('share'); setError(''); setNotice(''); setCreditLines([]); setPendingOpen(null);
    const r = await act<{ note: string }>('family-share', { buildId, shared: sharedNext, allowVersions: allowNext });
    setBusy('');
    if (!r.ok) { setError(r.message || 'Sharing could not be changed.'); return; }
    setNotice(r.result?.note || 'Sharing updated.');
    void load();
  };

  const copy = async (targetBuildId: string, another = false) => {
    if (busy) return; // double press: the server also returns the one copy
    setBusy(`copy:${targetBuildId}`); setError(''); setNotice(''); setCreditLines([]); setPendingOpen(null);
    const r = await act<CopyResult>('family-copy', { buildId: targetBuildId, another });
    setBusy('');
    if (!r.ok || !r.result) { setError(r.message || 'Your version could not be made.'); return; }
    setNotice(r.result.message);
    await load();
    if (r.result.creditSummary && !r.result.creditSummary.complete) {
      // Partial credit is shown before navigation discards it: who was
      // credited, who could not be, and why — then the person opens it.
      setCreditLines(r.result.credits || []);
      setPendingOpen(r.result.buildId);
      return;
    }
    onOpenBuild?.(r.result.buildId);
  };

  const viewSharedDesign = async (targetBuildId: string) => {
    if (sharedView?.buildId === targetBuildId) { setSharedView(null); return; }
    setBusy(`view:${targetBuildId}`); setError('');
    const r = await act<SharedDesignView>('family-shared-view', { buildId: targetBuildId });
    setBusy('');
    if (!r.ok || !r.result) { setError(r.message || 'That design could not be viewed.'); return; }
    setSharedView(r.result);
  };

  const viewSharedTree = async (targetBuildId: string) => {
    setBusy(`tree:${targetBuildId}`); setError('');
    const r = await act<FamilyTree>('family-tree', { buildId: targetBuildId });
    setBusy('');
    if (!r.ok || !r.result) { setError(r.message || 'That tree could not be loaded.'); return; }
    setSharedTree(r.result);
  };

  if (!tree && !error) {
    return <p role="status" className="flex items-center gap-1.5 text-[14px]"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading the family tree…</p>;
  }
  if (!tree) return <p role="alert" className="text-[14px] text-[color:var(--ws-amber)]">{error}</p>;

  return (
    <div data-testid="family-tree-panel" className="space-y-3 text-[14px]">
      <p className="leading-relaxed">
        Share this design and choose whether others may build on it. Their copy is theirs, your original
        never changes, and everybody in the line keeps credit. Credit only — this tree never shows amounts.
        A copy carries the design itself, never your brief, answers or report text; part names and design identifiers are genericised in the view and the copy.
      </p>
      {error ? <p role="alert" className="text-[color:var(--ws-amber)]">{error}</p> : null}
      {notice ? (
        <div role="status" className="space-y-2">
          <p className="text-[color:var(--ws-go)]">{notice}</p>
          {creditLines.length ? (
            <ul data-testid="family-credit-result" className="list-disc space-y-0.5 pl-5">
              {creditLines.map((c) => (
                <li key={c.generation} className={c.ok ? 'text-[color:var(--ws-go)]' : 'text-[color:var(--ws-amber)]'}>
                  {c.self
                    ? `Generation ${c.generation}: ${c.reason}`
                    : c.name
                      ? `${c.name} by ${c.owner} (generation ${c.generation}): ${c.reason}`
                      : `${c.label || 'a private design'} (generation ${c.generation}): ${c.reason}`}
                </li>
              ))}
            </ul>
          ) : null}
          {pendingOpen ? (
            <button type="button" className={btn} data-testid="family-open-after-credit"
              onClick={() => onOpenBuild?.(pendingOpen)}>
              Open my version
            </button>
          ) : null}
        </div>
      ) : null}

      {tree.mine ? (
        <section aria-label="Sharing" data-testid="family-sharing" className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={tree.shared} disabled={busy === 'share'}
              className={cn(btn, tree.shared && 'border-[color:var(--ws-arc)] bg-[color:var(--ws-arc-soft)]')}
              onClick={() => void setSharing(!tree.shared, tree.shared ? false : tree.allowVersions)}
              data-testid="family-share-toggle">
              <Share2 className="h-4 w-4" aria-hidden />
              {tree.shared ? 'Shared — press to make private' : 'Share this design'}
            </button>
            <button type="button" aria-pressed={tree.allowVersions} disabled={busy === 'share' || !tree.shared}
              className={cn(btn, tree.allowVersions && 'border-[color:var(--ws-arc)] bg-[color:var(--ws-arc-soft)]')}
              onClick={() => void setSharing(true, !tree.allowVersions)}
              data-testid="family-allow-toggle">
              <CopyPlus className="h-4 w-4" aria-hidden />
              {tree.allowVersions ? 'Others may make their own version — press to stop new versions' : 'Allow others to make their own version'}
            </button>
          </div>
          <p className="text-[color:var(--ws-faint)]">
            {!tree.shared
              ? 'Private. Nobody else can see it; in other people’s trees it shows only as “a private design”, and versions behind it are not shown through it.'
              : tree.allowVersions
                ? 'Shared, and others may make their own version of the design itself — not your brief, answers or report text. Turning this off later stops new versions; existing copies and their credit stay.'
                : 'Shared for viewing: others can view the design itself (parts, materials, loads and check counts — never your brief, answers or report text), but cannot make their own version, and viewing alone does not record citation credit, until you allow versions.'}
          </p>
        </section>
      ) : (
        <section aria-label="Make your own version" className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={!!busy}
              onClick={() => void viewSharedDesign(buildId)} data-testid="family-view-shared-design-root">
              <Eye className="h-4 w-4" aria-hidden />
              {sharedView?.buildId === buildId ? 'Hide the shared design' : 'View the shared design'}
            </button>
            {tree.myCopyBuildId ? (
              <button type="button" className={btn} disabled={!!busy}
                onClick={() => onOpenBuild?.(tree.myCopyBuildId!)} data-testid="family-open-my-copy">
                Open my version
              </button>
            ) : null}
            {tree.canCopy ? (
              <button type="button" className={btn} disabled={!!busy}
                onClick={() => void copy(buildId, !!tree.myCopyBuildId)} data-testid={tree.myCopyBuildId ? 'family-copy-another' : 'family-copy'}>
                <CopyPlus className="h-4 w-4" aria-hidden />
                {tree.myCopyBuildId ? 'Make another version'
                  : tree.myCopyDeleted ? 'Your earlier copy was deleted — make a fresh version'
                    : 'Make my own version'}
              </button>
            ) : null}
          </div>
          {!tree.canCopy && tree.myCopyBuildId ? (
            <p className="text-[color:var(--ws-faint)]">
              The owner has stopped new versions; your existing version stays yours.
            </p>
          ) : null}
          {!tree.canCopy && !tree.myCopyBuildId && tree.myCopyDeleted ? (
            <p className="text-[color:var(--ws-faint)]">
              Your earlier copy was deleted, and the owner is not allowing new versions right now.
            </p>
          ) : null}
          {!tree.canCopy && !tree.myCopyBuildId && !tree.myCopyDeleted ? (
            <p className="text-[color:var(--ws-faint)]">
              Shared for viewing — versions not allowed.
            </p>
          ) : null}
        </section>
      )}

      {sharedView && sharedView.buildId === buildId ? <SharedView view={sharedView} /> : null}

      <TreeView tree={tree} currentBuildId={buildId} onOpenBuild={onOpenBuild} testId="family-tree" />

      <section aria-label="Shared designs" data-testid="family-shared-list" className="space-y-2 border-t border-[color:var(--ws-line)] pt-3">
        <h4 className="text-[15px] font-semibold">Shared designs</h4>
        <p className="text-[color:var(--ws-faint)]">
          Designs other people shared. Some allow versions; some are shared for viewing only.
          View any of them read-only before deciding. Shared designs appear here inside a
          design page for now — there is no global shared-designs surface yet.
        </p>
        {sharedError ? (
          <div role="alert" data-testid="family-shared-error" className="space-y-2">
            <p className="text-[color:var(--ws-amber)]">
              Shared designs could not be loaded: {sharedError}
              {shared.length ? ' Showing the last list that loaded.' : ''}
            </p>
            <button type="button" className={btn} disabled={!!busy}
              onClick={() => void loadShared(0)} data-testid="family-shared-retry">
              Try loading shared designs again
            </button>
          </div>
        ) : null}
        {sharedLoaded && !sharedError && shared.length === 0 ? (
          <p className="text-[color:var(--ws-faint)]">Nobody has shared a design yet. When someone does, it will appear here with its line of credit.</p>
        ) : null}
        {shared.length ? (
          <>
            <p data-testid="family-shared-count" className="text-[color:var(--ws-faint)]">
              Showing {shared.length} of {sharedTotal} shared design{sharedTotal === 1 ? '' : 's'}.
            </p>
            <ul className="space-y-2">
              {shared.map((d) => (
                <li key={d.buildId} className="rounded-lg border border-[color:var(--ws-line-strong)] px-3 py-2">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <strong className="text-[15px]">{d.name}</strong>
                    <span className="text-[color:var(--ws-faint)]">by {d.owner}</span>
                    <span className="text-[color:var(--ws-faint)]">
                      {d.allowVersions ? 'versions allowed' : 'viewing only'}
                    </span>
                  </div>
                  <p className={d.checks.state === 'passed' ? 'text-[color:var(--ws-go)]' : 'text-[color:var(--ws-faint)]'}>{d.checks.label}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={btn} disabled={!!busy}
                      onClick={() => void viewSharedDesign(d.buildId)} data-testid="family-view-shared-design">
                      <Eye className="h-4 w-4" aria-hidden />
                      {sharedView?.buildId === d.buildId ? 'Hide the design' : 'View the design'}
                    </button>
                    <button type="button" className={btn} disabled={!!busy}
                      onClick={() => void viewSharedTree(d.buildId)} data-testid="family-view-shared-tree">
                      <GitBranch className="h-4 w-4" aria-hidden /> See its family tree
                    </button>
                    {d.myCopyBuildId ? (
                      <button type="button" className={btn} disabled={!!busy}
                        onClick={() => onOpenBuild?.(d.myCopyBuildId!)} data-testid="family-open-my-copy-shared">
                        Open my version
                      </button>
                    ) : null}
                    {d.allowVersions ? (
                      <button type="button" className={btn} disabled={!!busy}
                        onClick={() => void copy(d.buildId, !!d.myCopyBuildId)}
                        data-testid={d.myCopyBuildId ? 'family-copy-another-shared' : 'family-copy-shared'}>
                        <CopyPlus className="h-4 w-4" aria-hidden />
                        {d.myCopyBuildId ? 'Make another version'
                          : d.myCopyDeleted ? 'Your earlier copy was deleted — make a fresh version'
                            : 'Make my own version'}
                      </button>
                    ) : !d.myCopyBuildId ? (
                      <span className="inline-flex min-h-[40px] items-center text-[color:var(--ws-faint)]">
                        {d.myCopyDeleted
                          ? 'Your earlier copy was deleted, and versions are not allowed right now'
                          : 'Shared for viewing — versions not allowed'}
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            {sharedNextOffset != null ? (
              <button type="button" className={btn} disabled={!!busy}
                onClick={() => void loadShared(sharedNextOffset)} data-testid="family-shared-more">
                Show more shared designs ({sharedTotal - shared.length} more)
              </button>
            ) : null}
          </>
        ) : null}
        {sharedView && sharedView.buildId !== buildId ? <SharedView view={sharedView} /> : null}
        {sharedTree ? (
          <div data-testid="family-shared-tree" className="space-y-2 rounded-lg border border-[color:var(--ws-line)] p-3">
            <p className="font-semibold">{sharedTree.root.name} — its line</p>
            <TreeView tree={sharedTree} currentBuildId={buildId} onOpenBuild={onOpenBuild} testId="family-shared-tree-view" />
          </div>
        ) : null}
      </section>
    </div>
  );
}
