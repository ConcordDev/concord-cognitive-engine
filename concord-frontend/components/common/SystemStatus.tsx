'use client';

/**
 * SystemStatus — reports failures alongside the shell's connection notice.
 *
 * Shows:
 * - Backend reachable status
 * - Auth mode
 * - Recent errors (from requestErrors store)
 * - "No silent failures" guarantee
 */

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import { cn } from '@/lib/utils';
import { useTopbarPopover } from '@/components/shell/topbar/useTopbarPopover';
import { Z_INDEX } from '@/lib/ui/z-index';
import { useClientConfig } from '@/hooks/useClientConfig';
import { Wifi, WifiOff, Shield, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';

interface StatusResponse {
  ok: boolean;
  infrastructure?: {
    auth?: {
      mode?: string;
      usesJwt?: boolean;
      usesApiKey?: boolean;
    };
  };
  version?: string;
}

export const SYSTEM_STATUS_OPEN_EVENT = 'concord:system-status-open';

function SystemStatus() {
  const requestErrors = useUIStore((s) => s.requestErrors);
  const clearRequestErrors = useUIStore((s) => s.clearRequestErrors);
  const authPosture = useUIStore((s) => s.authPosture);
  const { open: expanded, setOpen, dismiss, triggerProps, panelProps } = useTopbarPopover();
  // The Topbar health indicator opens this panel (SYSTEM_STATUS_OPEN_EVENT).
  useEffect(() => {
    const open = () => setOpen(true);
    window.addEventListener(SYSTEM_STATUS_OPEN_EVENT, open);
    return () => window.removeEventListener(SYSTEM_STATUS_OPEN_EVENT, open);
  }, [setOpen]);

  // Shell-diet: this mounts on every page for every user, so the cadence is
  // server-tunable without a rebuild via /api/config/client (see
  // hooks/useClientConfig.ts) instead of a hardcoded constant.
  const { poll } = useClientConfig();

  const {
    data: status,
    isError: isBackendDown,
    isPending,
    isFetched,
    error: backendError,
  } = useQuery<StatusResponse>({
    queryKey: ['system-status'],
    queryFn: async () => {
      const res = await api.get('/api/status');
      return res.data;
    },
    refetchInterval: shellPoll(poll.systemStatusMs, { authRequired: false }),
    retry: shellRetry,
  });

  // Pending/unsettled must not read as Unreachable — only a failed fetch does.
  const statusSettled = isFetched && !isPending;
  const isHealthy = Boolean(status?.ok) && !isBackendDown;

  // Filter errors: only show critical ones (500+, timeouts, network
  // errors) — the scope this counter's own label states. Suppress:
  // 404 resource lookups, 401 auth checks, WebSocket reconnects, and
  // every other answered 4xx. NU-F3: a lens macro's business-rule
  // refusal ("no events", "out of bounds", "recording too short") is
  // the server answering correctly at 400/409/422, and the old
  // fall-through counted each one as a "failed request" against a
  // label that scopes the counter to server errors, timeouts and
  // network failures — none of which a refusal is. A recorded handler
  // defect (reason 'handler_defect') is a genuine server defect and
  // stays counted whatever its HTTP status.
  const criticalErrors = requestErrors.filter((err) => {
    if (err.reason === 'handler_defect') return true; // server defect, recorded for this list by name
    if (!err.status) return true; // network errors are critical
    if (err.status >= 500) return true; // server errors are critical
    if (err.status === 408 || err.status === 504) return true; // timeouts
    return false; // answered 4xx: expected responses and business refusals are not counted
  });
  // The badge shows the real count; only the list is capped at the latest 5.
  const recentErrors = criticalErrors.slice(-5);
  const criticalCount = criticalErrors.length;
  const hasErrors = criticalCount > 0;

  // Nothing to report: render nothing. Healthy status already lives in the
  // health indicator; this row only speaks up when the backend is
  // unreachable or a critical request failed. While /api/status is still
  // loading, stay silent (neutral) — do not flash Unreachable.
  const showUnreachable = statusSettled && isBackendDown;
  if (!showUnreachable && isHealthy && !hasErrors && !expanded) return null;
  if (!statusSettled && !hasErrors && !expanded) return null;

  return (
    <div className="text-sm peer-[.notice]:[&_.status-label]:sr-only">
      {/* Header */}
      <button
        {...triggerProps}
        title="Connection details"
        className="flex items-center justify-center gap-2 min-h-11 w-24 px-2 rounded-xl hover:bg-white/10"
      >
        {!isHealthy ? (
          <WifiOff className="w-4 h-4" />
        ) : (
          <Wifi className="w-4 h-4 text-neon-green" />
        )}
        <span className="status-label absolute inset-y-0 left-0 right-24 flex items-center justify-center font-medium">
          {showUnreachable ? 'Backend Unreachable' : !statusSettled ? 'Checking backend…' : 'System Status'}
        </span>
        {hasErrors && (
          <span
            className="px-1.5 py-0.5 bg-white/10 rounded-full text-xs tabular-nums"
            title={`${criticalCount} failed requests recorded (server errors, timeouts, network failures) — expand for the list`}
          >
            {criticalCount}
          </span>
        )}
        {expanded ? (
          <ChevronUp className="w-4 h-4" />
        ) : (
          <ChevronDown className="w-4 h-4" />
        )}
      </button>

      {/* Expanded content */}
      {expanded && (
        <div {...panelProps} role="region" aria-label="Connection details" style={{ zIndex: Z_INDEX.STATUS }}
          className="absolute top-full inset-x-0 mx-auto max-w-sm max-h-[calc(100dvh-12rem)] overflow-y-auto overscroll-contain rounded-b-2xl border border-white/15 bg-[#101620] text-white shadow-xl p-4 space-y-2">
          {/* Backend status */}
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-400">Backend:</span>
            <span className={cn('text-right break-words', isHealthy ? 'text-neon-green' : 'text-amber-100')}>
              {showUnreachable
                ? ((backendError as Error)?.message || 'Unreachable')
                : !statusSettled
                  ? 'Checking…'
                  : isHealthy ? 'Connected' : 'Unavailable'}
            </span>
          </div>

          {/* Auth mode */}
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-400">Auth Mode:</span>
            <span className="flex items-center gap-1 text-gray-300">
              <Shield className="w-3 h-3" />
              {authPosture?.mode || status?.infrastructure?.auth?.mode || 'unknown'}
            </span>
          </div>

          {/* Version */}
          {status?.version && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-400">Version:</span>
              <span className="text-gray-300">{status.version}</span>
            </div>
          )}

          {/* Recent errors */}
          {hasErrors && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 text-amber-400" />
                  Recent Errors
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    clearRequestErrors();
                  }}
                  className="min-h-11 min-w-11 text-xs text-gray-300 hover:text-white"
                >
                  Clear
                </button>
              </div>
              <p className="text-xs text-gray-400">
                {criticalCount} failed request{criticalCount === 1 ? '' : 's'} recorded since this page
                loaded — server errors, timeouts, and network failures. Expected responses
                (404 lookups, 401 auth checks, 403s handled elsewhere, and answered
                business refusals) are not counted.
              </p>
              {criticalCount > recentErrors.length && (
                <p className="text-xs text-gray-400">
                  Showing latest {recentErrors.length} of {criticalCount}
                </p>
              )}
              {recentErrors.map((err) => (
                <div
                  key={err.id}
                  className="text-xs p-1.5 rounded bg-red-500/10 border border-red-500/20"
                >
                  <div className="flex items-center gap-1">
                    <span className="text-red-400 font-mono">{err.status || '???'}</span>
                    <span className="text-gray-400 truncate">
                      {err.method} {err.path}
                    </span>
                  </div>
                  <p className="text-red-300 truncate mt-0.5">{err.reason || err.message}</p>
                </div>
              ))}
            </div>
          )}

          {/* Close */}
          <button
            onClick={dismiss}
            className="w-full min-h-11 text-center text-sm text-gray-300 hover:text-white"
          >
            Collapse
          </button>
        </div>
      )}
    </div>
  );
}

import { withErrorBoundary } from '@/components/common/ErrorBoundary';
import { shellPoll, shellRetry } from '@/lib/shell-poll';
const _WrappedSystemStatus = withErrorBoundary(SystemStatus);
export { _WrappedSystemStatus as SystemStatus };
