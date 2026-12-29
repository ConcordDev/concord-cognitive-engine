/**
 * instrumentation-client.ts — Next.js 15+ browser-side Sentry init.
 *
 * Replaces the deprecated sentry.client.config.js (which still works under
 * Webpack but breaks under Turbopack). Next runs this once per page load
 * before any other client code.
 *
 * Privacy invariants preserved from the legacy file:
 *   - Error-only: no performance tracing, no session replay, no user tracking
 *   - sendDefaultPii false
 *   - beforeSend strips event.user and event.request.cookies
 */

import * as Sentry from '@sentry/nextjs';
import { isAirgapEnabled, isLocalOrInternalHost } from './lib/airgap';

// R3F v9 + React 19 native compat — the React-18-internals shim that
// lived here through the walkthrough is no longer needed.

// Walkthrough hotfix — @monaco-editor/loader fires a window 'error'
// Event when its CDN is unreachable (no body, no proper Error
// object). The bare Event escapes React's render boundary and gets
// counted as a fatal pageerror — crashing the /lenses/code lens for
// every user without CDN access. Swallow Monaco-loader error events
// specifically; surface everything else.
if (typeof window !== 'undefined') {
  window.addEventListener('error', (ev) => {
    const target = ev?.target as { src?: string; tagName?: string } | null;
    const src = target?.src ?? '';
    if (target?.tagName === 'SCRIPT' && /monaco|@monaco-editor|jsdelivr|unpkg.*monaco|cdn.+monaco/i.test(src)) {
      ev.stopImmediatePropagation();
      ev.preventDefault();
      // Quiet client-side log for ops.
      console.warn('[Monaco] loader fetch failed, editor will be unavailable:', src);
    }
  }, true);
}

const rawClientDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
// Air-gap (census): skip Sentry init offline unless the DSN is local.
const clientDsn = rawClientDsn && isAirgapEnabled()
  ? (() => { try { return isLocalOrInternalHost(new URL(rawClientDsn).hostname) ? rawClientDsn : undefined; } catch { return undefined; } })()
  : rawClientDsn;
if (clientDsn) {
  Sentry.init({
    dsn: clientDsn,
    enabled: true,
    tracesSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    replaysSessionSampleRate: 0,
    sendDefaultPii: false,
    beforeSend(event) {
      delete event.user;
      if (event.request?.cookies) delete event.request.cookies;
      return event;
    },
  });
}

/**
 * Optional: capture router transitions when @sentry/nextjs exposes the
 * helper. Falls back to a no-op when the SDK version doesn't ship it.
 */
export const onRouterTransitionStart =
  typeof Sentry.captureRouterTransitionStart === 'function'
    ? Sentry.captureRouterTransitionStart
    : undefined;
