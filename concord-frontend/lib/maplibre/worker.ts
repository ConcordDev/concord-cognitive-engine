// MapLibre worker URL wiring (FIX-atlas-003 remainder, B11 premise check
// 2026-12-04).
//
// MapLibre GL derives its default worker URL from `import.meta.url` and
// returns "" when that URL is not http(s) — which is always the case
// inside the Next.js bundle, where the bundler shims `import.meta.url`.
// Every map mount therefore constructed its worker with an empty URL and
// logged "Error: Worker failed to load. Check that the worker URL is
// correct." (atlas at page load; ocean identically once its map tab
// mounts — the failure is MapView-family-wide, not atlas-local).
//
// The cure points MapLibre at the worker vendored under public/maplibre/
// (maplibre-gl-worker.mjs, copied from the maplibre-gl dist at the
// version package-lock.json pins — the 6.16.0 worker is self-contained;
// its shared sibling ships as an empty stub). Same-origin keeps it
// inside the CSP `worker-src 'self' blob:` the middleware already
// sends. When maplibre-gl is upgraded, re-copy the worker from the new
// dist; tests/maplibre-worker-url.test.ts pins the vendored header
// version against the lockfile so a drift fails loudly.

import * as maplibregl from 'maplibre-gl';

export const MAPLIBRE_WORKER_URL = '/maplibre/maplibre-gl-worker.mjs';

if (typeof window !== 'undefined') {
  try {
    maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);
  } catch {
    // A partial maplibre-gl mock (unit tests) has no setWorkerUrl export
    // and throws on access; the real library always provides it.
  }
}
