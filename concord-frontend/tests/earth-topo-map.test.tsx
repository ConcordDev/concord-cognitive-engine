/// <reference types="@testing-library/jest-dom/vitest" />
// The topo sheet: contour maths, import and export, and the markers on it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import React from 'react';

const m = vi.hoisted(() => ({ gl: true, on: {} as Record<string, (e?: unknown) => void>, marks: [] as { el: HTMLElement; at: number[] }[], drawn: [] as unknown[], ease: vi.fn(), fit: vi.fn(), unit: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('@/lib/maplibre/webgl', () => ({ hasWebGL2: () => m.gl, MAP_NEEDS_WEBGL: '' }));
vi.mock('maplibre-gl', () => ({
  Map: class { addControl() {} on(k: string, f: () => void) { m.on[k] = f; } getZoom() { return 12; } getBounds() { return { getWest: () => -74, getEast: () => -73.99, getSouth: () => 41.99, getNorth: () => 42 }; } getSource() { return { setData: (d: unknown) => m.drawn.push(d) }; } isStyleLoaded() { return true; } getContainer() { return { clientWidth: 800 }; } resize() {} remove() {} easeTo = m.ease; fitBounds = m.fit; },
  Marker: class { el: HTMLElement; at: number[] = []; constructor(o: { element: HTMLElement }) { this.el = o.element; } setLngLat(at: number[]) { this.at = at; return this; } addTo() { m.marks.push(this); return this; } remove() { m.marks = m.marks.filter((k) => k !== (this as unknown)); } setDraggable() {} on() {} },
  NavigationControl: class {}, ScaleControl: class { setUnit = m.unit; }, LngLatBounds: class { extend() { return this; } isEmpty() { return false; } },
}));
import { heights, stepFor, tileX, tileY, trace } from '@/components/environment/flag/contours';
import { readPlaces, readPoint, showPoint, toCsv, toGeoJson, toGpx, ago, type Place, type Visit } from '@/components/environment/flag/data';
import { TopoMap } from '@/components/environment/flag/TopoMap';

const place = { id: 'p1', title: 'Fox & Hen', data: { name: 'Fox & Hen', kit: 'woods', lat: 41.7, lon: -73.9, notes: '=HYPERLINK("x")' }, createdAt: '2026-12-01' } as unknown as Place;
const visit = { id: 'v1', data: { placeId: 'p1', placeName: 'Fox & Hen', date: '2026-12-02', notes: 'said "hi"', readingLabel: 'Depth', readingValue: '-2.5', readingUnit: 'cm' }, createdAt: '2026-12-02' } as unknown as Visit;

describe('contours', () => {
  it('decodes real elevation pixels', () => {
    const px = new Uint8ClampedArray(2 * 2 * 4); // 100.5 m = 32868.5 = 128*256 + 100 + 128/256
    for (let i = 0; i < 4; i++) px.set([128, 100, 128, 255], i * 4);
    expect([...heights(px, 2, 2)].every((h) => h === 100.5)).toBe(true);
  });
  it('puts each line exactly where the ground crosses that height', () => {
    const grid = new Float32Array([0, 100, 0, 100]); // rises 0 to 100 m from west to east
    const lines = trace(grid, 1, 25, 0, 0, 0);
    expect(lines.map((l) => l.properties.m)).toEqual([25, 50, 75, 100]);
    expect(lines[1].geometry.coordinates[0].map((c) => c[0])).toEqual([0, 0]); // half way across the world tile
    expect(trace(new Float32Array(4).fill(40), 1, 20, 0, 0, 0)).toEqual([]); // flat ground has no lines
    expect(trace(new Float32Array([-50, -10, -50, -10]), 1, 20, 0, 0, 0)).toEqual([]); // nor does the sea bed
  });
  it('draws both lines where a saddle crosses a cell', () => {
    expect(trace(new Float32Array([100, 0, 0, 100]), 1, 50, 0, 0, 0)[0].geometry.coordinates).toHaveLength(2);
  });
  it('knows its tiles, and draws finer steps closer in', () => {
    expect([tileX(0, 1), tileY(0, 1)]).toEqual([1, 1]);
    expect([stepFor(6), stepFor(9), stepFor(12), stepFor(15)]).toEqual([250, 100, 20, 10]);
  });
});

describe('in and out', () => {
  it('takes both numbers or neither', () => {
    expect(readPoint('', '')).toEqual({ point: null });
    expect(readPoint('0', '0')).toEqual({ point: { lat: 0, lon: 0 } });
    expect(readPoint('91', '0')).toMatchObject({ field: 'lat' });
    expect(readPoint('1', '')).toMatchObject({ field: 'lon' });
    expect(showPoint({ lat: -33.5, lon: 151 })).toBe('33.50000° S, 151.00000° E');
  });
  it('writes a CSV that cannot run as a formula and still keeps numbers', () => {
    const csv = toCsv([place], [visit]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"-2.5"'); expect(csv).toContain('"-73.9"'); expect(csv).toContain('"said ""hi"""');
  });
  it('gets the same place back from GPX and from GeoJSON', () => {
    const want = { name: 'Fox & Hen', notes: '=HYPERLINK("x")', lat: 41.7, lon: -73.9 };
    expect(readPlaces(toGpx([place]))).toEqual([want]);
    expect(readPlaces(toGeoJson([place], [visit]))).toEqual([want]); // the visit is not a second place
    expect(() => readPlaces('not a map')).toThrow();
    expect(readPlaces('<?xml version="1.0"?><g:gpx xmlns:g="x"><!-- <g:wpt lat="1" lon="1"/> --><g:wpt lon=\'-105.5\' lat=\'40\'><g:name><![CDATA[Ridge & Creek]]></g:name><g:desc>5 &lt; 6 &#233;</g:desc></g:wpt><g:wpt lat="41" lon="-106"/></g:gpx>')).toEqual([
      { name: 'Ridge & Creek', notes: '5 < 6 é', lat: 40, lon: -105.5 }, { name: 'Imported place', notes: '', lat: 41, lon: -106 },
    ]);
    expect(readPlaces('{"features":[{"geometry":{"type":"Point","coordinates":[500,1]}}]}')).toEqual([]);
  });
  it('says how old a reading is', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    expect(['2026-12-23T11:59:50Z', '2026-12-23T11:20:00Z', '2026-12-23T07:00:00Z', '2026-12-18T12:00:00Z', null].map((t) => ago(t, now))).toEqual(['just now', '40 min ago', '5 h ago', '5 days ago', null]);
  });
});

describe('the sheet', () => {
  const props = { stakes: [{ id: 'p1', name: 'Fox <b>', band: '#000000', tied: true, lat: 41.7, lon: -73.9 }], chosen: null, fresh: null, gauges: [{ id: '1', name: 'CREEK', km: 1, latitude: 41, longitude: -73, readAt: '', url: '' }], quakes: [{ id: 'q', magnitude: 3.14, place: 'near', at: null, latitude: 40, longitude: -72, depthKm: 1, url: null }], pin: null, goTo: null, onChoose: vi.fn(), onPin: vi.fn() };
  afterEach(() => { m.gl = true; m.marks = []; m.drawn = []; vi.unstubAllGlobals(); });
  it('plants a stake, a gauge and a quake, and drops a pin only when asked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const { rerender } = render(<TopoMap {...props} placing={false} />);
    await act(async () => { m.on.load(); });
    expect(m.marks).toHaveLength(3);
    const stake = m.marks.find((k) => k.el.tagName === 'BUTTON')!;
    expect(stake.at).toEqual([-73.9, 41.7]);
    expect(stake.el.querySelector('b')).toBeNull();
    expect(stake.el).toHaveAttribute('aria-label', 'Fox <b>, visited');
    stake.el.click(); expect(props.onChoose).toHaveBeenCalledWith('p1');
    expect(m.fit).toHaveBeenCalled();
    expect(m.drawn.at(-1)).toEqual({ type: 'FeatureCollection', features: [] }); // no terrain, no made-up lines
    const click = { lngLat: { lat: 41.1234567, wrap: () => ({ lng: -73.1234567 }) } };
    m.on.click(click); expect(props.onPin).not.toHaveBeenCalled();
    rerender(<TopoMap {...props} placing />); m.on.click(click);
    expect(props.onPin).toHaveBeenCalledWith({ lat: 41.123457, lon: -73.123457 });
    rerender(<TopoMap {...props} placing={false} chosen="p1" us />);
    expect(m.unit).toHaveBeenLastCalledWith('imperial');
    expect(m.ease.mock.calls.at(-1)![0]).toMatchObject({ center: [-73.9, 41.7] });
  });
  it('says so without WebGL', () => {
    m.gl = false; render(<TopoMap {...props} placing={false} />);
    expect(screen.getByText(/Your places still work from the list/)).toBeInTheDocument();
  });
});

describe('comments in a GPX file', () => {
  it('a commented-out place is not imported, closed or not', () => {
    const at = (n: string) => `<wpt lat="1" lon="2"><name>${n}</name></wpt>`;
    expect(readPlaces(`<gpx>${at('A')}<!-- ${at('B')} -->${at('C')}</gpx>`).map((p) => p.name)).toEqual(['A', 'C']);
    expect(readPlaces(`<gpx>${at('A')}<!-- ${at('B')}</gpx>`).map((p) => p.name)).toEqual(['A']);
  });
});
