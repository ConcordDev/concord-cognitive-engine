'use client';

import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { OSM_STYLE, toLngLat, boundsFromLatLngs, esc } from '@/lib/maplibre/osm';
import { hasWebGL2, MAP_NEEDS_WEBGL } from '@/lib/maplibre/webgl';

// Swapped off react-leaflet (Hippocratic-2.1) → MapLibre GL (BSD-3). The public
// API (props below) is unchanged so the ~30 consumers don't need edits.

export interface MapMarker {
  lat: number;
  lng: number;
  label: string;
  popup?: string;
}

export interface MapViewProps {
  center?: [number, number];
  zoom?: number;
  markers?: MapMarker[];
  /** Ordered waypoints to connect with a real route line (e.g. an optimized
   * stop sequence) — separate from `markers` so callers can show both the
   * pins and the path between them without duplicating point data. */
  route?: Array<{ lat: number; lng: number }>;
  className?: string;
  onMarkerClick?: (marker: MapMarker) => void;
}

const ROUTE_SOURCE_ID = 'concord-route-line';
const ROUTE_LAYER_ID = 'concord-route-line-layer';

export default function MapView({
  center = [20, 0],
  zoom = 2,
  markers = [],
  route = [],
  className = '',
  onMarkerClick,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onMarkerClickRef = useRef(onMarkerClick);
  onMarkerClickRef.current = onMarkerClick;

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    if (!hasWebGL2()) { setMapFailed(true); return; }
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: OSM_STYLE,
        center: toLngLat(center),
        zoom,
        attributionControl: { compact: true },
      });
    } catch (e) {
      console.warn('[MapView] map could not start', e);
      setMapFailed(true);
      return;
    }
    try { map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right'); } catch { /* controls optional */ }
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
    // center/zoom only seed the initial view; marker-driven recentering is below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync markers + view whenever the marker set changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const apply = () => {
      // clear prior markers
      markersRef.current.forEach((mk) => mk.remove());
      markersRef.current = [];

      markers.forEach((m) => {
        const popup =
          new maplibregl.Popup({ offset: 24 }).setHTML(
            `<div style="font-size:13px"><strong>${esc(m.label)}</strong>${
              m.popup ? `<p style="margin-top:4px">${esc(m.popup)}</p>` : ''
            }</div>`,
          );
        const marker = new maplibregl.Marker().setLngLat(toLngLat([m.lat, m.lng])).setPopup(popup).addTo(map);
        // MapLibre names every marker element "Map marker" by default;
        // give it the marker's own label so assistive tech can tell
        // places apart (FIX-atlas-007).
        marker.getElement().setAttribute('aria-label', m.label);
        if (onMarkerClickRef.current) {
          marker.getElement().style.cursor = 'pointer';
          // The listener lives on the marker's own DOM element; mk.remove()
          // above (next apply() pass) detaches that element entirely, taking
          // the listener with it — no separate removeEventListener needed.
          marker.getElement().addEventListener('click', (ev) => { // @resource-leak-ok
            ev.stopPropagation();
            onMarkerClickRef.current?.(m);
          });
        }
        markersRef.current.push(marker);
      });

      // Recenter over markers + route points combined, so a route with no
      // separate markers (or vice versa) still frames correctly.
      const framePoints = [
        ...markers.map((m) => [m.lat, m.lng] as [number, number]),
        ...route.map((r) => [r.lat, r.lng] as [number, number]),
      ];
      if (framePoints.length === 1) {
        map.easeTo({ center: toLngLat(framePoints[0]), zoom: 10, duration: 300 });
      } else if (framePoints.length > 1) {
        const b = boundsFromLatLngs(framePoints);
        if (b) map.fitBounds(b, { padding: 40, duration: 300, maxZoom: 12 });
      }
    };

    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [markers, route]);

  // Draw (or clear) the real route line separately from markers — a
  // GeoJSON LineString source/layer rather than per-marker DOM elements,
  // since a route is a path, not a set of independent points.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const apply = () => {
      const existing = map.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;

      // A GeoJSON LineString needs 2+ positions — if the route shrank below
      // that (or is empty), tear the layer/source down rather than feed it
      // an invalid geometry.
      if (route.length < 2) {
        if (map.getLayer(ROUTE_LAYER_ID)) map.removeLayer(ROUTE_LAYER_ID);
        if (existing) map.removeSource(ROUTE_SOURCE_ID);
        return;
      }

      const lineString = {
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'LineString' as const,
          coordinates: route.map((r) => toLngLat([r.lat, r.lng])),
        },
      };
      if (existing) {
        existing.setData(lineString);
      } else {
        map.addSource(ROUTE_SOURCE_ID, { type: 'geojson', data: lineString });
        map.addLayer({
          id: ROUTE_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#22d3ee', 'line-width': 3, 'line-opacity': 0.85, 'line-dasharray': [2, 1] },
        });
      }
    };

    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [route]);

  return (
    <div className={`rounded-lg overflow-hidden border border-white/10 ${className}`} style={{ minHeight: 320 }}>
      <div ref={containerRef} style={{ height: '100%', width: '100%', minHeight: 320, display: mapFailed ? 'none' : undefined }} className="z-0" />
      {mapFailed && (
        <div role="status" className="p-4 text-xs text-gray-300" data-testid="mapview-fallback">
          <p className="font-medium">{MAP_NEEDS_WEBGL} Showing your places as a list instead — the rest of the lens keeps working.</p>
          {markers.length > 0 ? (
            <ul className="mt-3 space-y-1.5 text-left">
              {markers.map((m, i) => (
                <li key={`${m.label}-${i}`}>
                  <button type="button" onClick={() => onMarkerClickRef.current?.(m)} className="underline-offset-2 hover:underline">
                    {m.label}
                  </button>{' '}
                  <span className="font-mono text-gray-400">{m.lat.toFixed(5)}, {m.lng.toFixed(5)}</span>
                  {m.popup ? <span className="text-gray-400"> — {m.popup}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-gray-400">No places with coordinates to list yet.</p>
          )}
          {route.length > 1 && <p className="mt-2 text-gray-400">Route: {route.length} points (line needs the map).</p>}
        </div>
      )}
    </div>
  );
}
