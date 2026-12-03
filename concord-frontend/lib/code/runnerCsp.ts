/**
 * CC-SBX-03: the Content-Security-Policy for the isolated runner frame
 * (public/runner/frame.html). Threat model: docs/concord-code/BROWSER_RUNNER_THREAT_MODEL.md.
 *
 * The frame is loaded with sandbox="allow-scripts" (origin "null"). This policy is what
 * keeps the code it runs off the network:
 * - script-src: only the frame's own inline script (by hash) and the vendored Pyodide
 *   files. 'unsafe-eval' is needed because the JS runner builds the user's program with
 *   new Function, and Pyodide needs it too; it is confined to this cookieless frame.
 * - worker-src blob: the frame starts its runner as a blob worker, which inherits this policy.
 * - connect-src: only /pyodide/ (Pyodide fetches its .wasm and standard library). Requests
 *   from a "null" origin carry no cookies.
 * - Nothing else: no images, styles, forms, base, plugins; framed only by Concord itself.
 *
 * The hash is pinned by tests/code-isolated-runner.test.ts, which re-hashes the committed
 * frame.html, so editing the frame without updating this constant fails CI.
 */
export const RUNNER_FRAME_PATH = '/runner/frame.html';
export const RUNNER_FRAME_SCRIPT_SHA256 = '0B1ncI2a1g94m7XSTPQ+Bb8qiTkJjxh8ggtrxDpoA2w=';

/** `origin` is the site origin the browser sees (scheme://host[:port]), no trailing slash. */
export function runnerFrameCsp(origin: string): string {
  const o = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(origin) ? origin : null;
  // An origin we cannot trust to be well formed loads no Pyodide at all: fail closed.
  const py = o ? ` ${o}/pyodide/` : '';
  return [
    `default-src 'none'`,
    `script-src 'sha256-${RUNNER_FRAME_SCRIPT_SHA256}'${py} 'unsafe-eval' 'wasm-unsafe-eval'`,
    `worker-src blob:`,
    `connect-src${py || " 'none'"}`,
    `img-src 'none'`,
    `style-src 'none'`,
    `object-src 'none'`,
    `frame-src 'none'`,
    `base-uri 'none'`,
    `form-action 'none'`,
    `frame-ancestors 'self'`,
  ].join('; ');
}

/** The browser-visible origin of a request, preferring the proxy's forwarded headers. */
export function browserOrigin(headers: { get(name: string): string | null }, fallback: string): string {
  const host = (headers.get('x-forwarded-host') || headers.get('host') || '').split(',')[0].trim();
  const proto = (headers.get('x-forwarded-proto') || '').split(',')[0].trim();
  if (!host) return fallback;
  const scheme = proto === 'http' || proto === 'https' ? proto : new URL(fallback).protocol.replace(':', '');
  return `${scheme}://${host}`;
}
