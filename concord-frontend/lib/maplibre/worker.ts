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
// (maplibre-gl-worker.mjs + its maplibre-gl-shared.mjs sibling, copied
// from the installed maplibre-gl dist). Same-origin keeps it inside the
// CSP `worker-src 'self' blob:` the middleware already sends. When
// maplibre-gl is upgraded, re-copy both files from
// node_modules/maplibre-gl/dist/ so the vendored pair stays in step
// with the bundled library.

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
