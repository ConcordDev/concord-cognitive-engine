'use client';

/**
 * SystemStatus — Always-visible system status indicator.
 *
 * Shows:
 * - Backend reachable status
 * - Auth mode
 * - Recent errors (from requestErrors store)
 * - "No silent failures" guarantee
 */

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import { cn } from '@/lib/utils';
import { useCookieConsentVisible } from '@/lib/first-run';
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
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const [expanded, setExpanded] = useState(false);
  // The Topbar health indicator opens this panel (SYSTEM_STATUS_OPEN_EVENT).
  useEffect(() => {
    const open = () => setExpanded(true);
    window.addEventListener(SYSTEM_STATUS_OPEN_EVENT, open);
    return () => window.removeEventListener(SYSTEM_STATUS_OPEN_EVENT, open);
  }, []);

  // The CookieConsent notice shares this bottom-left corner while a first-time
  // visitor hasn't answered it yet. It outranks this "always-visible" status
  // pill (it's a blocking first-run gate; this is passive chrome), so — rather
  // than let it silently paint over us at the same z-index-less coordinates —
  // step up out of its way for as long as it's showing. `bottom-36` clears the
  // ~140px-tall consent card with margin; `bottom-4` is the normal resting spot.
  const cookieBannerVisible = useCookieConsentVisible();
  const bottomOffsetClass = cookieBannerVisible ? 'bottom-36' : 'bottom-4';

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
  // Topbar's health indicator; this corner only speaks up when the backend is
  // unreachable or a critical request failed. While /api/status is still
  // loading, stay silent (neutral) — do not flash Unreachable.
  const showUnreachable = statusSettled && isBackendDown;
  if (!showUnreachable && isHealthy && !hasErrors && !expanded) return null;
  if (!statusSettled && !hasErrors && !expanded) return null;

  return (
    <div
      style={{ zIndex: Z_INDEX.STATUS }}
      className={cn(
        'fixed left-4 rounded-lg border shadow-lg text-sm max-w-sm transition-[bottom] duration-300',
        collapsed ? 'lg:left-20' : 'lg:left-64',
        bottomOffsetClass,
        showUnreachable ? 'bg-red-950/90 border-red-500/40' : 'bg-lattice-surface border-lattice-border'
      )}
    >
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="flex items-center gap-2 w-full min-h-11 px-3 py-2"
      >
        {showUnreachable ? (
          <WifiOff className="w-4 h-4 text-red-400" />
        ) : (
          <Wifi className="w-4 h-4 text-neon-green" />
        )}
        <span className={cn('font-medium', !expanded && 'max-sm:sr-only', showUnreachable ? 'text-red-300' : 'text-white')}>
          {showUnreachable ? 'Backend Unreachable' : !statusSettled ? 'Checking backend…' : 'System Status'}
        </span>
        {hasErrors && (
          <span
            className="ml-auto px-1.5 py-0.5 bg-red-500/20 text-red-400 rounded-full text-xs"
            title={`${criticalCount} failed requests recorded (server errors, timeouts, network failures) — expand for the list`}
          >
            {criticalCount}
          </span>
        )}
        {expanded ? (
          <ChevronDown className="w-4 h-4 ml-auto text-gray-400" />
        ) : (
          <ChevronUp className="w-4 h-4 ml-auto text-gray-400" />
        )}
      </button>

      {/* Expanded content */}
      {expanded && (
        <div className="px-3 pb-3 space-y-2 border-t border-lattice-border/50 pt-2">
          {/* Backend status */}
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-400">Backend:</span>
            <span className={showUnreachable ? 'text-red-400' : 'text-neon-green'}>
              {showUnreachable
                ? ((backendError as Error)?.message || 'Unreachable')
                : !statusSettled
                  ? 'Checking…'
                  : 'Connected'}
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
                  className="text-xs text-gray-400 hover:text-white"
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
            onClick={() => setExpanded(false)}
            className="w-full text-center text-xs text-gray-400 hover:text-gray-300 pt-1"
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
