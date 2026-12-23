'use client';

/**
 * ApprovalsSection — Settings → Local files, phone/web approvals
 * (DESIGN §5.2, §6, Phase 3: "approvals from phone app/web").
 *
 * A paired device that wants to write a file or run a command waits
 * for a person. Until now that person had to be at the device (local
 * CLI). This section is the same decision from any signed-in browser —
 * the phone case is the point: 44px targets, one column at 390px,
 * exact command/diff shown before Approve is reachable.
 *
 * Wired to GET /api/local/approvals + POST .../decide (see model.ts).
 * On an older server without those routes, a 404 renders an honest
 * "not available on this server yet — decide on the device" state,
 * never a fake empty queue. Approval stays expiring, args-bound and
 * single-use on the device; deciding here sends only the decision.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApprovalsUnavailableError,
  approvalActionLabel,
  approvalArgsSummary,
  approvalDiffPreview,
  approvalExpiry,
  decideApproval,
  fetchApprovals,
  type ApprovalDecision,
  type FetchFn,
  type PendingApproval,
} from './model';
import { FOCUS_RING } from './HelpSection';

export interface ApprovalsSectionProps {
  /** Injectable for tests; defaults to same-origin fetch with credentials. */
  fetchFn?: FetchFn;
  /** Poll cadence while mounted; approvals expire in ~2 min on device. */
  pollMs?: number;
}

type LoadState = 'loading' | 'ready' | 'unavailable' | 'error';

function diffLineClass(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'bg-emerald-500/10 text-emerald-100';
  if (line.startsWith('-') && !line.startsWith('---')) return 'bg-rose-500/10 text-rose-100';
  return 'text-slate-400';
}

