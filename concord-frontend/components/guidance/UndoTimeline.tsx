'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock3, LockKeyhole, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { withErrorBoundary } from '@/components/common/ErrorBoundary';
import { useOnlineStatus } from '@/components/common/OfflineIndicator';
import {
  approvalDate,
  fetchUndoJournal,
  groupUndoJournal,
  UNDO_APPROVALS_FLAGGED,
  UNDO_APPROVAL_ENDPOINT,
  UNDO_JOURNAL_KEY,
  undoApprovalClient,
  undoFailureMessage,
  undoJournalEntry,
  type UndoJournalEntry,
} from '@/lib/cockpit/undo-journal';
import styles from './UndoTimeline.module.css';

interface UndoTimelineProps {
  compact?: boolean;
  limit?: number;
  onViewFull?: () => void;
}

function UndoTimeline({ compact = false, limit = compact ? 4 : 200, onViewFull }: UndoTimelineProps) {
  const queryClient = useQueryClient();
  const { isOnline } = useOnlineStatus();
  const [undoing, setUndoing] = useState<Set<string>>(new Set());
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [approval, setApproval] = useState<Record<string, Awaited<ReturnType<typeof undoApprovalClient.load>>>>({});
  const journal = useQuery({
    queryKey: [...UNDO_JOURNAL_KEY, limit],
    queryFn: () => fetchUndoJournal(limit),
    refetchInterval: 30_000,
    retry: false,
  });
  const entries = compact ? journal.data?.entries.slice(0, limit) : journal.data?.entries;
  const groups = groupUndoJournal(entries ?? []);

  const undo = async (entry: UndoJournalEntry) => {
    setUndoing((current) => new Set(current).add(entry.id));
    setRowErrors((current) => ({ ...current, [entry.id]: '' }));
    try {
      await undoJournalEntry(entry.id);
      setConfirmed((current) => new Set(current).add(entry.id));
      queryClient.invalidateQueries({ queryKey: UNDO_JOURNAL_KEY });
    } catch (error) {
      setRowErrors((current) => ({ ...current, [entry.id]: undoFailureMessage(error) }));
    } finally {
      setUndoing((current) => {
        const next = new Set(current);
        next.delete(entry.id);
        return next;
      });
    }
  };

  useEffect(() => {
    if (!UNDO_APPROVALS_FLAGGED || !journal.data) return;
    let active = true;
    void Promise.all(
      journal.data.entries
        .filter((entry) => !entry.undoable && !entry.approval)
        .map(async (entry) => {
          const details = await undoApprovalClient.load(entry.id);
          return [entry.id, details] as const;
        }),
    ).then((loaded) => {
      if (active) setApproval(Object.fromEntries(loaded));
    });
    return () => { active = false; };
  }, [journal.data]);

  if (journal.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading agent activity" className={`${styles.root} p-4 space-y-3`}>
        {[0, 1, 2].map((row) => (
          <div key={row} className={`${styles.skeleton} h-16 rounded-xl`} />
        ))}
      </div>
    );
  }

  if (journal.error) {
    const status = (journal.error as { statusCode?: number }).statusCode;
    const headline = status === 401
      ? 'Sign in to view agent activity.'
      : status === 403
        ? 'This account cannot view the agent journal.'
        : isOnline
          ? 'Agent activity could not be loaded.'
          : 'You are offline. Agent activity is not available.';
    return (
      <div className={`${styles.root} p-4`} role="alert">
        <p className="font-medium text-white">{headline}</p>
        <p className="mt-1 text-sm text-gray-300">Nothing was changed. Reconnect or try the journal again.</p>
        <button
          type="button"
          onClick={() => journal.refetch()}
          className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 px-4 text-sm text-white hover:bg-white/10"
        >
          <RefreshCw className="h-4 w-4" aria-hidden /> Retry
        </button>
      </div>
    );
  }

  if (!groups.length) {
    return (
      <div className={`${styles.root} p-5 text-center`}>
        <Clock3 className="mx-auto h-5 w-5 text-[#ffe6be]" aria-hidden />
        <p className="mt-2 font-medium text-white">No agent actions yet</p>
        <p className="mt-1 text-sm text-gray-300">Actions from ConKay appear here with their undo and approval trail.</p>
        <Link href="/lenses/conkay" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[#ffe6be] px-4 text-sm font-semibold text-[#21170e]">
          Ask ConKay
        </Link>
      </div>
    );
  }

  return (
    <section className={`${styles.root} ${compact ? 'p-1' : 'p-4 sm:p-5'}`} aria-label="Agent action timeline">
      <div className="flex items-center justify-between gap-3 px-1">
        <div>
          <h2 className="font-semibold text-white">{compact ? 'Recent activity' : 'Agent activity'}</h2>
          <p className="text-xs text-gray-300">Only actions from your account.</p>
        </div>
        {onViewFull && (
          <button type="button" onClick={onViewFull} className="min-h-11 shrink-0 px-2 text-sm text-[#ffe6be] underline-offset-4 hover:underline">
            View full trail
          </button>
        )}
      </div>

      {journal.data && journal.data.omitted > 0 && (
        <p role="status" className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          {journal.data.omitted} activity {journal.data.omitted === 1 ? 'entry was' : 'entries were'} incomplete and could not be shown.
        </p>
      )}

      <div className="mt-3 space-y-5">
        {groups.map((group) => (
          <div key={group.dayKey}>
            <h3 className="px-1 text-xs font-semibold uppercase tracking-[0.14em] text-gray-400">{group.dayLabel}</h3>
            {group.sessions.map((session) => (
              <div key={session.key} className="mt-2">
                <div className="flex items-center gap-2 px-1 text-xs text-gray-300">
                  <span className="h-px flex-1 bg-white/10" />
                  <span className="max-w-[75%] truncate">{session.label}</span>
                  <span className="h-px flex-1 bg-white/10" />
                </div>
                <div className="mt-2 overflow-hidden rounded-xl border border-white/10 bg-[#111722]/80">
                  {session.entries.map((entry) => {
                    const done = entry.status === 'undone' || confirmed.has(entry.id);
                    const busy = undoing.has(entry.id);
                    const blocked = !entry.undoable || entry.uncertain || entry.status !== 'available';
                    const at = entry.undoneAt || entry.createdAt;
                    const when = new Date(at * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
                    const details = approval[entry.id] || entry.approval;
                    return (
                      <article key={entry.id} className={`${styles.entry} p-3 sm:p-4`}>
                        <div className="flex items-start gap-3">
                          <div className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${done ? 'bg-emerald-500/15 text-emerald-300' : 'bg-[#ffe6be]/10 text-[#ffe6be]'}`}>
                            {done ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : blocked ? <LockKeyhole className="h-4 w-4" aria-hidden /> : <RotateCcw className="h-4 w-4" aria-hidden />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                              <p className="font-medium text-white">{entry.label || entry.tool}</p>
                              <time className="shrink-0 text-xs text-gray-400">{when}</time>
                            </div>
                            <p className="mt-1 break-all font-mono text-xs text-gray-400">{entry.tool}</p>

                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              {done ? (
                                <span className="inline-flex min-h-11 items-center gap-2 text-sm text-emerald-300">
                                  <CheckCircle2 className="h-4 w-4" aria-hidden /> Undone — confirmed by the server
                                </span>
                              ) : entry.undoable && !entry.uncertain ? (
                                <button
                                  type="button"
                                  disabled={busy || !isOnline}
                                  aria-label={`Undo ${entry.label || entry.tool}`}
                                  onClick={() => undo(entry)}
                                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#ffe6be]/35 bg-[#ffe6be]/10 px-4 text-sm font-semibold text-[#ffe6be] hover:bg-[#ffe6be]/20 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <RotateCcw className="h-4 w-4" aria-hidden />
                                  {busy ? 'Undoing…' : isOnline ? 'Undo' : 'Undo available online'}
                                </button>
                              ) : (
                                <span className="inline-flex min-h-11 items-center gap-2 text-sm text-gray-300">
                                  <LockKeyhole className="h-4 w-4" aria-hidden />
                                  {entry.uncertain ? 'Outcome unknown — retry is disabled' : 'Can’t be undone'}
                                </span>
                              )}
                            </div>

                            {rowErrors[entry.id] && (
                              <p role="alert" className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-200">
                                {rowErrors[entry.id]} Retry only if the reason is resolved.
                              </p>
                            )}

                            {!entry.undoable && !entry.uncertain && (
                              <details className={`${styles.approval} mt-2 rounded-lg bg-black/20 p-3 text-xs text-gray-300`}>
                                <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-left font-medium text-white">
                                  <ShieldCheck className="h-4 w-4 text-[#ffe6be]" aria-hidden />
                                  Approval and exact arguments
                                </summary>
                                {details ? (
                                  <dl className="mt-2 space-y-2">
                                    <div><dt className="text-gray-400">Approved by</dt><dd>{details.actorLabel || details.actorId}</dd></div>
                                    <div><dt className="text-gray-400">Approved at</dt><dd>{approvalDate(details.approvedAt).toLocaleString()}</dd></div>
                                    <div><dt className="text-gray-400">Exact arguments</dt><dd><pre>{JSON.stringify(details.arguments, null, 2)}</pre></dd></div>
                                  </dl>
                                ) : (
                                  <p>
                                    {UNDO_APPROVALS_FLAGGED
                                      ? 'Approval details were requested from the typed adapter, but no record was returned.'
                                      : 'The current journal API does not return signed approval details.'}
                                    {' '}Required future endpoint: <code>{UNDO_APPROVAL_ENDPOINT}</code>.
                                  </p>
                                )}
                              </details>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

const WrappedUndoTimeline = withErrorBoundary(UndoTimeline);
export { WrappedUndoTimeline as UndoTimeline };
