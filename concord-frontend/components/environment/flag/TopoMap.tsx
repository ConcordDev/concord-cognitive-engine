'use client';
/** The topo sheet: paper, hillshade, real contour lines and one stake per place. */
import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { boundsFromLatLngs, OSM_STYLE } from '@/lib/maplibre/osm';
import { hasWebGL2 } from '@/lib/maplibre/webgl';
import { contoursIn, stepFor, TERRAIN, TERRAIN_CREDIT } from './contours';
import type { Gauge, Point, Quake } from './data';
import type { Earth, Stake } from './useEarth';
import css from './flag.module.css';

const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    ...OSM_STYLE.sources,
    terrain: { type: 'raster-dem', tiles: [TERRAIN], tileSize: 256, encoding: 'terrarium', maxzoom: 13, attribution: TERRAIN_CREDIT },
    contours: { type: 'geojson', data: EMPTY },
  },
  layers: [
    { id: 'paper', type: 'background', paint: { 'background-color': '#eeefe6' } },
    { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.75, 'raster-contrast': -0.1, 'raster-opacity': 0.62 } },
    { id: 'shade', type: 'hillshade', source: 'terrain', paint: { 'hillshade-exaggeration': 0.32, 'hillshade-shadow-color': '#5d6b58', 'hillshade-highlight-color': '#fffdf3', 'hillshade-accent-color': '#8fa38a' } },
    { id: 'contours', type: 'line', source: 'contours', paint: { 'line-color': '#a8552c', 'line-opacity': ['case', ['get', 'heavy'], 0.75, 0.42], 'line-width': ['case', ['get', 'heavy'], 1.3, 0.7] } },
  ],
};

function stakeEl(s: Stake, chosen: boolean, fresh: boolean) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = css.stake;
  el.style.setProperty('--band', s.band);
  if (chosen) el.dataset.chosen = '';
  if (s.tied) el.dataset.tied = '';
  if (fresh) el.dataset.fresh = '';
  const tag = document.createElement('span');
  tag.textContent = s.name;
  el.append(document.createElement('i'), tag);
  return el;
}

