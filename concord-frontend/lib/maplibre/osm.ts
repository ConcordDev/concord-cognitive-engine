// Shared MapLibre GL basemap config for the Concord map components.
//
// We swapped off react-leaflet (Hippocratic-2.1, a non-OSI "ethical source" license)
// to MapLibre GL (BSD-3) — see docs/LICENSING.md. The four map components
// (common/MapView, aviation/TrackMap, logistics/ShipmentsMap, government/PinDropMap)
// share this OSM raster basemap so the appearance is identical to the old Leaflet
// OpenStreetMap tile layer. MapLibre is a WebGL renderer; a `raster` source pointed
// at the OSM tile endpoint reproduces the same basemap with no API key.
//
// NOTE: MapLibre uses [lng, lat] order (GeoJSON convention), the OPPOSITE of Leaflet's
// [lat, lng]. The helpers below make the conversion explicit so callers don't transpose.

import type { StyleSpecification } from 'maplibre-gl';
// Side effect: point MapLibre at the vendored same-origin worker before
// any map component creates a Map (see worker.ts — the bundled default
// worker URL resolves to "" and every worker load fails).
import './worker';
import { isAirgapEnabled, resolveLocalTileUrl } from '../airgap';

// OpenStreetMap raster basemap. MapLibre drops Leaflet's {s} subdomain token — the
// canonical single-host tile endpoint is used instead (OSM deprecated subdomains).
const PUBLIC_OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'; // @env-config-ok: OSM tile template

/**
 * The tile template to use, or null for "no tiles".
 * Connected builds default to public OSM (NEXT_PUBLIC_CONCORD_TILE_URL
 * overrides). Air-gap builds (NEXT_PUBLIC_CONCORD_AIRGAP=1) use only a
 * local/relative NEXT_PUBLIC_CONCORD_TILE_URL; without one the basemap
 * renders as an honest blank background instead of dialling OSM.
 */
export function resolveTileUrl(): string | null {
  if (isAirgapEnabled()) {
    return resolveLocalTileUrl(process.env.NEXT_PUBLIC_CONCORD_TILE_URL);
  }
  return process.env.NEXT_PUBLIC_CONCORD_TILE_URL || PUBLIC_OSM_TILES;
}

export function getOsmStyle(): StyleSpecification {
  const tiles = resolveTileUrl();
  if (!tiles) {
    return {
      version: 8,
      sources: { osm: { type: 'raster', tiles: [], tileSize: 256 } },
      layers: [{ id: 'osm', type: 'background', paint: { 'background-color': '#0b1220' } }],
    } as StyleSpecification;
  }
  return {
    version: 8,
    sources: {
      osm: {
        type: 'raster',
        tiles: [tiles],
        tileSize: 256,
        ...(tiles === PUBLIC_OSM_TILES
          ? { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }
          : {}),
      },
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
  };
}

// Evaluated at module load: in an air-gap build the public env flag is
// baked in, so existing consumers of the constant get the gated style.
export const OSM_STYLE: StyleSpecification = getOsmStyle();

/** Leaflet [lat, lng] → MapLibre [lng, lat]. */
export function toLngLat(latLng: [number, number]): [number, number] {
  return [latLng[1], latLng[0]];
}

/** Compute a MapLibre LngLatBounds tuple [[w,s],[e,n]] from Leaflet [lat,lng] points. */
export function boundsFromLatLngs(
  points: Array<[number, number]>,
): [[number, number], [number, number]] | null {
  if (!points.length) return null;
  let minLat = Infinity, minLng = Infinity, maxLat = -Infinity, maxLng = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return [[minLng, minLat], [maxLng, maxLat]];
}

/** Minimal HTML escaper for popup content (we build popups as HTML strings). */
export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
