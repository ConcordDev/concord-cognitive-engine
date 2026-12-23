'use client';

/**
 * DiffApprovalCard — one proposed file change, awaiting the person.
 *
 * DESIGN §5.1/§6: diff-before-write, plain-language summary, Approve /
 * Reject inline. In read+propose (the default) Approve cannot write —
 * the card says so and the button reads as acknowledgement, not apply.
 * Only read+write + Approve applies, via the panel's core seam.
 */

import { useMemo, useState } from 'react';
import {
  canApplyWrites,
  diffLines,
  diffStats,
  modeLabel,
  type GrantMode,
  type PendingDiff,
} from './model';
import { FOCUS_RING } from './HelpSection';

export interface DiffApprovalCardProps {
  diff: PendingDiff;
  workspaceName: string;
  mode: GrantMode;
  busy?: boolean;
  /** Tier 0.5 imported copy: approve applies to the copy, export saves. */
  copyWorkspace?: boolean;
  onApprove: (diff: PendingDiff) => void;
  onReject: (diff: PendingDiff) => void;
}

export default function DiffApprovalCard({
  diff,
  workspaceName,
  mode,
  busy = false,
  copyWorkspace = false,
  onApprove,
  onReject,
}: DiffApprovalCardProps) {
  const [expanded, setExpanded] = useState(true);
  const lines = useMemo(() => diffLines(diff.before, diff.after), [diff.before, diff.after]);
  const stats = useMemo(() => diffStats(lines), [lines]);
  const applies = canApplyWrites(mode);
  const approveLabel = copyWorkspace
    ? 'Approve (apply to copy)'
    : applies
      ? 'Approve and apply'
      : 'Approve (apply it yourself)';

  return (
    <article
      aria-label={`Proposed change to ${diff.path}`}
      className="rounded-xl border border-amber-400/40 bg-lattice-elevated/60 p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-all font-mono text-sm text-slate-100">{diff.path}</p>
          <p className="mt-0.5 text-sm text-slate-400">
            in <span className="text-slate-200">{workspaceName}</span> · {modeLabel(mode)} ·{' '}
            <span className="text-emerald-300">+{stats.added}</span>{' '}
            <span className="text-rose-300">−{stats.removed}</span>
          </p>
        </div>
        <span className="rounded-full border border-amber-400/50 px-2.5 py-1 text-xs font-medium text-amber-200">
          Awaiting your approval
        </span>
      </header>

      <p className="mt-3 text-sm text-slate-200">{diff.summary}</p>

      {copyWorkspace ? (
        <p className="mt-2 rounded-lg border border-lattice-border bg-lattice-surface/60 px-3 py-2 text-sm text-slate-300">
          This is an <strong>imported copy</strong>, not the live folder. Approving applies the
          change to the copy only — your original stays untouched until you download the changed
          files and save them yourself.
        </p>
      ) : !applies ? (
        <p className="mt-2 rounded-lg border border-lattice-border bg-lattice-surface/60 px-3 py-2 text-sm text-slate-300">
          This folder is <strong>{modeLabel(mode).toLowerCase()}</strong>, so approving here does
          not write anything. Apply the change in your editor, or change the folder mode to
          “Read and apply changes I approve”.
        </p>
      ) : null}

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={`${expanded ? 'Hide' : 'Show'} diff for ${diff.path}`}
        className={`mt-3 min-h-[44px] rounded-md px-2 text-sm font-medium text-cyan-200 hover:bg-neon-cyan/10 ${FOCUS_RING}`}
      >
        {expanded ? 'Hide diff' : 'Show diff'}
      </button>

      {expanded && (
        <pre
          aria-label={`Diff for ${diff.path}`}
          className="mt-1 max-h-80 overflow-auto rounded-lg border border-lattice-border bg-black/40 p-3 font-mono text-xs leading-5"
        >
          {lines.map((line, idx) => (
            <div
              key={idx}
              className={
                line.kind === 'add'
                  ? 'bg-emerald-500/10 text-emerald-200'
                  : line.kind === 'remove'
                    ? 'bg-rose-500/10 text-rose-200'
                    : 'text-slate-400'
              }
            >
              <span aria-hidden="true">
                {line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '− ' : '  '}
              </span>
              {line.kind !== 'context' && (
                <span className="sr-only">{line.kind === 'add' ? 'added: ' : 'removed: '}</span>
              )}
              {line.text || ' '}
            </div>
          ))}
        </pre>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          aria-label={`${approveLabel}: ${diff.path}`}
          onClick={() => onApprove(diff)}
          className={`min-h-[44px] rounded-lg bg-neon-cyan/20 px-4 text-sm font-medium text-cyan-100 ring-1 ring-neon-cyan/40 transition hover:bg-neon-cyan/30 disabled:opacity-50 ${FOCUS_RING}`}
        >
          {approveLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          aria-label={`Reject: ${diff.path}`}
          onClick={() => onReject(diff)}
          className={`min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-300 transition hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-50 ${FOCUS_RING}`}
        >
          Reject
        </button>
      </div>
    </article>
  );
}
