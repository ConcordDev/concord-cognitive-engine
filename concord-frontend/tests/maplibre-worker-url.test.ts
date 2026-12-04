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

  it('the vendored worker is served from public/maplibre/ at the lockfile version', () => {
    const worker = join(root, 'public/maplibre/maplibre-gl-worker.mjs');
    expect(existsSync(worker)).toBe(true);
    // Version lockstep: the vendored worker's header version must equal
    // the maplibre-gl version package-lock.json pins for the production
    // build — a worker from another release under the bundled main
    // thread is a mismatch (desk hold on PR #2879, 2026-12-04).
    const header = readFileSync(worker, 'utf8').slice(0, 400);
    const vendored = header.match(/maplibre-gl-js\/blob\/v([\d.]+)\//)?.[1];
    const lock = JSON.parse(read('package-lock.json'));
    const pinned = lock.packages?.['node_modules/maplibre-gl']?.version;
    expect(vendored).toBeTruthy();
    expect(vendored).toBe(pinned);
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
