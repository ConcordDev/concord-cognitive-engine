// FIX-atlas-003 remainder pin — MapLibre's worker must be pointed at the
// vendored same-origin worker file.
//
// Failure shape (B11 premise check, 2026-12-04, live): every MapView
// mount logged "Error: Worker failed to load. Check that the worker URL
// is correct." — atlas at page load, ocean identically once its map tab
// mounts. Mechanism: MapLibre's defaultWorkerUrl() derives the URL from
// import.meta.url and returns "" when it is not http(s), which is always
// the case inside the Next.js bundle; the worker was constructed with an
// empty URL. No setWorkerUrl call existed anywhere in the frontend.
//
// This pin fails on the pre-fix tree three ways: lib/maplibre/worker.ts
// does not exist, the vendored worker files under public/maplibre/ do
// not exist, and no map entry point imports the wiring.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('MapLibre worker URL wiring (FIX-atlas-003 remainder)', () => {
  it('worker.ts sets the vendored same-origin worker URL', () => {
    const src = read('lib/maplibre/worker.ts');
    expect(src).toContain("'/maplibre/maplibre-gl-worker.mjs'");
    expect(src).toContain('setWorkerUrl');
  });

  it('the vendored worker pair is served from public/maplibre/', () => {
    const worker = join(root, 'public/maplibre/maplibre-gl-worker.mjs');
    const shared = join(root, 'public/maplibre/maplibre-gl-shared.mjs');
    expect(existsSync(worker)).toBe(true);
    expect(existsSync(shared)).toBe(true);
    // The worker module imports its shared sibling by relative path —
    // the pair must stay adjacent under the same names.
    expect(readFileSync(worker, 'utf8')).toContain('./maplibre-gl-shared.mjs');
  });

  it('every map entry point pulls the wiring in', () => {
    // osm.ts is imported by MapView, TrackMap, ShipmentsMap, PinDropMap.
    expect(read('lib/maplibre/osm.ts')).toContain("import './worker'");
    // DesertOfflineMapView uses maplibre-gl without the osm lib.
    expect(read('components/desert/DesertOfflineMapView.tsx')).toContain(
      "import '@/lib/maplibre/worker'",
    );
  });
});