export default function ApprovalsSection({ fetchFn, pollMs = 5000 }: ApprovalsSectionProps) {
  const doFetch: FetchFn = fetchFn ?? ((...args: Parameters<FetchFn>) => fetch(...args));
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; decision: ApprovalDecision } | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (silent = false) => {
      try {
        const list = await fetchApprovals(doFetch);
        if (!mountedRef.current) return;
        setApprovals(list);
        setState('ready');
        setLoadError(null);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof ApprovalsUnavailableError) {
          setState('unavailable');
          setApprovals([]);
          return;
        }
        // A silent poll failing must not blank a good queue.
        if (!silent) {
          setState('error');
          setLoadError(e instanceof Error ? e.message : 'Could not load pending approvals.');
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchFn],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Tick expiry countdowns every second; poll for new requests.
  // Polling stops in the unavailable state — the route does not exist,
  // hammering it helps nobody; a remount re-checks.
  useEffect(() => {
    if (state === 'unavailable') return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => void load(true), pollMs);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [state, load, pollMs]);

  const decide = useCallback(
    async (approval: PendingApproval, decision: ApprovalDecision) => {
      setDecidingId(approval.id);
      setDecideError(null);
      setNotice(null);
      try {
        await decideApproval(doFetch, approval.id, decision);
        if (!mountedRef.current) return;
        setApprovals((prev) => prev.filter((a) => a.id !== approval.id));
        setConfirm(null);
        setNotice(
          decision === 'approved'
            ? `Approved: ${approval.summary}. The device applies exactly that — nothing more.`
            : `Denied: ${approval.summary}. Nothing was written or run.`,
        );
      } catch (e) {
        if (!mountedRef.current) return;
        setConfirm(null);
        if (e instanceof ApprovalsUnavailableError) {
          setState('unavailable');
          return;
        }
        // Already decided/expired on the device: refresh to truth.
        setDecideError(
          e instanceof Error ? e.message : 'Could not send that decision. Try again.',
        );
        void load(true);
      } finally {
        if (mountedRef.current) setDecidingId(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchFn, load],
  );

  return (
    <section
      aria-label="Pending approvals from paired devices"
      className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4"
    >
      <h3 className="text-sm font-semibold text-slate-100">
        Approvals waiting on you{approvals.length > 0 ? ` (${approvals.length})` : ''}
      </h3>
      <p className="mt-1 text-sm text-slate-300">
        When a paired device wants to write a file or run a command, it stops and asks. Decide
        here — phone included — or on the device itself. Requests expire on their own, and an
        approval covers exactly what is shown, once.
      </p>

      {notice && (
        <p role="status" aria-live="polite" aria-atomic="true" className="mt-3 rounded-lg border border-neon-cyan/40 bg-neon-cyan/10 px-3 py-2 text-sm text-cyan-100">
          {notice}
        </p>
      )}
      {decideError && (
        <p role="alert" aria-live="assertive" aria-atomic="true" className="mt-3 rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
          {decideError}
        </p>
      )}

      {state === 'loading' ? (
        <p className="mt-3 text-sm text-slate-400">Loading pending approvals…</p>
      ) : state === 'unavailable' ? (
        <p className="mt-3 rounded-lg border border-amber-400/40 bg-amber-500/5 px-3 py-2 text-sm text-slate-300">
          Phone/web approvals are not available on this Concord server yet, so this queue cannot
          load. Approvals still work on the device itself — run{' '}
          <span className="font-mono text-slate-100">concord-local approvals</span> there to
          decide. Nothing runs without that decision either way.
        </p>
      ) : state === 'error' ? (
        <div className="mt-3">
          <p role="alert" aria-live="assertive" aria-atomic="true" className="rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className={`mt-2 min-h-[44px] w-full rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 sm:w-auto ${FOCUS_RING}`}
          >
            Try again
          </button>
        </div>
      ) : approvals.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">
          Nothing waiting. When a paired device asks to write or run something, it appears here
          before anything happens.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {approvals.map((approval) => {
            const expiry = approvalExpiry(approval.expiresAt, now);
            const confirming = confirm?.id === approval.id ? confirm.decision : null;
            const deciding = decidingId === approval.id;
            const preview = approval.diff ? approvalDiffPreview(approval.diff) : null;
            return (
              <li
                key={approval.id}
                className="rounded-lg border border-amber-400/40 bg-lattice-surface/50 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-amber-400/50 px-2 py-0.5 text-xs font-medium text-amber-200">
                    {approvalActionLabel(approval.kind)}
                  </span>
                  {/* Per-second countdown: not a live region (would spam). */}
                  <span
                    aria-live="off"
                    className={`text-xs ${expiry.expired || expiry.urgent ? 'font-medium text-amber-200' : 'text-slate-400'}`}
                  >
                    {expiry.expired ? 'Expired — the device will not run this' : expiry.label}
                  </span>
                </div>
                <p className="mt-2 break-words text-sm font-medium text-slate-100">
                  {approval.summary}
                </p>
                <p className="mt-1 break-words text-sm text-slate-400">
                  {approval.deviceName} · {approval.kind === 'printer_print' ? 'printer' : 'workspace'} “{approval.workspaceName}”
                </p>
                <p className="mt-2 break-all rounded-lg border border-lattice-border bg-black/40 px-3 py-2 font-mono text-xs text-cyan-100">
                  {approvalArgsSummary(approval)}
                </p>
                {(approval.warning || approval.sandboxLabel) && (
                  <p role="alert" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                    {approval.warning}{approval.warning && approval.sandboxLabel ? ' ' : ''}{approval.sandboxLabel ? `Sandbox: ${approval.sandboxLabel}.` : ''}
                  </p>
                )}
                {approval.detailNote && (
                  <p className="mt-2 rounded-lg border border-amber-400/40 bg-amber-500/5 px-3 py-2 text-sm text-amber-100">
                    {approval.detailNote}
                  </p>
                )}
                {preview && (
                  <div className="mt-2 overflow-x-auto rounded-lg border border-lattice-border bg-black/40 py-2">
                    <pre aria-label={`Diff for ${approval.path ?? 'file'}`} className="min-w-0 px-3 font-mono text-xs leading-5">
                      {preview.lines.map((line, i) => (
                        <span key={i} className={`block whitespace-pre-wrap break-all ${diffLineClass(line)}`}>
                          {line || ' '}
                        </span>
                      ))}
                    </pre>
                    {preview.truncated > 0 && (
                      <p className="px-3 pt-1 text-xs text-slate-400">
                        …and {preview.truncated} more diff lines on the device.
                      </p>
                    )}
                  </div>
                )}

                {confirming ? (
                  <div className="mt-3 rounded-lg border border-lattice-border bg-lattice-elevated/60 p-3">
                    <p className="text-sm text-slate-200">
                      {confirming === 'approved'
                        ? `Approve exactly this on ${approval.deviceName}? It applies once, as shown, then the approval is spent.`
                        : `Deny this? Nothing is written or run on ${approval.deviceName}.`}
                    </p>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        disabled={deciding || expiry.expired}
                        onClick={() => void decide(approval, confirming)}
                        className={`min-h-[44px] flex-1 rounded-lg px-4 text-sm font-medium ring-1 transition disabled:opacity-50 ${
                          confirming === 'approved'
                            ? 'bg-neon-cyan/20 text-cyan-100 ring-neon-cyan/40 hover:bg-neon-cyan/30'
                            : 'border border-rose-400/50 text-rose-200 ring-transparent hover:bg-rose-500/10'
                        } ${FOCUS_RING}`}
                      >
                        {deciding
                          ? 'Sending…'
                          : confirming === 'approved'
                            ? 'Yes, approve'
                            : 'Yes, deny'}
                      </button>
                      <button
                        type="button"
                        disabled={deciding}
                        onClick={() => setConfirm(null)}
                        className={`min-h-[44px] flex-1 rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
                      >
                        Back
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={deciding || expiry.expired}
                      aria-label={`Approve… ${approval.summary}`}
                      onClick={() => setConfirm({ id: approval.id, decision: 'approved' })}
                      className={`min-h-[44px] flex-1 rounded-lg bg-neon-cyan/20 px-4 text-sm font-medium text-cyan-100 ring-1 ring-neon-cyan/40 transition hover:bg-neon-cyan/30 disabled:opacity-50 ${FOCUS_RING}`}
                    >
                      Approve…
                    </button>
                    <button
                      type="button"
                      disabled={deciding || expiry.expired}
                      aria-label={`Deny… ${approval.summary}`}
                      onClick={() => setConfirm({ id: approval.id, decision: 'rejected' })}
                      className={`min-h-[44px] flex-1 rounded-lg border border-rose-400/50 px-4 text-sm font-medium text-rose-200 transition hover:bg-rose-500/10 disabled:opacity-50 ${FOCUS_RING}`}
                    >
                      Deny…
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