export function TopoMap({ stakes, chosen, fresh, gauges, quakes, placing, pin, goTo, us = false, onPin, onChoose }: {
  stakes: Stake[]; chosen: string | null; fresh: string | null; gauges: Gauge[]; quakes: Quake[]; placing: boolean; pin: Point | null; goTo: Point | null; us?: boolean; onPin: (p: Point) => void; onChoose: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null), map = useRef<maplibregl.Map | null>(null), marks = useRef<maplibregl.Marker[]>([]);
  const scale = useRef<maplibregl.ScaleControl | null>(null);
  const calls = useRef({ onPin, onChoose, placing });
  calls.current = { onPin, onChoose, placing };
  const [broken, setBroken] = useState(false);
  const [step, setStep] = useState<number | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!box.current) return;
    if (!hasWebGL2()) { setBroken(true); return; }
    let m: maplibregl.Map, turn = 0, gone = false;
    try { m = new maplibregl.Map({ container: box.current, style: STYLE, center: [0, 25], zoom: 1.6, attributionControl: { compact: true } }); } catch { setBroken(true); return; }
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    scale.current = new maplibregl.ScaleControl({ unit: 'metric' }); m.addControl(scale.current, 'bottom-right');
    const draw = async () => {
      const mine = ++turn, zoom = m.getZoom(), b = m.getBounds();
      const src = m.getSource('contours') as maplibregl.GeoJSONSource | undefined;
      if (zoom < 5) { src?.setData(EMPTY); setStep(null); return; } // the whole world's contours are only noise
      const data = await contoursIn({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }, zoom);
      if (mine !== turn || gone) return;
      src?.setData(data); setStep(data.features.length ? stepFor(zoom) : null);
    };
    m.on('load', () => { setReady(true); void draw(); });
    m.on('moveend', () => { if (m.isStyleLoaded() || m.getSource('contours')) void draw(); });
    m.on('click', (e) => { if (calls.current.placing) calls.current.onPin({ lat: Number(e.lngLat.lat.toFixed(6)), lon: Number(e.lngLat.wrap().lng.toFixed(6)) }); });
    const fit = new ResizeObserver(() => m.resize());
    fit.observe(box.current);
    return () => { gone = true; fit.disconnect(); marks.current = []; map.current = null; m.remove(); };
  }, []);

  useEffect(() => { scale.current?.setUnit(us ? 'imperial' : 'metric'); }, [us]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    marks.current.forEach((k) => k.remove());
    const add = (el: HTMLElement, p: Point, anchor: maplibregl.PositionAnchor) => { const k = new maplibregl.Marker({ element: el, anchor }).setLngLat([p.lon, p.lat]).addTo(m); marks.current.push(k); return k; };
    const dot = (cls: string, title: string, text = '') => { const el = document.createElement('span'); el.className = cls; el.title = title; el.textContent = text; return el; };
    for (const q of quakes) add(dot(css.quake, `Earthquake, magnitude ${q.magnitude}. ${q.place ?? ''}`, q.magnitude?.toFixed(1)), { lat: q.latitude, lon: q.longitude }, 'center');
    for (const g of gauges) add(dot(css.gauge, `River gauge: ${g.name}`), { lat: g.latitude, lon: g.longitude }, 'center');
    marks.current = marks.current.slice();
    for (const s of stakes) {
      const el = stakeEl(s, s.id === chosen, s.id === fresh);
      add(el, s, 'bottom-left');
      el.setAttribute('aria-label', `${s.name}${s.tied ? ', visited' : ', no visits yet'}`);
      el.onclick = (e) => { e.stopPropagation(); calls.current.onChoose(s.id); };
    }
    if (pin) {
      const k = add(dot(css.pin, 'New place'), pin, 'bottom');
      k.setDraggable(true);
      k.on('dragend', () => { const at = k.getLngLat().wrap(); calls.current.onPin({ lat: Number(at.lat.toFixed(6)), lon: Number(at.lng.toFixed(6)) }); });
    }
  }, [stakes, chosen, fresh, gauges, quakes, pin, ready]);

  // Frame every place once, then go where the person goes.
  const framed = useRef(false);
  const at = stakes.find((s) => s.id === chosen);
  const target = goTo ?? (at ? { lat: at.lat, lon: at.lon } : null);
  const key = target ? `${target.lat},${target.lon}` : '';
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (key) { const [lat, lon] = key.split(',').map(Number); framed.current = true; m.easeTo({ center: [lon, lat], zoom: Math.max(m.getZoom(), 12), duration: still ? 0 : 700 }); return; }
    const all = boundsFromLatLngs(stakes.map((s) => [s.lat, s.lon]));
    if (all && !framed.current) { framed.current = true; m.fitBounds(all, { padding: { top: 120, bottom: 90, left: 40, right: Math.min(170, m.getContainer().clientWidth * 0.3) }, maxZoom: 12, duration: 0 }); }
  }, [key, ready, stakes]);

  if (broken) return <div className={css.noMap}><p>The map needs WebGL, which this browser has switched off. Your places still work from the list.</p></div>;
  return (
    <div className={css.sheet} data-placing={placing || undefined}>
      <div ref={box} className={css.canvas} role="application" aria-label="Map of your places" />
      {step && <p className={css.legend}>Contours every {step} m{us ? ` (${Math.round(step * 3.28084)} ft)` : ''}</p>}
    </div>
  );
}
/** The same sheet under a room, so a list of places always sits beside where they are. */
export function RoomMap({ earth }: { earth: Earth }) {
  const cards = earth.now?.r?.cards;
  return <div className={css.roomMap}><TopoMap stakes={earth.stakes} chosen={earth.chosen?.id ?? null} fresh={null} gauges={cards?.river.ok ? cards.river.gauges : NO_GAUGES} quakes={cards?.quakes.ok ? cards.quakes.events : NO_QUAKES} placing={false} pin={null} goTo={null} us={earth.units === 'us'} onPin={() => undefined} onChoose={earth.choose} /></div>;
}
const NO_GAUGES: Gauge[] = [], NO_QUAKES: Quake[] = [];
export default TopoMap;
